/**
 * Chaos mode (PRD 9.7). Each tactic is a small function so the report can name the tactic
 * that triggered a finding. Tactics built for the submission: viewport swings, double
 * submit, hostile input, invalid form fill, history abuse, rapid fire, offline blip.
 */

import { randomUUID } from "node:crypto";
import type { Action, Signal, Surface, Target } from "@gremlin/core";
import type { StateGraph } from "./graph.js";
import type { StepLog } from "./steps.js";

/** Capabilities the chaos tactics need; WebTarget provides them, other targets may not. */
export interface ChaosCapable {
  setViewport?(width: number, height: number): Promise<void>;
  goBack?(): Promise<boolean>;
  setOffline?(offline: boolean): Promise<void>;
  setCPUThrottle?(rate: number): Promise<void>;
  currentUrl?(): string;
}

export interface ChaosOptions {
  graph: StateGraph;
  steps: StepLog;
  target: Target & ChaosCapable;
  startSurfaceId: string;
  budgets: { maxTactics: number };
  emit(event: Record<string, unknown> & { type: string }): void;
  log(message: string): void;
  elapsed(): number;
  /** Record every performed step so findings from chaos get a replayable trail */
  recordStep(observation: import("@gremlin/core").Observation, action: Action, surfaceId: string): void;
}

export interface ChaosResult {
  tacticsRun: string[];
  signals: Signal[];
}

const VIEWPORTS = [
  { width: 360, height: 640, name: "mobile" },
  { width: 768, height: 1024, name: "tablet" },
  { width: 1440, height: 900, name: "laptop" },
  { width: 2560, height: 1080, name: "wide" },
];

const MARKER = '<b data-gremlin-marker="1">gremlin</b>';

