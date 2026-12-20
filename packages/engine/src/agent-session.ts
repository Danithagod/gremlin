/**
 * Agent sessions: a coding agent chooses every step through the MCP tools; Gremlin performs
 * it, records it like any other step (evidence, signals, the model's checks), and at the end
 * triages, reproduces and verifies what was found. The agent is the explorer; Gremlin is the
 * harness that watches, measures and proves.
 */

import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Action, FlagCheck, Severity, Signal, Surface, Target } from "@gremlin/core";
import { privateToken } from "@gremlin/core";
import type { StateGraph } from "./graph.js";
import type { StepRecord } from "./steps.js";

export type AgentCommand =
  | { op: "observe"; screenshot?: boolean }
  | { op: "act"; actionId?: string; value?: string; option?: string; goto?: string; reload?: boolean; press?: string }
  | { op: "flag"; title: string; expected: string; actual: string; severity?: Severity; check: FlagCheck }
  | { op: "design"; phone?: boolean }
  | { op: "finish" };

/** Thrown back to the caller as an error with a stable code. */
export class AgentCommandError extends Error {
  constructor(readonly code: "invalid-input" | "not-allowed" | "not-found" | "closed", message: string) {
    super(message);
  }
}

export interface AgentObservation {
  surfaceId: string;
  url: string;
  /** The screen as text (roles, names, visible text), trimmed */
  text: string;
  /** What can be done here. Pass an id to act. */
  actions: { id: string; label: string; kind: Action["kind"]; risk: Action["risk"] }[];
  /** Signals raised since the agent last heard about signals */
  signals: { detector: string; message: string; stepId: string }[];
  /** Screenshot of the screen now, relative to the run folder */
  screenshot: string | null;
}

export interface AgentActResult {
  stepId: string;
  actionLabel: string;
  changedScreen: boolean;
  url: string;
  durationMs: number;
  settleMs: number;
  actionError: string | null;
  signals: { detector: string; message: string; stepId: string }[];
}

interface Pending {
  cmd: AgentCommand;
  resolve(value: unknown): void;
  reject(err: unknown): void;
}

export interface AgentSessionContext {
  target: Target;
  graph: StateGraph;
  storeRoot: string;
  emit(event: Record<string, unknown> & { type: string }): void;
  log(message: string, level?: "info" | "warn"): void;
  elapsed(): number;
  shouldStop(): boolean;
  /** Every signal raised in the run so far (detectors and the model's checks) */
  signals(): Signal[];
  addSignal(signal: Signal): void;
  beginTrail(): void;
  recordStep(step: Parameters<import("./steps.js").StepLog["add"]>[0]): StepRecord;
  /** Finish on its own after this long without a command */
  idleMs: number;
  /** Design review of the screen as it is now; null when the target cannot measure design */
  reviewDesign: ((phone: boolean) => Promise<unknown>) | null;
  /** Origins the run may open; goto elsewhere is refused before the browser tries it */
  allowedOrigins?: string[];
}

const MAX_ACTIONS = 120;

/** How a command that failed reads in the Studio. */
const REFUSED: Record<AgentCommand["op"], string> = {
  observe: "Could not look at the screen",
  act: "Could not act",
  flag: "Could not flag",
  design: "Could not check the design",
  finish: "Could not finish",
};
const TEXT_CHARS = 6000;

export class AgentSession {
  private queue: Pending[] = [];
  private wake: (() => void) | null = null;
  private closed = false;
  /** Why the session closed, for the run log when abort() ended it. */
  private closeReason: string | null = null;

  /** Queue a command; resolves with its result once the session has run it. */
  send(cmd: AgentCommand): Promise<unknown> {
    if (this.closed) return Promise.reject(new AgentCommandError("closed", "This session has finished. Start a new one with gremlin_open."));
    return new Promise((resolve, reject) => {
      this.queue.push({ cmd, resolve, reject });
      this.wake?.();
    });
  }

  isClosed(): boolean {
    return this.closed;
  }

