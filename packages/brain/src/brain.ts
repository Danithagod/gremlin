/** The Brain (PRD 7.2, 11): the only place model calls happen. */

import type { z } from "zod";
import type { ModelCall } from "@gremlin/core";

export type PhaseShare = "explore" | "chaos" | "mission" | "triage" | "report" | "spec" | "judge" | "adjudicate" | "design";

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
   * Screenshots for the model to look at, with the text. Not part of the cache key: the
   * text already describes the screen, and pixels differ between runs of the same screen.
   */
  images?: { mime: "image/png" | "image/jpeg"; base64: string }[];
  /** Bump when a prompt changes so the cache does not serve stale shapes */
  promptVersion: number;
  /** Completion cap sized to the task's schema (PRD 11.2). Default 3000 (reasoning models think first). Doubled once on truncation. */
  maxTokens?: number;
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
    spec: 0.22, judge: 0.22, adjudicate: 0.11, explore: 0.1, chaos: 0.03, mission: 0.08, triage: 0.11, design: 0.08, report: 0.05,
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
