/**
 * Mission mode (PRD 9.9): the Brain proposes realistic user journeys from the app map,
 * then drives each one one action at a time, choosing only from enumerated action ids.
 */

import { randomUUID } from "node:crypto";
import type { Action, Observation, Signal, Surface, Target } from "@gremlin/core";
import { missionStepTask, proposeMissionsTask, type Brain } from "@gremlin/brain";
import type { StateGraph } from "./graph.js";
import type { StepLog } from "./steps.js";

export interface MissionOptions {
  target: Target;
  graph: StateGraph;
  steps: StepLog;
  brain: Brain;
  startSurfaceId: string;
  maxMissions: number;
  maxStepsPerMission: number;
  /**
   * Journeys given by the plan (PRD §9.11): run these, in order, instead of asking the model
   * to propose some. `context` (the team's answers) goes with every step.
   */
  missions?: { goal: string; success: string; context?: string; maxSteps?: number }[];
  /** How long to let a screen finish loading before taking "stuck" for an answer (default 2.5 s) */
  recheckMs?: number;
  shouldStop: () => boolean;
  /** The phase step budget is spent: start no new scenario (the one running may finish). */
  budgetSpent?: () => boolean;
  emit(event: Record<string, unknown> & { type: string }): void;
  log(message: string, level?: "info" | "warn" | "error"): void;
  elapsed(): number;
  /** Start a fresh execution trail (the target was reset) */
  beginTrail(): void;
  recordStep(step: {
    stepId: string;
    surfaceId: string;
    afterSurfaceId: string;
    action: Action;
    durationMs: number;
    settleMs: number;
    interactionMs: number | null;
    signals: Observation["signals"];
    writes?: Observation["writes"];
  }): void;
}

export interface MissionResult {
  missions: number;
  steps: number;
  signals: Signal[];
  stopReason: "completed" | "stop-requested";
  /** How each journey ended, in the order run */
  outcomes: { goal: string; ended: MissionEnd; steps: number; signals: number; stepIds: string[] }[];
}

export type MissionEnd = "done" | "stuck" | "aborted" | "step-cap" | "stop-requested";

export async function runMission(opts: MissionOptions): Promise<MissionResult> {
  const { graph, brain } = opts;
  const signals: Signal[] = [];
  const stopReason: MissionResult["stopReason"] = "completed";
  const outcomes: MissionResult["outcomes"] = [];

  if (opts.missions) return runJourneys(opts, opts.missions.slice(0, opts.maxMissions), { signals, outcomes });

  // 1. Give the Brain the app map and ask for realistic journeys (up to five).
  const map = graph
    .nodesList()
    .map((n) => {
      const edges = graph
        .edgesFrom(n.id)
        .map((e) => `"${e.actionLabel}" -> ${e.to}`)
        .join("; ");
      const label = n.label ? ` [${n.label}]` : "";
      // Controls seen but not yet used, so journeys can go where explore did not.
      const used = new Set(graph.edgesFrom(n.id).map((e) => e.actionLabel));
      const untried = (n.controls ?? []).filter((c) => !used.has(c) && c !== "Reload the page").slice(0, 15);
      const rest = untried.length ? ` | not yet tried: ${untried.map((c) => `"${c}"`).join(", ")}` : "";
      return `${n.id}${n.url ? ` (${n.url})` : ""}${label}: ${edges || "(no outgoing actions)"}${rest}`;
    })
    .join("\n");
  const proposed = await brain.run(proposeMissionsTask({ map, startSurfaceId: opts.startSurfaceId }));
  const missions = proposed.value.missions.slice(0, opts.maxMissions);
  if (!missions.length) {
    // PRD v2 9.9: no hardcoded journey to fall back on.
    opts.log(`Mission: skipped, no journeys proposed (${proposed.ok ? "the model proposed none" : "model off or failed"})`, "warn");
    return { missions: 0, steps: 0, signals, stopReason, outcomes };
  }
  opts.log(`Mission: ${missions.length} journey(s) proposed: ${missions.map((m) => m.goal).join(" | ")}`);
  return runJourneys(opts, missions, { signals, outcomes });
}