  /** Close without running more commands (stop requested, time budget reached). */
  private close(reason: string): void {
    this.closed = true;
    this.closeReason ??= reason;
    for (const p of this.queue.splice(0)) p.reject(new AgentCommandError("closed", `The session ended: ${this.closeReason}.`));
  }

  /**
   * Close the session now and reject every queued command with the reason. Called when the
   * run fails before the session loop starts (the app never loaded) or is stopped, so a
   * caller waiting on `send` is never left hanging.
   */
  abort(reason: string): void {
    if (this.closed) return;
    this.close(reason);
    this.wake?.();
  }

  async run(ctx: AgentSessionContext): Promise<{ steps: number; reason: string }> {
    let steps = 0;
    let surface: Surface = await ctx.target.observe();
    ctx.graph.addNode(surface, 0, urlOf(surface));
    let actions: Action[] | null = null;
    let lastStepId = "";
    let heard = 0;
    ctx.beginTrail();

    const newSignals = () => {
      const all = ctx.signals();
      // The detail an agent needs to start diagnosing (PRD §12.1): the top of the stack, or the request.
      const detail = (s: { data: unknown }) => {
        const d = s.data as { stack?: string; method?: string; url?: string; status?: number } | null;
        if (d?.stack) return d.stack.split("\n").slice(0, 4).join("\n");
        if (d?.url) return `${d.method ?? ""} ${d.url}${d.status ? ` → ${d.status}` : ""}`.trim();
        return undefined;
      };
      const fresh = all.slice(heard).map((s) => ({ detector: s.detector, message: s.message, stepId: s.stepId, ...(detail(s) ? { detail: detail(s) } : {}) }));
      heard = all.length;
      return fresh;
    };
    const currentActions = async () => (actions ??= await ctx.target.actions(surface));
    // Every command the agent sends shows in the Studio, not only the browser steps (an act
    // is shown by its step events).
    const activity = (tool: string, text: string, ok = true) => ctx.emit({ type: "agent.activity", tool, text, ok });

    const perform = async (action: Action): Promise<AgentActResult> => {
      const stepId = `ag_${String(steps + 1).padStart(3, "0")}_${randomUUID().slice(0, 4)}`;
      ctx.emit({ type: "step.started", actor: "agent", stepId, surfaceId: surface.id, actionId: action.id, actionLabel: action.label, depth: 0 });
      const obs = await ctx.target.perform(action, stepId);
      steps++;
      const after = await ctx.target.observe();
      ctx.graph.addEdge({ from: surface.id, actionId: action.id, actionLabel: action.label, to: obs.after, stepId, action });
      ctx.graph.addNode(after, 1, urlOf(after));
      ctx.emit({
        type: "step.completed", stepId, surfaceId: surface.id, afterSurfaceId: obs.after, actionLabel: action.label,
        durationMs: obs.durationMs, settleMs: obs.settleMs, interactionMs: obs.interactionMs ?? null,
        screenshotBefore: `steps/${stepId}/before.png`, screenshotAfter: `steps/${stepId}/after.png`,
      });
      ctx.recordStep({
        stepId, surfaceId: surface.id, afterSurfaceId: obs.after, action, durationMs: obs.durationMs,
        settleMs: obs.settleMs, interactionMs: obs.interactionMs ?? null, signals: obs.signals, writes: obs.writes,
        failed: Boolean(obs.actionError),
      });
      for (const s of obs.signals) ctx.addSignal(s);
      const changed = obs.after !== surface.id;
      surface = after;
      actions = null;
      lastStepId = stepId;
      return {
        stepId, actionLabel: action.label, changedScreen: changed, url: urlOf(after), durationMs: obs.durationMs,
        settleMs: obs.settleMs, actionError: obs.actionError ?? null, signals: newSignals(),
      };
    };

    const handle = async (cmd: AgentCommand): Promise<unknown> => {
      switch (cmd.op) {
        case "observe": {
          // Look again: the screen may have changed on its own since the last step (a stream,
          // a timer, a toast). Seen on Voice-router: a streaming demo's text stayed invisible
          // to the agent until its next action.
          const now = await ctx.target.observe();
          if (now.id !== surface.id) ctx.graph.addNode(now, 1, urlOf(now));
          surface = now;
          actions = null;
          const list = await currentActions();
          let screenshot: string | null = null;
          if (cmd.screenshot !== false && ctx.target.capture) {
            const rel = path.join("agent", `${randomUUID().slice(0, 8)}.png`);
            if (await ctx.target.capture(path.join(ctx.storeRoot, rel))) screenshot = rel;
          }
          const shown = list.filter((a) => a.risk !== "external").slice(0, MAX_ACTIONS);
          const signals = newSignals();
          activity(
            "gremlin_observe",
            `Looked at the screen: ${shown.length} action${shown.length === 1 ? "" : "s"}${signals.length ? `, ${signals.length} new signal${signals.length === 1 ? "" : "s"}` : ""}${screenshot ? ", with a screenshot" : ""}`,
          );
          return {
            surfaceId: surface.id,
            url: urlOf(surface),
            text: surface.summary.slice(0, TEXT_CHARS),
            actions: shown.map((a) => ({ id: a.id, label: a.label, kind: a.kind, risk: a.risk })),
            signals,
            screenshot,
          } satisfies AgentObservation;
        }
        case "act": {
          if (cmd.goto && ctx.allowedOrigins?.length) {
            // Relative paths resolve against the screen; an address on another origin is refused
            // here, with a reason, instead of being blocked silently in the browser ("same screen").
            let origin = "";
            try {
              origin = new URL(cmd.goto, urlOf(surface) || ctx.allowedOrigins[0]).origin;
            } catch {
              throw new AgentCommandError("invalid-input", `"${cmd.goto}" is not a path or address.`);
            }
            if (!ctx.allowedOrigins.includes(origin)) {
              throw new AgentCommandError("not-allowed", `${origin} is outside this session (it may open ${ctx.allowedOrigins.join(", ")}). Give a path on the app, e.g. /settings.`);
            }
          }
          const action = await resolveAction(cmd, await currentActions(), path.basename(ctx.storeRoot));
          try {
            return await perform(action);
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            if (/outside this run's allowed scope/.test(message)) {
              throw new AgentCommandError("not-allowed", `"${action.label}" is destructive or leaves the app. Destructive actions need allowDestructive when the session starts.`);
            }
            throw err;
          }
        }
        case "flag": {
          // A flag needs a recorded step to replay. On the first screen, record a reload.
          if (!lastStepId) await perform(navigate("reload", "Reload the page"));
          const signal: Signal = {
            id: `sig_${randomUUID().slice(0, 8)}`,
            detector: "agent.flagged",
            category: "functional",
            weight: 1,
            message: cmd.title,
            data: { title: cmd.title, expected: cmd.expected, actual: cmd.actual, severity: cmd.severity ?? "medium", check: cmd.check, route: urlOf(surface) },
            stepId: lastStepId,
            at: ctx.elapsed(),
          };
          ctx.addSignal(signal);
          ctx.emit({ type: "signal.raised", signal });
          heard = ctx.signals().length;
          activity("gremlin_flag", `Flagged: ${cmd.title}`);
          return { flagged: true, stepId: lastStepId, note: "Recorded. Gremlin replays the steps three times in fresh browsers when the session finishes." };
        }
        case "design": {
          if (!ctx.reviewDesign) throw new AgentCommandError("invalid-input", "This target cannot measure design.");
          const review = await ctx.reviewDesign(cmd.phone === true);
          activity("gremlin_design", `Checked the design${cmd.phone === true ? " at phone width" : ""}`);
          return review;
        }
        case "finish":
          activity("gremlin_finish", "Finished the session: Gremlin now triages and replays what was found");
          return { finishing: true };
      }
    };

    let reason = "finished";
    for (;;) {
      if (this.closed) {
        // abort() ended the session (the run failed or was stopped) while we were working.
        reason = this.closeReason ?? "aborted";
        break;
      }
      if (ctx.shouldStop()) {
        reason = "stopped or out of time";
        break;
      }
      const next = this.queue.shift();
      if (!next) {
        const idle = await new Promise<boolean>((resolve) => {
          const timer = setTimeout(() => resolve(true), Math.min(ctx.idleMs, 1000));
          this.wake = () => {
            clearTimeout(timer);
            resolve(false);
          };
        });
        this.wake = null;
        if (idle && this.idleSince(ctx) >= ctx.idleMs) {
          reason = "idle";
          ctx.log(`Agent session idle for ${Math.round(ctx.idleMs / 60_000)} min: finishing`, "warn");
          break;
        }
        continue;
      }
      this.lastCommandAt = Date.now();
      try {
        next.resolve(await handle(next.cmd));
      } catch (err) {
        const message = (err instanceof Error ? err.message : String(err)).split("\n")[0]!.slice(0, 240);
        activity(`gremlin_${next.cmd.op}`, `${REFUSED[next.cmd.op]}: ${message}`, false);
        next.reject(err);
      }
      if (this.closed) break;
      if (next.cmd.op === "finish") break;
    }
    if (!this.closed) this.close(reason);
    return { steps, reason };
  }

