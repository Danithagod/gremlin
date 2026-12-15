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
  /** Start a fresh trail whenever the target is reset, so repro scripts replay only the steps after the reset */
  beginTrail(): void;
  /** Wall-clock deadline (ms since epoch) so chaos cannot starve soak, triage and verify */
  deadlineAt?: number;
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
  const inTime = () => !opts.deadlineAt || Date.now() < opts.deadlineAt;

  const goto = async (surfaceId: string): Promise<boolean> => {
    const path = graph.pathTo(surfaceId);
    if (!path) return false;
    opts.beginTrail();
    await target.reset();
    for (const edge of path) {
      if (!edge.action) continue;
      const obs = await target.perform(edge.action);
      opts.recordStep(obs, edge.action, edge.from);
    }
    const now = await target.observe();
    return now.id === surfaceId;
  };

  /** Replay the recorded trail that led to a step (minus the step itself) to restore state. */
  const gotoViaTrail = async (stepId: string): Promise<boolean> => {
    const trail = steps.trailTo(stepId);
    if (!trail.length) return false;
    opts.beginTrail();
    await target.reset();
    for (const s of trail.slice(0, -1)) {
      const obs = await target.perform(s.action);
      opts.recordStep(obs, s.action, s.surfaceId);
    }
    return true;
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
      opts.beginTrail();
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
  if (inTime()) {
  const clickSteps = steps.all().filter((s) => s.action.kind === "click");
  const submitStep =
    [...clickSteps].reverse().find((s) => /place order|pay now|complete order|buy now/i.test(s.action.label)) ??
    [...clickSteps].reverse().find((s) => /submit|send/i.test(s.action.label)) ??
    clickSteps.find((s) => /checkout|apply/i.test(s.action.label));
  if (submitStep) {
    const reached = (await gotoViaTrail(submitStep.stepId)) || (await goto(submitStep.surfaceId));
    if (reached) {
      const stepId = `chaos_double_${randomUUID().slice(0, 4)}`;
      // Two clicks in one recorded step, the way a double-clicking user behaves.
      const doubleAction: Action = {
        ...submitStep.action,
        id: `${submitStep.action.id}_double`,
        label: `Double-click ${submitStep.action.label.replace(/^Click /, "")}`,
        payload: { ...(submitStep.action.payload as Record<string, unknown>), doubleClick: true },
      };
      const obs = await perform(doubleAction, stepId, submitStep.surfaceId);
      record("double-submit", obs.signals);
      tacticsRun.push("double-submit");
    }
  }
  }

  // ---- 3. Hostile input: script-like marker into a text field, check for reflection ----
  const fillStep = steps.all().find((s) => s.action.kind === "fill" && /search|query/i.test(s.action.label));
  if (fillStep && inTime()) {
    const reached = (await goto(fillStep.surfaceId)) || (await gotoViaTrail(fillStep.stepId));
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
  const emailFills = steps.all().filter((s) => s.action.kind === "fill" && /email/i.test(s.action.label));
  const allSteps = steps.all();
  const hasOrderSubmit = (surfaceId: string) =>
    allSteps.some((t) => t.surfaceId === surfaceId && t.action.kind === "click" && /place order|pay now|order|submit/i.test(t.action.label));
  const emailFill = [...emailFills].reverse().find((s) => hasOrderSubmit(s.surfaceId)) ?? emailFills[emailFills.length - 1];
  if (emailFill && inTime()) {
    const reached = (await gotoViaTrail(emailFill.stepId)) || (await goto(emailFill.surfaceId));
    if (reached) {
      const invalid: Action = {
        ...emailFill.action,
        id: `${emailFill.action.id}_invalid`,
        label: `Fill "${emailFill.action.label}" with an invalid address`,
        payload: { ...(emailFill.action.payload as Record<string, unknown>), value: "not-an-email" },
      };
      await perform(invalid, `chaos_invalid_${randomUUID().slice(0, 4)}`, emailFill.surfaceId);
      const submit =
        steps
          .all()
          .find((s) => s.surfaceId === emailFill.surfaceId && s.action.kind === "click" && /place order|pay now/i.test(s.action.label)) ??
        steps
          .all()
          .find((s) => s.surfaceId === emailFill.surfaceId && s.action.kind === "click" && /order|submit|send/i.test(s.action.label));
      if (submit) {
        const obs = await perform(submit.action, `chaos_invalid_submit_${randomUUID().slice(0, 4)}`, submit.surfaceId);
        record("invalid-form", obs.signals);
        tacticsRun.push("invalid-form");
      }
    }
  }

  // ---- 5. History abuse: go back after navigations and compare surfaces ----
  if (target.goBack && inTime()) {
    const seenActions = new Set<string>();
    const navSteps = steps
      .all()
      .filter((s) => {
        if (s.action.kind !== "click" || s.surfaceId === s.afterSurfaceId || s.action.label.startsWith("Double-click")) return false;
        // Only real navigations: a click that opened/closed a dialog (same URL) is not history.
        const beforeUrl = graph.node(s.surfaceId)?.url ?? "";
        const afterUrl = graph.node(s.afterSurfaceId)?.url ?? "";
        return beforeUrl !== afterUrl;
      })
      .reverse()
      .filter((s) => {
        if (seenActions.has(s.action.id)) return false;
        seenActions.add(s.action.id);
        return true;
      })
      // Prefer order/confirmation-style navigations: that is where Back most often breaks.
      .sort((a, b) => {
        const score = (label: string) => (/place order|pay now|buy now|confirm|order/i.test(label) ? 1 : 0);
        return score(b.action.label) - score(a.action.label);
      })
      .slice(0, 2);
    let ran = false;
    for (const navStep of navSteps) {
      if (!inTime()) break;
      const reached = (await gotoViaTrail(navStep.stepId)) || (await goto(navStep.surfaceId));
      if (!reached) continue;
      const stepId = `chaos_history_${randomUUID().slice(0, 4)}`;
      const obs = await perform(navStep.action, stepId, navStep.surfaceId);
      record("history-abuse", obs.signals);
      const forward = await target.observe();
      // If the screen we landed on offers a safe way to move on (e.g. "Keep shopping"
      // from a confirmation page), take it and check Back restores the screen we left.
      const forwardActions = await target.actions(forward);
      const next = forwardActions.find(
        (a) =>
          a.kind === "click" &&
          a.risk !== "destructive" &&
          a.risk !== "external" &&
          /keep shopping|continue|back to|home|return|done|shop/i.test(a.label),
      );
      let expected = navStep.surfaceId;
      let signalStepId = stepId;
      if (next) {
        const stepId2 = `chaos_history2_${randomUUID().slice(0, 4)}`;
        const obs2 = await perform(next, stepId2, forward.id);
        record("history-abuse", obs2.signals);
        expected = forward.id;
        signalStepId = stepId2;
      }
      await target.goBack();
      const back = await target.observe();
      if (back.id !== expected) {
        const s = signal(
          "nav.back-broken",
          "navigation",
          0.5,
          `Going back did not restore the previous screen (${expected} → ${back.id})`,
          { expected, landed: back.id },
          signalStepId,
        );
        signals.push(s);
        emit({ type: "signal.raised", signal: s });
      }
      ran = true;
    }
    if (ran) tacticsRun.push("history-abuse");
  }

  // ---- 6. Rapid fire: click the same control ten times in a second ----
  const clickStep = steps.all().find((s) => s.action.kind === "click" && s.surfaceId === s.afterSurfaceId);
  if (clickStep && inTime()) {
    const reached = (await goto(clickStep.surfaceId)) || (await gotoViaTrail(clickStep.stepId));
    if (reached) {
      const stepId = `chaos_rapid_${randomUUID().slice(0, 4)}`;
      for (let i = 0; i < 10; i++) {
        if (!inTime()) break;
        const obs = await perform(clickStep.action, `${stepId}_${i}`, clickStep.surfaceId);
        record("rapid-fire", obs.signals);
      }
      tacticsRun.push("rapid-fire");
    }
  }

  // ---- 7. Offline blip: go offline during an action ----
  if (target.setOffline && target.currentUrl && inTime()) {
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
