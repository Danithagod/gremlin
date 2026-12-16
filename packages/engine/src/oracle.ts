/**
 * The oracle loop (PRD v2 §10A.5-10A.7). Wraps the target so every step of every phase is
 * recorded as a trace state and checked against the active properties; asks the Brain to
 * specify each new screen in the background; turns violations into `spec.<kind>` signals.
 * Model calls stay in packages/brain; this module only builds tasks and runs them.
 */

import type { Action, Observation, Signal, Target } from "@gremlin/core";
import { parseAriaSnapshot, descendants, scopePathOf, type Probe } from "@gremlin/core";
import { specSurfaceTask, type Brain } from "@gremlin/brain";
import { PropertyChecker, type TraceState, type Violation } from "./checker.js";

type Emit = (event: Record<string, unknown> & { type: string }) => void;

export interface OracleOptions {
  brain: Brain;
  emit: Emit;
  log(message: string, level?: "info" | "warn"): void;
  startedAt: number;
  /** Where new signals go (the engine's run-wide list) */
  onSignal(signal: Signal): void;
}

/** At most this many properties per screen path; more are mostly restatements. */
const MAX_PROPERTIES_PER_PATH = 16;
/** Spec the same path at most this many times (different surfaces of one screen). */
const MAX_SPECS_PER_PATH = 3;
const SNAPSHOT_CHARS = 6000;

const RELOAD: Action = {
  id: "oracle|reload",
  kind: "navigate",
  label: "Reload the page",
  risk: "safe",
  payload: { locator: { strategy: "css", css: "body" }, key: "reload" },
};

export class Oracle {
  readonly checker: PropertyChecker;
  private brain: Brain;
  private opts: OracleOptions;
  private pending = new Set<Promise<void>>();
  private specifiedSurfaces = new Set<string>();
  private specsPerPath = new Map<string, number>();
  private persistsScheduled = new Set<string>();
  private enabled: boolean;

  constructor(opts: OracleOptions) {
    this.opts = opts;
    this.brain = opts.brain;
    this.checker = new PropertyChecker(opts.emit, opts.startedAt);
    // With the model off there are no properties (§10A.7): skip the whole loop.
    this.enabled = !opts.brain.budget().off;
  }

  /** A target whose perform() also records and checks the step. */
  wrap(target: Target): Target {
    const oracle = this;
    return new Proxy(target, {
      get(t, prop, receiver) {
        if (prop === "perform") {
          return async (action: Action, stepId?: string) => {
            const obs = await t.perform(action, stepId);
            await oracle.afterPerform(t, action, obs);
            return obs;
          };
        }
        const value = Reflect.get(t, prop, receiver);
        return typeof value === "function" ? value.bind(t) : value;
      },
    });
  }

  /** Wait for background specification, bounded by a deadline. */
  async drain(deadlineAt: number): Promise<void> {
    while (this.pending.size && Date.now() < deadlineAt) {
      await Promise.race([Promise.allSettled([...this.pending]), new Promise((r) => setTimeout(r, Math.max(0, deadlineAt - Date.now())))]);
    }
  }

  private async afterPerform(target: Target, action: Action, obs: Observation): Promise<void> {
    if (!this.enabled || !obs.state) return;
    const state: TraceState = {
      stepId: obs.stepId,
      surfaceId: obs.before,
      afterSurfaceId: obs.after,
      actionLabel: action.label,
      before: obs.state.before,
      after: obs.state.after,
      beforeUrl: obs.state.beforeUrl,
      afterUrl: obs.state.afterUrl,
      target: obs.state.target,
    };
    // Replay steps rebuild a known path; they are states like any other, but their
    // violations cannot get a repro script, so they only count towards statistics.
    const replay = obs.stepId.startsWith("rp_");
    this.report(this.checker.onStep(state), replay);
    this.maybeSpecify(state);
    await this.maybePersist(target, action, state);
  }

  private report(violations: Violation[], quiet = false): void {
    for (const v of violations) {
      if (quiet || v.state.stepId.startsWith("rp_")) continue;
      const signal = this.checker.toSignal(v);
      signal.data = { ...(signal.data as object), property: v.property };
      this.opts.emit({ type: "signal.raised", signal });
      this.opts.onSignal(signal);
      this.opts.log(`Property ${v.property.id} is false after ${v.state.actionLabel}: ${v.property.claim}`, "warn");
    }
  }

