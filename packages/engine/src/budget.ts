/**
 * Step budgets (decision, 19 Dec 2026). A phase used to end at a fixed share of the clock, so a
 * slow model reply or a heavy page (Port: 4 to 10 s a step) changed how far a run got: runs of
 * the same length on one app used anywhere from 44 to 84 model calls.
 *
 * Exploring first measures this app's pace: how long a step takes, and how long one takes when the
 * model chooses it. Each later phase then gets a number of steps from its share of the time left,
 * at that pace, rounded generously up. A phase ends when its work is done or its steps are spent;
 * its time share is a ceiling with room to spare (half its slice again), and the time held back
 * for replays is never touched.
 */

import type { ModelCall } from "@gremlin/core";

export interface Pace {
  /** A step chosen by code (coverage, chaos, soak), in ms */
  stepMs: number;
  /** A step the model chooses (a scenario step), in ms */
  modelStepMs: number;
}

/** Round up to a step of `to`, so two runs at nearly the same pace get the same budgets. */
const roundUp = (n: number, to: number) => Math.ceil(n / to) * to;

/**
 * The pace from exploring: wall time per explore step, and that plus the median model answer
 * time (cached answers count, at their real near-zero time). Rounded up to 250 and 500 ms.
 */
export function measurePace(exploreMs: number, exploreSteps: number, calls: ModelCall[]): Pace {
  const stepMs = roundUp(Math.max(300, exploreMs / Math.max(1, exploreSteps)), 250);
  const times = calls.filter((c) => c.ok && c.task !== "plan-app").map((c) => c.latencyMs).sort((a, b) => a - b);
  const median = times.length ? times[Math.floor(times.length / 2)]! : 2000;
  return { stepMs, modelStepMs: roundUp(stepMs + median, 500) };
}

export interface PhaseShare {
  name: string;
  /** Its slice of the run, as a fraction of the time budget */
  share: number;
  /** Whether the model chooses its steps */
  model: boolean;
}

/**
 * Steps for each phase: its part of the time available, at the measured pace, times 1.25, rounded
 * up to a multiple of 5. At least 5 each, so no phase is skipped outright.
 */
export function stepBudgets(availableMs: number, pace: Pace, phases: PhaseShare[]): Record<string, number> {
  const total = phases.reduce((sum, p) => sum + p.share, 0) || 1;
  const out: Record<string, number> = {};
  for (const p of phases) {
    const ms = (availableMs * p.share) / total;
    out[p.name] = Math.max(5, roundUp((1.25 * ms) / (p.model ? pace.modelStepMs : pace.stepMs), 5));
  }
  return out;
}

/** A phase's step counter: spent once `budget` steps have run since it started. */
export function stepGate(count: () => number, budget: number | undefined): () => boolean {
  if (budget == null) return () => false;
  const at = count();
  return () => count() - at >= budget;
}
