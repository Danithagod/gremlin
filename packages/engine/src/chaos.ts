/**
 * Chaos mode (PRD 9.7). Each tactic is a small function so the report can name the tactic
 * that triggered a finding. Tactics built for the submission: viewport swings, double
 * submit, hostile input, invalid form fill, history abuse, rapid fire, offline blip.
 */

import { recordAction } from "./record-action.js";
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
  shouldStop?: () => boolean;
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
  const inTime = () => !opts.shouldStop?.() && (!opts.deadlineAt || Date.now() < opts.deadlineAt);

  const goto = async (surfaceId: string): Promise<boolean> => {
    if (!inTime()) return false;
    const path = graph.pathTo(surfaceId);
    if (!path) return false;
    opts.beginTrail();
    await target.reset();
    for (const edge of path) {
      if (!edge.action) continue;
      if (!inTime()) return false;
      const obs = await recordAction(opts, edge.action, edge.from);
      opts.recordStep(obs, edge.action, edge.from);
    }
    const now = await target.observe();
    return now.id === surfaceId;
  };

  // A trail that adds an item to a cart (or similar state-building click) rebuilds the
  // state a later step depends on, even after the server-side cart is cleared by an order.
  const STATE_BUILDER = /add to cart|buy now|add item/i;
  const trailRebuildsState = (stepId: string) =>
    steps.trailTo(stepId).some((s) => s.action.kind === "click" && STATE_BUILDER.test(s.action.label));
  const lastStateBuilder = () =>
    [...steps.all()].reverse().find((s) => s.action.kind === "click" && STATE_BUILDER.test(s.action.label));

  /**
   * Replay the recorded trail that led to a step, optionally including the step itself.
   * When the trail does not rebuild cart-like state (explore resets its trail on every
   * replay, and earlier orders clear the server cart), replay the last state-building
   * trail and then follow the graph path to the target surface instead.
   */
  const gotoTrail = async (stepId: string, includeLast: boolean): Promise<boolean> => {
    if (!inTime()) return false;
    const trail = steps.trailTo(stepId);
    if (!trail.length) return false;
    opts.beginTrail();
    await target.reset();
    const list = includeLast ? trail : trail.slice(0, -1);
    for (const s of list) {
      if (!inTime()) return false;
      const obs = await recordAction(opts, s.action, s.surfaceId);
      opts.recordStep(obs, s.action, s.surfaceId);
    }
    return true;
  };

  /** Replay the recorded trail that led to a step (minus the step itself) to restore state. */
  const gotoViaTrail = (stepId: string) => gotoTrail(stepId, false);

  const gotoStateful = async (surfaceId: string, preferredStepId?: string): Promise<boolean> => {
    if (!inTime()) return false;
    if (preferredStepId && trailRebuildsState(preferredStepId)) return gotoViaTrail(preferredStepId);
    const builder = lastStateBuilder();
    if (!builder) return preferredStepId ? gotoViaTrail(preferredStepId) : goto(surfaceId);
    opts.beginTrail();
    await target.reset();
    for (const s of steps.trailTo(builder.stepId)) {
      if (!inTime()) return false;
      const obs = await recordAction(opts, s.action, s.surfaceId);
      opts.recordStep(obs, s.action, s.surfaceId);
    }
    for (const edge of graph.pathTo(surfaceId) ?? []) {
      if (!inTime() || !edge.action) return false;
      const obs = await recordAction(opts, edge.action, edge.from);
      opts.recordStep(obs, edge.action, edge.from);
    }
    return true;
  };

  const perform = async (action: Action, stepId: string, surfaceId: string) => {
    const obs = await recordAction(opts, action, surfaceId, stepId);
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
      try { for (const vp of VIEWPORTS) {
        if (!inTime()) break;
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
      } finally { await target.setViewport(1280, 800); }
      tacticsRun.push("viewport-swings");
    }
  }

  // ---- 2. Double submit: click a submit-ish control twice without waiting ----
  if (inTime()) {
  const clickSteps = steps.all().filter((s) => s.action.kind === "click");
  const orderClicks = [...clickSteps].reverse().filter((s) => /place order|pay now|complete order|buy now/i.test(s.action.label));
  const submitStep =
    orderClicks.find((s) => trailRebuildsState(s.stepId)) ??
    orderClicks[0] ??
    [...clickSteps].reverse().find((s) => /submit|send/i.test(s.action.label)) ??
    clickSteps.find((s) => /checkout|apply/i.test(s.action.label));
  if (submitStep) {
    const reached = await gotoStateful(submitStep.surfaceId, submitStep.stepId);
    if (reached && inTime()) {
      const current = await target.observe();
      const stepId = `chaos_double_${randomUUID().slice(0, 4)}`;
      // Two clicks in one recorded step, the way a double-clicking user behaves.
      const doubleAction: Action = {
        ...submitStep.action,
        id: `${submitStep.action.id}_double`,
        label: `Double-click ${submitStep.action.label.replace(/^Click /, "")}`,
        payload: { ...(submitStep.action.payload as Record<string, unknown>), doubleClick: true },
      };
      const obs = await perform(doubleAction, stepId, current.id);
      record("double-submit", obs.signals);
      tacticsRun.push("double-submit");
    }
  }
  }

  // ---- 3. Hostile input: script-like marker into a text field, check for reflection ----
  const fillStep = steps.all().find((s) => s.action.kind === "fill" && /search|query/i.test(s.action.label));
  if (fillStep && inTime()) {
    const reached = (await goto(fillStep.surfaceId)) || (await gotoViaTrail(fillStep.stepId));
    if (reached && inTime()) {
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

  // ---- 3b. Hostile numbers: numeric fields get 0, negative and huge values ----
  // PRD 9.7 hostile input includes negative and huge numbers. Quantity-style fields with a
  // zero minimum are where off-by-one and zero-handling server bugs live.
  if (inTime()) {
    const isNumericFill = (a: Action) => {
      const field = (a.payload as { field?: { inputType?: string; role?: string } } | null)?.field;
      return a.kind === "fill" && (field?.inputType === "number" || field?.role === "spinbutton");
    };
    const allSteps = steps.all();
    const candidates: { nodeId: string; landing?: string; priority: number }[] = [];
    for (const node of graph.nodesList().reverse()) {
      const stub: Surface = { id: node.id, fingerprint: node.fingerprint, summary: node.summary, payload: { url: node.url } };
      let numeric: Action[] = [];
      try { numeric = (await target.actions(stub)).filter(isNumericFill); } catch { continue; }
      if (!numeric.length) continue;
      const landing = [...allSteps].reverse().find((s) => s.afterSurfaceId === node.id);
      // Prefer sub-pages (e.g. a cart) over root-screen variants, and surfaces reached
      // through a recorded action trail; replaying the trail rebuilds stateful screens.
      let pathname = "";
      try { pathname = new URL(node.url).pathname; } catch { /* non-URL surface */ }
      const subPage = pathname && pathname !== "/" ? 2 : 0;
      candidates.push({
        nodeId: node.id,
        landing: landing?.stepId,
        priority: subPage + (landing ? (landing.stepId.startsWith("rp_") ? 1 : 2) : 0),
      });
    }
    candidates.sort((a, b) => b.priority - a.priority);
    let tried = 0;
    for (const candidate of candidates) {
      if (tried >= 3 || !inTime()) break;
      const landingTrail = candidate.landing ? steps.trailTo(candidate.landing) : [];
      const statefulLanding = candidate.landing && landingTrail.some((s) => s.action.kind === "click" && STATE_BUILDER.test(s.action.label));
      const replayed = statefulLanding && candidate.landing ? await gotoTrail(candidate.landing, true) : false;
      if (!replayed && !(await gotoStateful(candidate.nodeId))) continue;
      if (!inTime()) break;
      // The cart is server-side state that grows as the run repeats actions, so the
      // screen may fingerprint differently after replay; enumerate what is on screen now.
      const current = await target.observe();
      graph.addNode(current, 1, (current.payload as { url?: string } | null)?.url ?? "");
      const fresh = (await target.actions(current)).filter(isNumericFill);
      if (!fresh.length) continue;
      for (const action of fresh) {
        const name = (action.payload as { field?: { name?: string } } | null)?.field?.name;
        for (const value of ["0", "-1", "999999"]) {
          if (!inTime()) break;
          const label = name ? `Fill "${name}" with ${value}` : action.label;
          const obs = await perform(
            { ...action, label, payload: { ...(action.payload as object), value } },
            `chaos_number_${randomUUID().slice(0, 4)}`,
            current.id,
          );
          record("hostile-number", obs.signals);
        }
      }
      tacticsRun.push("hostile-number");
      tried++;
    }
  }

  // ---- 4. Invalid form fill: an invalid email must not be accepted ----
  const emailFills = steps.all().filter((s) => s.action.kind === "fill" && /email/i.test(s.action.label));
  const allSteps = steps.all();
  const hasOrderSubmit = (surfaceId: string) =>
    allSteps.some((t) => t.surfaceId === surfaceId && t.action.kind === "click" && /place order|pay now|order|submit/i.test(t.action.label));
  const emailFill =
    [...emailFills].reverse().find((s) => hasOrderSubmit(s.surfaceId) && trailRebuildsState(s.stepId)) ??
    [...emailFills].reverse().find((s) => hasOrderSubmit(s.surfaceId)) ??
    emailFills[emailFills.length - 1];
  if (emailFill && inTime()) {
    const reached = await gotoStateful(emailFill.surfaceId, emailFill.stepId);
    if (reached && inTime()) {
      const current = await target.observe();
      const invalid: Action = {
        ...emailFill.action,
        id: `${emailFill.action.id}_invalid`,
        label: `Fill "${emailFill.action.label}" with an invalid address`,
        payload: { ...(emailFill.action.payload as Record<string, unknown>), value: "not-an-email" },
      };
      await perform(invalid, `chaos_invalid_${randomUUID().slice(0, 4)}`, current.id);
      const afterInvalid = await target.observe();
      const onScreen = await target.actions(afterInvalid);
      const submit =
        onScreen.find((a) => a.kind === "click" && /place order|pay now/i.test(a.label)) ??
        onScreen.find((a) => a.kind === "click" && /order|submit|send/i.test(a.label));
      if (submit && inTime()) {
        const obs = await perform(submit, `chaos_invalid_submit_${randomUUID().slice(0, 4)}`, afterInvalid.id);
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
      // Prefer order/confirmation-style navigations reached by a state-building trail:
      // that is where Back most often breaks, and the replay must rebuild the cart/form.
      .sort((a, b) => {
        const score = (s: typeof a) =>
          (/place order|pay now|buy now|confirm|order/i.test(s.action.label) ? 1 : 0) +
          (trailRebuildsState(s.stepId) ? 2 : 0);
        return score(b) - score(a);
      })
      .slice(0, 2);
    let ran = false;
    for (const navStep of navSteps) {
      if (!inTime()) break;
      const reached = await gotoStateful(navStep.surfaceId, navStep.stepId);
      if (!reached || !inTime()) continue;
      const before = await target.observe();
      const stepId = `chaos_history_${randomUUID().slice(0, 4)}`;
      const obs = await perform(navStep.action, stepId, before.id);
      record("history-abuse", obs.signals);
      const forward = await target.observe();
      // If the screen we landed on offers a safe way to move on (e.g. "Keep shopping"
      // from a confirmation page), take it and check Back restores the screen we left.
      const forwardActions = await target.actions(forward);
      // Prefer the page's explicit exit ("Keep shopping") over generic header links; a
      // brand link matching /shop/ is navigation, but the primary exit is the clearer check.
      const safeClick = (a: Action) => a.kind === "click" && a.risk !== "destructive" && a.risk !== "external";
      const next =
        forwardActions.find((a) => safeClick(a) && /keep shopping/i.test(a.label)) ??
        forwardActions.find((a) => safeClick(a) && /continue|back to|return|done|home/i.test(a.label));
      let expected = before.id;
      let signalStepId = stepId;
      if (next && inTime()) {
        const stepId2 = `chaos_history2_${randomUUID().slice(0, 4)}`;
        const obs2 = await perform(next, stepId2, forward.id);
        record("history-abuse", obs2.signals);
        expected = forward.id;
        signalStepId = stepId2;
      }
      if (!inTime()) break;
      await target.goBack();
      const back = await target.observe();
      if (back.id !== expected) {
        const s = signal(
          "nav.back-broken",
          "navigation",
          0.5,
          `Going back did not restore the previous screen (${expected} → ${back.id})`,
          { expected, landed: back.id, route: (forward.payload as {url?:string})?.url },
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
    if (reached && inTime()) {
      const stepId = `chaos_rapid_${randomUUID().slice(0, 4)}`;
      const obs = await perform({...clickStep.action, label:"Rapid " + clickStep.action.label,
        payload: { ...(clickStep.action.payload as object), repeat: 10 }}, stepId, clickStep.surfaceId);
      record("rapid-fire", obs.signals);
      tacticsRun.push("rapid-fire");
    }
  }

  // Restart between presentation changes so the next tactic gets a clean viewport.
  if (inTime() && graph.node(opts.startSurfaceId)) {
    const fromStart = async (name: string, action: Action) => {
      if (!inTime()) return;
      opts.beginTrail();
      await target.reset();
      if (!inTime()) return;
      const obs = await perform(action, "chaos_" + name, opts.startSurfaceId);
      record(name, obs.signals);
      tacticsRun.push(name);
    };
    for (const condition of ["zoom","throttle"]) {
      if (condition === "throttle" && !target.setCPUThrottle) continue;
      await fromStart(condition, {id:condition,kind:"navigate",risk:"safe",label:"Reload with "+condition,
        payload:{key:"reload",[condition]:condition==="zoom"?2:4}});
    }
    const button = steps.all().find(s => s.surfaceId === opts.startSurfaceId && s.action.kind === "click"
      && s.action.risk === "safe" && /view|open|show/i.test(s.action.label))?.action;
    if (button) await fromStart("click-while-loading", {...button,
      payload:{...(button.payload as object), duringLoad:true}});
    if (inTime()) {
      opts.beginTrail();
      await target.reset();
      for (let i=0; i<6 && inTime(); i++) {
        const obs = await perform({id:"tab",kind:"press",risk:"safe",label:"Press Tab",payload:{key:"Tab"}},
          "chaos_tab_" + i, opts.startSurfaceId);
        record("keyboard-only", obs.signals);
      }
      tacticsRun.push("keyboard-only");
    }
    if (fillStep && inTime() && await goto(fillStep.surfaceId)) {
      for (const [i,value] of ["", "   ", "  padded  ", "שלום", "🎉", "x".repeat(10000)].entries()) {
        if (!inTime()) break;
        const obs = await perform({...fillStep.action, label: "Text boundary " + i,
          payload:{...(fillStep.action.payload as object), value}}, "chaos_text_" + i, fillStep.surfaceId);
        record("text-boundaries", obs.signals);
      }
      tacticsRun.push("text-boundaries");
    }
  }

  // ---- 7. Offline blip: go offline during an action ----
  if (target.setOffline && target.currentUrl && inTime()) {
    const reached = await goto(opts.startSurfaceId);
    if (reached && inTime()) {
      try { await target.setOffline(true);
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
      } finally { await target.setOffline(false); }
      if (inTime()) await target.reset();
      tacticsRun.push("offline-blip");
    }
  }

  void record;
  void steps;
  return { tacticsRun, signals };
}
