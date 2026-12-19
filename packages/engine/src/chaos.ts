/**
 * Chaos mode (PRD 9.7). Each tactic is a small function so the report can name the tactic
 * that triggered a finding. Tactics built for the submission: viewport swings, double
 * submit, hostile input, invalid form fill, history abuse, rapid fire, offline blip.
 */

import { recordAction } from "./record-action.js";
import { randomUUID } from "node:crypto";
import type { Action, Signal, Surface, Target } from "@gremlin/core";
import type { StateGraph } from "./graph.js";
import { buildsState, isSubmit, type StepLog, type StepRecord } from "./steps.js";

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

/**
 * What Back restored. When it reached the right address but another screen, a page that changes
 * on its own (a rotating hero) is never the same screen twice, so the screen is watched for up to
 * `polls` seconds, whatever is left of the chaos window: it may become the screen we left; if it
 * changes by itself (`drifts`), only the address can be judged, and it matched. A screen that
 * stays wrong is Back's fault (Port, 19 Dec: a hero holding each of five slides 4.4 s read as
 * "Back skipped a screen").
 */
export async function judgeBack(
  observe: () => Promise<Surface>, expected: string, expectedUrl: string,
  opts: { shouldStop?: () => boolean; polls?: number; waitMs?: number } = {},
): Promise<{ landed: Surface; drifts: boolean }> {
  const urlOf = (s: Surface) => (s.payload as { url?: string } | undefined)?.url ?? "";
  let landed = await observe();
  if (landed.id === expected || !expectedUrl || urlOf(landed) !== expectedUrl) return { landed, drifts: false };
  const first = landed.id;
  for (let i = 0; i < (opts.polls ?? 8) && !opts.shouldStop?.(); i++) {
    await new Promise((r) => setTimeout(r, opts.waitMs ?? 1000));
    landed = await observe();
    if (landed.id === expected) return { landed, drifts: false };
    if (landed.id !== first) return { landed, drifts: true };
  }
  return { landed, drifts: false };
}

