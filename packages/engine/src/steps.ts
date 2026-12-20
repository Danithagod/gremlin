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
  /** Same-origin write requests answered during the step */
  writes: { method: string; url: string; status: number }[];
  at: number;
}

/** A click that changed server state (a successful write) without submitting a form or destroying data. */
export function buildsState(s: StepRecord): boolean {
  const payload = s.action.payload as { submit?: boolean } | null;
  return (
    s.action.kind === "click" &&
    s.action.risk !== "destructive" &&
    !payload?.submit &&
    s.writes.some((w) => w.status >= 200 && w.status < 300)
  );
}

/** A click on a form's submit control. */
export function isSubmit(s: { action: { kind: string; payload: unknown } }): boolean {
  return s.action.kind === "click" && Boolean((s.action.payload as { submit?: boolean } | null)?.submit);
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
    writes?: { method: string; url: string; status: number }[];
    /** The action did not happen (a click that timed out): kept as evidence, and as the last
     *  step of its own trail, but later steps' trails leave it out, so their replays do not
     *  stop on it. Seen on Voice-router: one failed click made nine findings unreplayable. */
    failed?: boolean;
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
      writes: input.writes ?? [],
      at: Date.now(),
    };
    this.records.set(record.stepId, record);
    if (input.failed && input.action.kind !== "navigate") {
      this.trailByStep.set(record.stepId, [...this.currentTrail, record.stepId]);
      return record;
    }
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
