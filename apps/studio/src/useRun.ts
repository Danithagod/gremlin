import { useEffect, useRef, useState } from "react";
import type { BudgetView, MetricSample, FindingView, SignalView, StepView, SurfaceView } from "./types";

export interface RunState {
  steps: StepView[];
  signals: SignalView[];
  findings: FindingView[];
  surfaces: SurfaceView[];
  phase: string;
  logs: string[];
  modelCalls: number;
  providerEvents: number;
  usedSteps: number;
  elapsedMs: number;
  budgets?: BudgetView;
  samples: MetricSample[];
  summaryText?: string;
  connected: boolean;
  finished: boolean;
  /** Set by the run.finished event (live runs) or inferred from the run summary. */
  status: "completed" | "stopped" | "failed" | null;
  error: string | null;
  stopReason: string | null;
}

export const EMPTY: RunState = {
  steps: [],
  signals: [],
  findings: [],
  surfaces: [],
  phase: "launch",
  logs: [],
  modelCalls: 0,
  providerEvents: 0,
  usedSteps: 0,
  elapsedMs: 0,
  samples: [],
  connected: false,
  finished: false,
  status: null,
  error: null,
  stopReason: null,
};

/** Subscribe to a run's event stream and fold events into view state. */
export function useRun(runId: string | null): RunState {
  const [state, setState] = useState<RunState>(EMPTY);
  const sourceRef = useRef<EventSource | null>(null);

  useEffect(() => {
    setState(EMPTY);
    if (!runId) return;
    const source = new EventSource(`/api/runs/${runId}/events`);
    sourceRef.current = source;

    source.onopen = () => setState((s) => ({ ...s, connected: true }));

    const handler = (event: MessageEvent) => {
      let evt: Record<string, unknown>;
      try {
        evt = JSON.parse(event.data) as Record<string, unknown>;
      } catch {
        return;
      }
      setState((s) => reduce(s, evt));
    };
    source.addEventListener("run", handler as EventListener);
    source.onerror = () => setState((s) => ({ ...s, connected: false }));

    return () => {
      source.removeEventListener("run", handler as EventListener);
      source.close();
    };
  }, [runId]);

  return state;
}

export function reduce(s: RunState, evt: Record<string, unknown>): RunState {
  switch (evt.type) {
    case "run.started": {
      // Reconnecting replays the event log from its start. Reset accumulated counts.
      const config = evt.config as { budgets?: BudgetView };
      return { ...EMPTY, connected: s.connected, budgets: config?.budgets };
    }
    case "budget.updated": {
      const used = evt.used as BudgetView;
      return {
        ...s,
        budgets: (evt.budgets as BudgetView) ?? s.budgets,
        usedSteps: Math.max(s.steps.length, used.steps),
        elapsedMs: used.timeMs,
        modelCalls: Math.max(s.modelCalls, used.modelCalls),
      };
    }
    case "metric.sampled":
      return {
        ...s,
        samples: [...s.samples, {
          loopId: String(evt.loopId),
          iteration: Number(evt.iteration),
          metrics: evt.metrics as Record<string, number>,
          stepIndex: s.steps.length - 1,
        }],
      };
    case "run.completed": {
      const totals = evt.totals as { durationMs?: number; summaryText?: string };
      return {
        ...s,
        elapsedMs: totals?.durationMs ?? s.elapsedMs,
        summaryText: totals?.summaryText,
        finished: true,
        phase: "report",
      };
    }
    case "run.finished": {
      const summary = (evt.summary ?? {}) as { status?: string; error?: string; stopReason?: string; summaryText?: string };
      const status = summary.status === "stopped" || summary.status === "failed" || summary.status === "completed" ? summary.status : "completed";
      return {
        ...s,
        finished: true,
        status,
        error: summary.error ?? null,
        stopReason: summary.stopReason ?? null,
        summaryText: summary.summaryText ?? s.summaryText,
        phase: s.phase === "verify" || s.phase === "triage" ? "report" : s.phase,
      };
    }
    case "phase.changed":
      return { ...s, phase: String(evt.phase) };
    case "surface.discovered":
      return {
        ...s,
        surfaces: [
          ...s.surfaces,
          {
            surfaceId: String(evt.surfaceId),
            fingerprint: String(evt.fingerprint),
            url: String(evt.url),
            depth: Number(evt.depth),
            summary: String(evt.summary ?? ""),
            at: Number(evt.at),
          },
        ],
      };
    case "step.completed":
      return {
        ...s,
        usedSteps: Math.max(s.usedSteps, s.steps.length + 1),
        steps: [
          ...s.steps,
          {
            stepId: String(evt.stepId),
            surfaceId: String(evt.surfaceId),
            afterSurfaceId: String(evt.afterSurfaceId),
            actionLabel: String(evt.actionLabel),
            durationMs: Number(evt.durationMs),
            settleMs: Number(evt.settleMs),
            interactionMs: evt.interactionMs == null ? null : Number(evt.interactionMs),
            screenshotBefore: evt.screenshotBefore ? String(evt.screenshotBefore) : null,
            screenshotAfter: evt.screenshotAfter ? String(evt.screenshotAfter) : null,
            at: Number(evt.at),
          },
        ],
      };
    case "signal.raised": {
      const sig = evt.signal as Record<string, unknown>;
      return {
        ...s,
        signals: [
          ...s.signals,
          {
            id: String(sig.id),
            detector: String(sig.detector),
            category: String(sig.category),
            weight: Number(sig.weight),
            message: String(sig.message),
            stepId: String(sig.stepId),
            at: Number(sig.at),
          },
        ],
      };
    }
    case "finding.created":
    case "finding.updated": {
      const f = evt.finding as FindingView;
      const others = s.findings.filter((x) => x.id !== f.id);
      return { ...s, findings: [...others, f] };
    }
    case "model.call": {
      if ((evt.call as { cached: boolean })?.cached) return s;
      // The budget heartbeat may reserve an in-flight request before its event arrives.
      const providerEvents = s.providerEvents + 1;
      return { ...s, providerEvents, modelCalls: Math.max(s.modelCalls, providerEvents) };
    }
    case "log":
      return { ...s, logs: [...s.logs.slice(-400), String(evt.message)] };
    default:
      return s;
  }
}