async function runJourneys(
  opts: MissionOptions,
  missions: NonNullable<MissionOptions["missions"]>,
  acc: { signals: Signal[]; outcomes: MissionResult["outcomes"] },
): Promise<MissionResult> {
  const { target, graph, brain } = opts;
  const { signals, outcomes } = acc;
  let steps = 0;
  let missionsRun = 0;
  let stopReason: MissionResult["stopReason"] = "completed";
  // Set when a step could not ask the model at all: no later scenario could either.
  let outOfCalls = "";

  for (const [missionIndex, mission] of missions.entries()) {
    if (opts.shouldStop() || opts.budgetSpent?.()) {
      stopReason = "stop-requested";
      break;
    }
    opts.beginTrail();
    await target.reset();
    let current: Surface = await target.observe();
    const history: string[] = [];
    const failedActions = new Set<string>();
    let lastStepId = "";
    let ended: MissionEnd = "step-cap";
    const before = { steps, signals: signals.length };
    const stepIds: string[] = [];
    const cap = mission.maxSteps ?? opts.maxStepsPerMission;
    let rechecked = false;

    for (let i = 0; i < cap; i++) {
      if (opts.shouldStop()) {
        stopReason = "stop-requested";
        ended = "stop-requested";
        break;
      }
      const allActions = (await target.actions(current)).filter(a => a.risk !== "external" && a.risk !== "unknown");
      // Do not offer actions that already did nothing / threw on this screen.
      const fresh = allActions.filter((a) => !failedActions.has(a.id));
      const actions = fresh.length ? fresh : allActions;
      const stepTask = missionStepTask({
        goal: mission.goal,
        success: mission.success,
        surfaceSummary: current.summary.slice(0, 3000),
        history,
        actions: actions.map((a) => ({ id: a.id, label: a.label, kind: a.kind, risk: a.risk })),
        context: mission.context,
      });
      const decision = await brain.run(stepTask);
      if (opts.shouldStop()) { ended = "stop-requested"; break; }
      const choice = decision.value.actionId;
      if (choice === "done") {
        ended = "done";
        opts.log(`Mission ${missionIndex + 1}: done after ${i} step(s) — ${mission.goal}`);
        break;
      }
      const action = actions.find((a) => a.id === choice);
      if (choice !== "stuck" && !action) {
        // The model was unavailable ("abort") or answered with an id that is not on this
        // screen. Either way the app did nothing wrong: end the journey without a signal.
        ended = "aborted";
        // Say why: a spent call share is not the model being down (marketing-os, 19 Dec, logged
        // "The model was unavailable" for 20 scenarios when the scenarios' share was used up).
        const why = decision.ok ? "" : decision.call.error ?? "";
        if (choice === "abort" && /^(budget spent|deadline reached|model off)$/.test(why)) outOfCalls = why;
        opts.log(
          `Mission ${missionIndex + 1}: abandoned — ${choice !== "abort" ? `the model chose an unknown action (${choice || "empty"})`
            : why === "budget spent" ? "the scenarios' share of model calls is spent"
            : why === "deadline reached" ? "the run's time is up"
            : decision.value.reason ?? "model unavailable"}`,
          "warn",
        );
        break;
      }
      // "Stuck" on a screen still loading (an intro animation covering the page) is not the app
      // blocking the way: look once more after a moment, and go on if it now offers more (Port,
      // 19 Dec: planned under its intro loader, only Escape and reload were there to choose).
      if (choice === "stuck" && !rechecked) {
        rechecked = true;
        await new Promise((r) => setTimeout(r, opts.recheckMs ?? 2500));
        const again = await target.observe();
        const offered = new Set(allActions.map((a) => a.id));
        const more = (await target.actions(again)).some((a) => a.risk !== "external" && a.risk !== "unknown" && !offered.has(a.id));
        if (more) {
          opts.log(`Mission ${missionIndex + 1}: the screen was still loading; looked again before giving up`);
          history.push("(waited: the screen had not finished loading and now offers more controls)");
          current = again;
          i--;
          continue;
        }
      }
      if (choice === "stuck" || !action) {
        ended = "stuck";
        const reason = decision.value.reason || "The model could not make progress";
        const signal: Signal = {
          id: `sig_${randomUUID().slice(0, 8)}`,
          detector: "nav.mission-stuck",
          category: "navigation",
          weight: 0.5,
          message: `Mission stuck: ${mission.goal} — ${reason}`,
          data: { goal: mission.goal, reason },
          stepId: lastStepId,
          at: opts.elapsed(),
        };
        signals.push(signal);
        opts.emit({ type: "signal.raised", signal });
        opts.log(`Mission ${missionIndex + 1}: stuck — ${reason}`, "warn");
        break;
      }

      const stepId = `ms_${missionIndex + 1}_${String(i + 1).padStart(2, "0")}_${randomUUID().slice(0, 4)}`;
      opts.emit({
        type: "step.started",
        // The model chose this action (mission-step task).
        actor: "model",
        stepId,
        surfaceId: current.id,
        actionId: action.id,
        actionLabel: action.label,
        depth: 0,
      });
      const obs: Observation = await target.perform(action, stepId);
      steps++;
      stepIds.push(stepId);
      if (obs.signals.length) {
        signals.push(...obs.signals);
        opts.log(
          `Mission ${missionIndex + 1}: ${action.label} → ${obs.signals.length} signal(s): ${obs.signals.map((s) => s.detector).join(", ")}`,
          "warn",
        );
      }
      const afterSurface = await target.observe();
      graph.addEdge({ from: current.id, actionId: action.id, actionLabel: action.label, to: obs.after, stepId, action });
      graph.addNode(afterSurface, 1, urlOf(afterSurface));
      const beforeShot = `steps/${stepId}/before.png`;
      const afterShot = `steps/${stepId}/after.png`;
      opts.emit({
        type: "step.completed",
        stepId,
        surfaceId: current.id,
        afterSurfaceId: obs.after,
        actionLabel: action.label,
        durationMs: obs.durationMs,
        settleMs: obs.settleMs,
        interactionMs: obs.interactionMs ?? null,
        screenshotBefore: beforeShot,
        screenshotAfter: afterShot,
      });
      opts.recordStep({
        stepId,
        surfaceId: current.id,
        afterSurfaceId: obs.after,
        action,
        durationMs: obs.durationMs,
        settleMs: obs.settleMs,
        interactionMs: obs.interactionMs ?? null,
        signals: obs.signals,
        writes: obs.writes,
      });
      const failed = obs.signals.some((s) => s.detector === "control.dead" || s.detector === "js.exception");
      history.push(`${action.label} -> ${obs.after}${failed ? " (did nothing or threw — avoid this action)" : ""}`);
      if (obs.after !== current.id) failedActions.clear();
      else if (failed) failedActions.add(action.id);
      lastStepId = stepId;
      current = afterSurface;
    }

    if (ended === "stop-requested") {
      opts.log(`Mission ${missionIndex + 1}: stopped after ${history.length} step(s) (phase time or stop request) — ${mission.goal}`, "warn");
    }
    if (ended === "step-cap") {
      opts.log(`Mission ${missionIndex + 1}: hit the ${cap}-step cap — ${mission.goal}`, "warn");
    }
    missionsRun++;
    outcomes.push({ goal: mission.goal, ended, steps: steps - before.steps, signals: signals.length - before.signals, stepIds });
    if (stopReason === "stop-requested") break;
    if (outOfCalls) {
      const left = missions.length - missionIndex - 1;
      if (left) opts.log(`Scenarios: ${left} left unrun, ${outOfCalls === "budget spent" ? "the scenarios' share of model calls is spent" : outOfCalls === "deadline reached" ? "the run's time is up" : "the model is off"}`, "warn");
      break;
    }
  }

  return { missions: missionsRun, steps, signals, stopReason, outcomes };
}

function urlOf(surface: Surface): string {
  const p = surface.payload as { url?: string } | undefined;
  return p?.url ?? "";
}