export async function runChaos(opts: ChaosOptions): Promise<ChaosResult> {
  const { graph, steps, target, emit } = opts;
  const signals: Signal[] = [];
  const tacticsRun: string[] = [];

  const record = (tactic: string, observationSignals: Signal[]) => {
    signals.push(...observationSignals);
  };
  const inTime = () => !opts.shouldStop?.() && (!opts.deadlineAt || Date.now() < opts.deadlineAt);
  /** When a tactic's fair share of the time left ends, with `left` tactics (itself included) still to run. */
  const shareEnd = (left: number) => (opts.deadlineAt ? Date.now() + (opts.deadlineAt - Date.now()) / left : Number.POSITIVE_INFINITY);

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

  // A trail containing a click that changed server state (a successful write that was not a
  // form submit) rebuilds the state a later step depends on, even after a later submit has
  // consumed it. Decided from recorded network writes, never from labels.
  const trailRebuildsState = (stepId: string) => steps.trailTo(stepId).some(buildsState);
  const lastStateBuilder = () => [...steps.all()].reverse().find(buildsState);
  const accepted = (s: StepRecord) => s.writes.some((w) => w.status >= 200 && w.status < 300);
  const payloadOf = (a: Action) => (a.payload ?? {}) as { submit?: boolean; inNav?: boolean; elementRole?: string; field?: { inputType?: string; role?: string } };

  /**
   * Replay the recorded trail that led to a step, optionally including the step itself.
   * When the trail does not rebuild server state (explore resets its trail on every replay,
   * and a later submit may have consumed that state), replay the last state-building trail
   * and then follow the graph path to the target surface instead.
   */
  /**
   * Replay recorded steps in order. When a step lands on a screen that a later step starts from,
   * the steps in between are skipped: the server's shared state can already be where the trail
   * was going (a cart another replay filled), and replaying them only waits out a timeout per
   * control that is not on the page (eval, 19 Dec: three such clicks took 20 s of chaos's 35).
   */
  const replaySteps = async (list: StepRecord[]): Promise<boolean> => {
    for (let i = 0; i < list.length; i++) {
      if (!inTime()) return false;
      const s = list[i]!;
      const obs = await recordAction(opts, s.action, s.surfaceId);
      opts.recordStep(obs, s.action, s.surfaceId);
      i = nextReplayIndex(list, i, obs.after) - 1;
    }
    return true;
  };

  const gotoTrail = async (stepId: string, includeLast: boolean): Promise<boolean> => {
    if (!inTime()) return false;
    const trail = steps.trailTo(stepId);
    if (!trail.length) return false;
    opts.beginTrail();
    await target.reset();
    return replaySteps(includeLast ? trail : trail.slice(0, -1));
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
    if (!(await replaySteps(steps.trailTo(builder.stepId)))) return false;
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

  // ---- 2. Double submit: click a form's submit control twice without waiting ----
  if (inTime()) {
  const clickSteps = [...steps.all().filter((s) => s.action.kind === "click")].reverse();
  const acceptedSubmits = clickSteps.filter((s) => isSubmit(s) && accepted(s));
  const submitStep =
    acceptedSubmits.find((s) => trailRebuildsState(s.stepId)) ??
    acceptedSubmits[0] ??
    clickSteps.find(isSubmit) ??
    clickSteps.find((s) => accepted(s) && s.action.risk !== "destructive");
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

  // ---- 2b. History abuse: go back after navigations and compare surfaces ----
  // Early in the order: Back after a submit is where history breaks most, and the later
  // tactics (three rounds of hostile numbers) can use up the window first (18 Dec).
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
      // Prefer navigations made by a form submit and reached by a state-building trail:
      // that is where Back most often breaks, and the replay must rebuild the state.
      // A submit first, whatever else: Back after a submit is where history breaks most.
      .sort((a, b) => {
        const score = (s: typeof a) => (isSubmit(s) ? 4 : 0) + (trailRebuildsState(s.stepId) ? 2 : 0);
        return score(b) - score(a);
      })
      .slice(0, 2);
    opts.log(`Chaos: history abuse after ${navSteps.map((s) => `${s.action.label} (${s.stepId}${isSubmit(s) ? ", submit" : ""}${trailRebuildsState(s.stepId) ? ", rebuilds state" : ""})`).join("; ") || "no navigation"}`);
    let ran = false;
    // The first navigation always runs; a second only within this tactic's share of the window,
    // so hostile input, invalid forms and hostile numbers still get theirs (19 Dec: two
    // state-rebuilding replays here used 14 of chaos's 31 s and B02 and B07 were never tried).
    const share = shareEnd(4);
    for (const [i, navStep] of navSteps.entries()) {
      if (!inTime()) break;
      if (i > 0 && Date.now() > share) {
        opts.log(`Chaos: history abuse stopped after one navigation to leave time for the other tactics`);
        break;
      }
      const reached = await gotoStateful(navStep.surfaceId, navStep.stepId);
      if (!reached || !inTime()) continue;
      const before = await target.observe();
      const stepId = `chaos_history_${randomUUID().slice(0, 4)}`;
      const obs = await perform(navStep.action, stepId, before.id);
      record("history-abuse", obs.signals);
      const forward = await target.observe();
      const urlOf = (s: { payload?: unknown }) => (s.payload as { url?: string } | undefined)?.url ?? "";
      // The graph can call a click a navigation when two pages share a screen fingerprint;
      // what counts is whether this click changed the URL now. A copy button that did not has
      // no history entry for Back to undo (seen live, 19 Dec, after the second-click fix).
      if (urlOf(forward) === urlOf(before)) {
        opts.log(`Chaos: history abuse skipped "${navStep.action.label}": it did not change the URL this time`);
        continue;
      }
      // If the screen we landed on offers its own way to move on (a link in the page body,
      // not site navigation), take it and check Back restores the screen we left.
      const forwardActions = await target.actions(forward);
      const safeClick = (a: Action) => a.kind === "click" && a.risk !== "destructive" && a.risk !== "external";
      const next =
        forwardActions.find((a) => safeClick(a) && !payloadOf(a).inNav && payloadOf(a).elementRole === "link") ??
        forwardActions.find((a) => safeClick(a) && !payloadOf(a).inNav && payloadOf(a).elementRole === "button");
      let expected = before.id;
      let expectedUrl = urlOf(before);
      let signalStepId = stepId;
      if (next && inTime()) {
        const stepId2 = `chaos_history2_${randomUUID().slice(0, 4)}`;
        const obs2 = await perform(next, stepId2, forward.id);
        record("history-abuse", obs2.signals);
        // Only a click that changed the URL added a history entry for Back to undo. After one
        // that did not (a copy button, a toggle) Back rightly leaves the page: seen live,
        // 18 Dec, a "Copy" click reported as Back skipping a screen.
        if (urlOf(await target.observe()) !== urlOf(forward)) {
          expected = forward.id;
          expectedUrl = urlOf(forward);
          signalStepId = stepId2;
        }
      }
      if (!inTime()) break;
      await target.goBack();
      const { landed: back, drifts } = await judgeBack(() => target.observe(), expected, expectedUrl, { shouldStop: opts.shouldStop });
      if (drifts) opts.log(`Chaos: Back returned to ${expectedUrl}, a screen that changes on its own; the address matched`);
      if (back.id !== expected && !drifts) {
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

  // ---- 3. Hostile input: script-like marker into a text field, check for reflection ----
  const textFills = steps.all().filter((s) => {
    const field = payloadOf(s.action).field;
    return s.action.kind === "fill" && (field?.role === "searchbox" || field?.role === "textbox");
  });
  const fillStep =
    textFills.find((s) => payloadOf(s.action).field?.role === "searchbox" || payloadOf(s.action).field?.inputType === "search") ??
    textFills[0];
  if (fillStep && inTime()) {
    const reached = (await goto(fillStep.surfaceId)) || (await gotoViaTrail(fillStep.stepId));
    if (reached && inTime()) {
      const hostile: Action = {
        ...fillStep.action,
        id: `${fillStep.action.id}_hostile`,
        label: `Fill "${fieldName(fillStep.action)}" with markup`,
        payload: { ...(fillStep.action.payload as Record<string, unknown>), value: MARKER },
      };
      const obs = await perform(hostile, `chaos_hostile_${randomUUID().slice(0, 4)}`, fillStep.surfaceId);
      record("hostile-input", obs.signals);
      tacticsRun.push("hostile-input");
    }
  }

  // ---- 3a. Invalid form fill: an invalid email must not be accepted ----
  // Before hostile numbers: a form that takes a malformed email is the commoner bug, and
  // rounds of hostile numbers can use up the window first (18 Dec).
  const emailFills = steps.all().filter((s) => s.action.kind === "fill" && payloadOf(s.action).field?.inputType === "email");
  const allSteps = steps.all();
  const hasSubmit = (surfaceId: string) => allSteps.some((t) => t.surfaceId === surfaceId && isSubmit(t));
  const emailFill =
    [...emailFills].reverse().find((s) => hasSubmit(s.surfaceId) && trailRebuildsState(s.stepId)) ??
    [...emailFills].reverse().find((s) => hasSubmit(s.surfaceId)) ??
    emailFills[emailFills.length - 1];
  if (emailFill && inTime()) {
    const reached = await gotoStateful(emailFill.surfaceId, emailFill.stepId);
    if (reached && inTime()) {
      const current = await target.observe();
      const invalid: Action = {
        ...emailFill.action,
        id: `${emailFill.action.id}_invalid`,
        label: `Fill "${fieldName(emailFill.action)}" with an invalid address`,
        payload: { ...(emailFill.action.payload as Record<string, unknown>), value: "not-an-email" },
      };
      await perform(invalid, `chaos_invalid_${randomUUID().slice(0, 4)}`, current.id);
      const afterInvalid = await target.observe();
      const onScreen = await target.actions(afterInvalid);
      const submit = onScreen.find((a) => a.kind === "click" && payloadOf(a).submit);
      if (submit && inTime()) {
        const obs = await perform(submit, `chaos_invalid_submit_${randomUUID().slice(0, 4)}`, afterInvalid.id);
        record("invalid-form", obs.signals);
        tacticsRun.push("invalid-form");
      }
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
      // Prefer sub-pages over root-screen variants, and surfaces reached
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
      const statefulLanding = candidate.landing && landingTrail.some(buildsState);
      const replayed = statefulLanding && candidate.landing ? await gotoTrail(candidate.landing, true) : false;
      if (!replayed && !(await gotoStateful(candidate.nodeId))) continue;
      if (!inTime()) break;
      // Server-side state grows as the run repeats actions, so the screen may fingerprint
      // differently after replay; enumerate what is on screen now.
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
      && s.action.risk === "safe" && payloadOf(s.action).elementRole === "button" && !payloadOf(s.action).inNav)?.action;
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

/** The field name of a recorded fill, for labels ("Fill \"Search\" with x" -> "Search"). */
function fieldName(action: { label: string; payload: unknown }): string {
  const name = (action.payload as { field?: { name?: string } } | null)?.field?.name;
  return name || /^Fill "(.*)" with /.exec(action.label)?.[1] || action.label;
}

/**
 * Where a trail replay goes on after step i landed on `landed`: the next step, or, when the
 * step landed somewhere else, the first later step that starts from that screen.
 */
export function nextReplayIndex(list: Pick<StepRecord, "surfaceId" | "afterSurfaceId">[], i: number, landed: string): number {
  if (landed === list[i]?.afterSurfaceId) return i + 1;
  const ahead = list.findIndex((x, j) => j > i + 1 && x.surfaceId === landed);
  return ahead > 0 ? ahead : i + 1;
}