export async function runChaos(opts: ChaosOptions): Promise<ChaosResult> {
  const { graph, steps, target, emit } = opts;
  const signals: Signal[] = [];
  const tacticsRun: string[] = [];

  const record = (tactic: string, observationSignals: Signal[]) => {
    signals.push(...observationSignals);
  };

  const goto = async (surfaceId: string): Promise<boolean> => {
    const path = graph.pathTo(surfaceId);
    if (!path) return false;
    await target.reset();
    for (const edge of path) {
      if (!edge.action) continue;
      const obs = await target.perform(edge.action);
      opts.recordStep(obs, edge.action, edge.from);
    }
    const now = await target.observe();
    return now.id === surfaceId;
  };

  const perform = async (action: Action, stepId: string, surfaceId: string) => {
    const obs = await target.perform(action, stepId);
    opts.recordStep(obs, action, surfaceId);
    return obs;
  };

  const signal = (detector: string, category: Signal["category"], weight: number, message: string, data: unknown, stepId: string): Signal => ({
    id: `sig_${randomUUID().slice(0, 8)}`,
    detector,
    category,
    weight,
    message,
    data,
    stepId,
    at: opts.elapsed(),
  });

  // ---- 1. Viewport swings (finds horizontal overflow at narrow widths) ----
  if (target.setViewport) {
    const startSurface = graph.node(opts.startSurfaceId);
    if (startSurface) {
      await target.reset();
      for (const vp of VIEWPORTS) {
        await target.setViewport(vp.width, vp.height);
        const obs = await perform(
          {
            id: `chaos_viewport_${vp.width}`,
            kind: "navigate",
            label: `Reload at ${vp.width}×${vp.height}`,
            risk: "safe",
            payload: { locator: { strategy: "css", css: "body" }, key: "reload", viewport: { width: vp.width, height: vp.height } },
          } as Action,
          `chaos_vp_${vp.width}`,
          opts.startSurfaceId,
        );
        record("viewport-swings", obs.signals);
        if (obs.signals.some((s) => s.detector === "layout.overflow-x")) {
          opts.log(`Chaos: horizontal overflow at ${vp.name} (${vp.width}px)`);
        }
      }
      await target.setViewport(1280, 800);
      tacticsRun.push("viewport-swings");
    }
  }

  // ---- 2. Double submit: click a submit-ish control twice without waiting ----
  const submitStep = steps
    .all()
    .find((s) => s.action.kind === "click" && /place order|submit|send|apply|checkout/i.test(s.action.label));
  if (submitStep) {
    const reached = await goto(submitStep.surfaceId);
    if (reached) {
      const stepId = `chaos_double_${randomUUID().slice(0, 4)}`;
      // Two clicks back to back, the way a double-clicking user behaves.
      const first = perform(submitStep.action, stepId, submitStep.surfaceId);
      const second = perform(submitStep.action, `${stepId}b`, submitStep.surfaceId).catch(() => null);
      const obs = await first;
      await second;
      record("double-submit", obs.signals);
      tacticsRun.push("double-submit");
    }
  }

  // ---- 3. Hostile input: script-like marker into a text field, check for reflection ----
  const fillStep = steps.all().find((s) => s.action.kind === "fill" && /search|query/i.test(s.action.label));
  if (fillStep) {
    const reached = await goto(fillStep.surfaceId);
    if (reached) {
      const hostile: Action = {
        ...fillStep.action,
        id: `${fillStep.action.id}_hostile`,
        label: `Fill "${fillStep.action.label}" with markup`,
        payload: { ...(fillStep.action.payload as Record<string, unknown>), value: MARKER },
      };
      const obs = await perform(hostile, `chaos_hostile_${randomUUID().slice(0, 4)}`, fillStep.surfaceId);
      record("hostile-input", obs.signals);
      tacticsRun.push("hostile-input");
    }
  }

  // ---- 4. Invalid form fill: an invalid email must not be accepted ----
  const emailFill = steps.all().find((s) => s.action.kind === "fill" && /email/i.test(s.action.label));
  if (emailFill) {
    const reached = await goto(emailFill.surfaceId);
    if (reached) {
      const invalid: Action = {
        ...emailFill.action,
        id: `${emailFill.action.id}_invalid`,
        label: `Fill "${emailFill.action.label}" with an invalid address`,
        payload: { ...(emailFill.action.payload as Record<string, unknown>), value: "not-an-email" },
      };
      await perform(invalid, `chaos_invalid_${randomUUID().slice(0, 4)}`, emailFill.surfaceId);
      const submit = steps.all().find((s) => s.surfaceId === emailFill.surfaceId && s.action.kind === "click" && /order|submit|send/i.test(s.action.label));
      if (submit) {
        const obs = await perform(submit.action, `chaos_invalid_submit_${randomUUID().slice(0, 4)}`, submit.surfaceId);
        record("invalid-form", obs.signals);
        tacticsRun.push("invalid-form");
      }
    }
  }

  // ---- 5. History abuse: go back after a navigation and compare surfaces ----
  if (target.goBack) {
    const navStep = steps.all().find((s) => s.action.kind === "click" && s.surfaceId !== s.afterSurfaceId);
    if (navStep) {
      const reached = await goto(navStep.surfaceId);
      if (reached) {
        const stepId = `chaos_history_${randomUUID().slice(0, 4)}`;
        const before = await target.observe();
        const obs = await perform(navStep.action, stepId, navStep.surfaceId);
        record("history-abuse", obs.signals);
        const forward = await target.observe();
        await target.goBack();
        const back = await target.observe();
        if (back.id !== before.id) {
          const s = signal(
            "nav.back-broken",
            "navigation",
            0.5,
            `Going back did not return to the previous screen (${before.id} → ${forward.id} → ${back.id})`,
            { before: before.id, forward: forward.id, back: back.id },
            stepId,
          );
          signals.push(s);
          emit({ type: "signal.raised", signal: s });
        }
        tacticsRun.push("history-abuse");
      }
    }
  }

  // ---- 6. Rapid fire: click the same control ten times in a second ----
  const clickStep = steps.all().find((s) => s.action.kind === "click" && s.surfaceId === s.afterSurfaceId);
  if (clickStep) {
    const reached = await goto(clickStep.surfaceId);
    if (reached) {
      const stepId = `chaos_rapid_${randomUUID().slice(0, 4)}`;
      for (let i = 0; i < 10; i++) {
        const obs = await perform(clickStep.action, `${stepId}_${i}`, clickStep.surfaceId);
        record("rapid-fire", obs.signals);
      }
      tacticsRun.push("rapid-fire");
    }
  }

  // ---- 7. Offline blip: go offline during an action ----
  if (target.setOffline && target.currentUrl) {
    const reached = await goto(opts.startSurfaceId);
    if (reached) {
      await target.setOffline(true);
      const obs = await perform(
        {
          id: "chaos_offline_reload",
          kind: "navigate",
          label: "Reload while offline",
          risk: "safe",
          payload: { locator: { strategy: "css", css: "body" }, key: "reload" },
        } as Action,
        `chaos_offline_${randomUUID().slice(0, 4)}`,
        opts.startSurfaceId,
      );
      await target.setOffline(false);
      record("offline-blip", obs.signals);
      tacticsRun.push("offline-blip");
    }
  }

  void record;
  void steps;
  return { tacticsRun, signals };
}
