/** Run events (PRD 8.3). Everything the UI, report and eval see is derived from these. */

import type { Budgets, Category, EvidenceRef, ModeName, ModelCall, ReproInfo, RunConfig, Signal, Severity } from "./types.js";

export type Phase = "launch" | ModeName | "triage" | "verify" | "report";

export interface BaseEvent {
  type: string;
  runId: string;
  seq: number;
  at: number; // epoch ms
}

export interface RunStartedEvent extends BaseEvent {
  type: "run.started";
  config: RunConfig;
}
export interface RunCompletedEvent extends BaseEvent {
  type: "run.completed";
  totals: RunTotals;
}
export interface RunStoppedEvent extends BaseEvent {
  type: "run.stopped";
  reason: string;
}
export interface SkippedEvent extends BaseEvent {
  type: "action.skipped";
  label: string;
  reason: string;
}
export interface PhaseChangedEvent extends BaseEvent {
  type: "phase.changed";
  phase: Phase;
}
/** Replays in the verify phase: how many are done, and which are running now */
export interface VerifyProgressEvent extends BaseEvent {
  type: "verify.progress";
  done: number;
  total: number;
  replaying: string[];
}
export interface SurfaceDiscoveredEvent extends BaseEvent {
  type: "surface.discovered";
  surfaceId: string;
  fingerprint: string;
  url: string;
  depth: number;
  summary: string;
}
export interface StepStartedEvent extends BaseEvent {
  type: "step.started";
  stepId: string;
  surfaceId: string;
  actionId: string;
  actionLabel: string;
  depth: number;
}
export interface StepCompletedEvent extends BaseEvent {
  type: "step.completed";
  stepId: string;
  surfaceId: string;
  afterSurfaceId: string;
  actionLabel: string;
  durationMs: number;
  settleMs: number;
  interactionMs: number | null;
  screenshotBefore: string | null;
  screenshotAfter: string | null;
}
export interface SignalRaisedEvent extends BaseEvent {
  type: "signal.raised";
  signal: Signal;
}
export interface FindingCreatedEvent extends BaseEvent {
  type: "finding.created";
  finding: FindingSnapshot;
}
export interface FindingUpdatedEvent extends BaseEvent {
  type: "finding.updated";
  finding: FindingSnapshot;
}
export interface ModelCallEvent extends BaseEvent {
  type: "model.call";
  call: ModelCall;
}
export interface BudgetUpdatedEvent extends BaseEvent {
  type: "budget.updated";
  budgets: Budgets;
  used: { steps: number; timeMs: number; modelCalls: number };
}
export interface MetricSampledEvent extends BaseEvent {
  type: "metric.sampled";
  loopId: string;
  iteration: number;
  metrics: Record<string, number>;
}
/**
 * Something the coding agent (over MCP) or a person at the CLI did with a run, recorded so the
 * Studio shows every step either one takes, not only the browser steps: looking at the screen,
 * a refused action, a design check, reading or replaying findings, a verdict, a report.
 */
export interface AgentActivityEvent extends BaseEvent {
  type: "agent.activity";
  /** The MCP tool or CLI command, e.g. "gremlin_observe" or "gremlin replay" */
  tool: string;
  /** One line for people, e.g. "Looked at the screen: 14 actions, 2 new signals" */
  text: string;
  ok: boolean;
}
export interface LogEvent extends BaseEvent {
  type: "log";
  level: "info" | "warn" | "error";
  message: string;
}

export interface FindingSnapshot {
  id: string;
  title: string;
  category: Category;
  severity: Severity;
  confidence: number;
  status: string;
  expected: string;
  actual: string;
  steps: string[];
  stepIds: string[];
  signalIds: string[];
  dedupeKey: string;
  detectors: string[];
  evidence: EvidenceRef[];
  repro: ReproInfo | null;
  verdict?: { decision: string; note?: string; at: string };
}

export interface RunTotals {
  steps: number;
  surfaces: number;
  signals: number;
  findings: number;
  modelCalls: number;
  durationMs: number;
}

export type RunEvent =
  | SkippedEvent
  | RunStartedEvent
  | RunCompletedEvent
  | RunStoppedEvent
  | PhaseChangedEvent
  | VerifyProgressEvent
  | SurfaceDiscoveredEvent
  | StepStartedEvent
  | StepCompletedEvent
  | SignalRaisedEvent
  | FindingCreatedEvent
  | FindingUpdatedEvent
  | ModelCallEvent
  | BudgetUpdatedEvent
  | MetricSampledEvent
  | AgentActivityEvent
  | LogEvent;

export function makeEvent<T extends Omit<BaseEvent, "seq" | "at">>(
  runId: string,
  seq: number,
  event: T,
): T & BaseEvent {
  return { ...event, runId, seq, at: Date.now() } as T & BaseEvent;
}