  /** persists (§10A.4): after the first matching action, reload once and check. */
  private async maybePersist(target: Target, action: Action, state: TraceState): Promise<void> {
    if (action.kind === "navigate") return;
    const path = scopePathOf(state.beforeUrl);
    const due = this.checker
      .contractsFor(path, action.label)
      .filter((p) => p.kind === "persists" && !this.persistsScheduled.has(p.id));
    if (!due.length) return;
    for (const p of due) this.persistsScheduled.add(p.id);
    const obs = await target.perform(RELOAD, `${state.stepId}_rl`).catch(() => null);
    if (!obs?.state) return;
    this.report(
      this.checker.onStep({
        ...state,
        afterSurfaceId: obs.after,
        after: obs.state.after,
        afterUrl: obs.state.afterUrl,
        reloadOf: action.label,
      }),
    );
  }

  private maybeSpecify(state: TraceState): void {
    const surfaceId = state.afterSurfaceId;
    if (this.specifiedSurfaces.has(surfaceId)) return;
    this.specifiedSurfaces.add(surfaceId);
    const path = scopePathOf(state.afterUrl);
    const specs = this.specsPerPath.get(path) ?? 0;
    const existing = this.checker.all().filter((p) => p.scopePath === path);
    if (specs >= MAX_SPECS_PER_PATH || existing.length >= MAX_PROPERTIES_PER_PATH) return;
    const share = this.brain.budget().shares.spec;
    if (this.brain.budget().off || share.used >= share.total) return;
    this.specsPerPath.set(path, specs + 1);
    const job = this.specify(state, path, existing.map((p) => p.claim)).catch((err) => {
      this.opts.log(`Specification of ${surfaceId} failed: ${err instanceof Error ? err.message : String(err)}`, "warn");
    });
    this.pending.add(job);
    void job.finally(() => this.pending.delete(job));
  }

  private async specify(state: TraceState, path: string, known: string[]): Promise<void> {
    const snapshot = capLines(state.after, SNAPSHOT_CHARS);
    const controls = controlLabels(state.after);
    const first = await this.brain.run(specSurfaceTask({ path, snapshot, controls, known }));
    let { probes, properties } = first.value;
    if (!properties.length) return;
    let unbound = this.checker.ground(probes, state.after);
    if (unbound.length) {
      // One repair attempt with the list of failures (§10A.2).
      const repaired = await this.brain.run(
        specSurfaceTask({ path, snapshot, controls, known, repair: { unresolved: unbound, previous: probes } }),
      );
      if (repaired.ok && repaired.value.properties.length) {
        probes = repaired.value.probes;
        properties = repaired.value.properties;
        unbound = this.checker.ground(probes, state.after);
      }
    }
    const { added, violations } = this.checker.add({
      drafts: properties,
      probes: probes as Probe[],
      unbound,
      url: state.afterUrl,
      surfaceId: state.afterSurfaceId,
      source: "spec-surface",
    });
    this.opts.log(`Specified ${state.afterSurfaceId} (${path}): ${added.length} propert${added.length === 1 ? "y" : "ies"} active, ${properties.length - added.length} unbound`);
    this.report(violations);
  }
}

/** Cut a snapshot at a line boundary. */
function capLines(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.lastIndexOf("\n", max);
  return `${text.slice(0, cut > 0 ? cut : max)}\n(... snapshot truncated)`;
}

/**
 * Labels of the controls on a screen, in the same form the action recorder uses, so the
 * model can name a contract's trigger. Values in fill and select labels vary, so those
 * are given as patterns.
 */
export function controlLabels(snapshot: string): string[] {
  const out = new Set<string>();
  for (const n of descendants(parseAriaSnapshot(snapshot))) {
    if (!n.name) continue;
    const name = n.name.replace(/"/g, "");
    if (["button", "link", "checkbox", "switch", "tab", "menuitem", "radio"].includes(n.role)) out.add(`Click "${name}"`);
    else if (["textbox", "searchbox", "spinbutton"].includes(n.role)) out.add(`/^Fill "${escapeRegex(name)}" with /`);
    else if (n.role === "combobox" || n.role === "listbox") out.add(`/^Select "${escapeRegex(name)}" = /`);
  }
  out.add("Reload the page");
  return [...out].slice(0, 60);
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}
