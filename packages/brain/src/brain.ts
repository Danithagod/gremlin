/** The Brain (PRD 7.2, 11): the only place model calls happen. */

import type { z } from "zod";
import type { ModelCall } from "@gremlin/core";

export type PhaseShare = "explore" | "chaos" | "mission" | "triage" | "report" | "spec" | "judge" | "adjudicate" | "design" | "plan";

export interface BudgetState {
  total: number;
  used: number;
  remaining: number;
  shares: Record<PhaseShare, { total: number; used: number }>;
  off: boolean;
  offReason?: string;
}

export interface BrainResult<T> {
  ok: boolean;
  value: T;
  cached: boolean;
  call: ModelCall;
}

export interface BrainTask<T> {
  /** Earlier limit for a task belonging to a time-boxed phase. */
  deadlineAt?: number;
  /** Task name, used in the ledger and the cache key */
  name: string;
  phase: PhaseShare;
  system: string;
  user: string;
  /** Output type T; the input may be looser (lenient enums are mapped by preprocessing). */
  schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  /** Code-only answer used when the model is off, over budget, or fails twice */
  fallback: () => T;
  /**
   * Screenshots for the model to look at, with the text. Not part of the cache key unless
   * `imagesInKey` is set: for most tasks the text already describes the screen, and pixels
   * differ between runs of the same screen.
   */
  images?: { mime: "image/png" | "image/jpeg"; base64: string }[];
  /** The answer depends on what the pictures show (design review): their hash joins the cache key. */
  imagesInKey?: boolean;
  /**
   * The task is pointless without its pictures: if the served model refuses them, the task
   * falls back instead of asking again without them.
   */
  imagesRequired?: boolean;
  /** Bump when a prompt changes so the cache does not serve stale shapes */
  promptVersion: number;
  /** Completion cap sized to the task's schema (PRD 11.2). Default 3000 (reasoning models think first). Doubled once on truncation. */
  maxTokens?: number;
  /** Per-request timeout; default 20 s. A one-off planning call may take longer. */
  timeoutMs?: number;
}

export interface Brain {
  setDeadline?(deadlineAt: number): void;
  run<T>(task: BrainTask<T>): Promise<BrainResult<T>>;
  budget(): BudgetState;
  ledger(): ModelCall[];
  /** Turn the model off for the rest of the run (allowance paused, repeated failures). */
  disable(reason: string): void;
}

/** Split of the model budget by use (PRD v2 11.3). Triage and adjudicate are protected. */
export function defaultShares(total: number): Record<PhaseShare, { total: number; used: number }> {
  const pct: Record<PhaseShare, number> = {
    // design: the design review's own share, so judging steps cannot spend it (decisions, 17 Dec 2026).
    // plan: the plan-app call (decisions, 18 Dec 2026), taken from explore.
    spec: 0.22, judge: 0.22, adjudicate: 0.11, explore: 0.07, plan: 0.03, chaos: 0.03, mission: 0.08, triage: 0.11, design: 0.08, report: 0.05,
  };
  const shares = {} as Record<PhaseShare, { total: number; used: number }>;
  let assigned = 0;
  const keys = Object.keys(pct) as PhaseShare[];
  keys.forEach((k, i) => {
    const v = i === keys.length - 1 ? total - assigned : Math.floor(total * pct[k]!);
    shares[k] = { total: v, used: 0 };
    assigned += v;
  });
  return shares;
}

export function emptyBudgetState(total: number): BudgetState {
  return { total, used: 0, remaining: total, shares: defaultShares(total), off: false };
}