  private lastCommandAt = Date.now();
  private idleSince(_ctx: AgentSessionContext): number {
    return Date.now() - this.lastCommandAt;
  }
}

function urlOf(surface: Surface): string {
  return (surface.payload as { url?: string } | undefined)?.url ?? "";
}

function navigate(key: "goto" | "reload", label: string, url?: string): Action {
  return {
    id: `nav_${key}_${url ?? ""}`,
    kind: "navigate",
    label,
    risk: "safe",
    payload: { locator: { strategy: "css", css: "body" }, key, ...(url ? { url } : {}) },
  };
}

/** The action an act command names: one from the screen's list (with a new value), or navigation. */
export async function resolveAction(cmd: Extract<AgentCommand, { op: "act" }>, list: Action[], runId = ""): Promise<Action> {
  if (cmd.goto) return navigate("goto", `Open ${cmd.goto}`, cmd.goto);
  if (cmd.reload) return navigate("reload", "Reload the page");
  if (cmd.press) {
    return { id: `key_${cmd.press}`, kind: "press", label: `Press ${cmd.press}`, risk: "safe", payload: { locator: { strategy: "css", css: "body" }, key: cmd.press } };
  }
  if (!cmd.actionId) throw new AgentCommandError("invalid-input", "Give actionId (from gremlin_observe), goto, reload or press.");
  const action = list.find((a) => a.id === cmd.actionId);
  if (!action) throw new AgentCommandError("invalid-input", `No action ${cmd.actionId} on this screen. Call gremlin_observe for the current list.`);
  const payload = (action.payload ?? {}) as Record<string, unknown> & { field?: { name?: string }; private?: boolean };
  if (action.kind === "fill" && payload.private) {
    const name = payload.field?.name || "password";
    if (!cmd.value) {
      throw new AgentCommandError("invalid-input", `"${name}" is a password field: pass the password to type as value. Gremlin never chooses one, and keeps it out of everything it stores.`);
    }
    const token = privateToken(runId, cmd.value);
    return { ...action, id: `${action.id}~${token}`, label: `Fill "${name}" with ${token}`, payload: { ...payload, value: token } };
  }
  if (action.kind === "fill" && cmd.value !== undefined) {
    const name = payload.field?.name || "field";
    return { ...action, id: `${action.id}~${cmd.value}`, label: `Fill "${name}" with ${cmd.value}`, payload: { ...payload, value: cmd.value } };
  }
  if (action.kind === "select" && cmd.option !== undefined) {
    const name = /"(.+)"/.exec(action.label)?.[1] ?? "option";
    return { ...action, id: `${action.id}~${cmd.option}`, label: `Choose "${cmd.option}" in "${name}"`, payload: { ...payload, option: cmd.option } };
  }
  return action;
}
