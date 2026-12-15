/** Step records: what the engine remembers about every performed step, so findings can
 * show their trail and repro scripts can be regenerated from disk alone (PRD 6.3).
 */

import type { Action, Observation } from "@gremlin/core";

export interface StepRecord {
  stepId: string;
  surfaceId: string;
  afterSurfaceId: string;
  action: Action;
  durationMs: number;
  settleMs: number;
  interactionMs: number | null;
  signalIds: string[];
  at: number;
}

export class StepLog {
  private records = new Map<string, StepRecord>();
  /** Steps since the last reset, in execution order. This is the trail a repro must replay. */
  private currentTrail: string[] = [];
  private trailByStep = new Map<string, string[]>();

  beginTrail(): void {
    this.currentTrail = [];
  }

  endTrail(): string[] {
    const out = [...this.currentTrail];
    this.currentTrail = [];
    return out;
  }

  add(input: {
    stepId: string;
    surfaceId: string;
    afterSurfaceId: string;
    action: Action;
    durationMs: number;
    settleMs: number;
    interactionMs: number | null;
    signals: { id: string }[];
  }): StepRecord {
    const record: StepRecord = {
      stepId: input.stepId,
      surfaceId: input.surfaceId,
      afterSurfaceId: input.afterSurfaceId,
      action: input.action,
      durationMs: input.durationMs,
      settleMs: input.settleMs,
      interactionMs: input.interactionMs,
      signalIds: input.signals.map((s) => s.id),
      at: Date.now(),
    };
    this.records.set(record.stepId, record);
    this.currentTrail.push(record.stepId);
    this.trailByStep.set(record.stepId, [...this.currentTrail]);
    return record;
  }

  /** The executed steps that led to this step, including it (PRD 12.4). */
  trailTo(stepId: string): StepRecord[] {
    const ids = this.trailByStep.get(stepId) ?? [];
    return ids.map((id) => this.records.get(id)!).filter(Boolean);
  }

  get(stepId: string): StepRecord | undefined {
    return this.records.get(stepId);
  }

  all(): StepRecord[] {
    return [...this.records.values()];
  }
}
