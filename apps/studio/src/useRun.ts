import { useEffect, useRef, useState } from "react";
import type { FindingView, SignalView, StepView, SurfaceView } from "./types";

export interface RunState {
  steps: StepView[];
  signals: SignalView[];
  findings: FindingView[];
  surfaces: SurfaceView[];
  phase: string;
  logs: string[];
  modelCalls: number;
  usedSteps: number;
  connected: boolean;
  finished: boolean;
}

const EMPTY: RunState = {
  steps: [],
  signals: [],
  findings: [],
  surfaces: [],
  phase: "launch",
  logs: [],
  modelCalls: 0,
  usedSteps: 0,
  connected: false,
  finished: false,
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

function reduce(s: RunState, evt: Record<string, unknown>): RunState {
  switch (evt.type) {
    case "run.started":
      return { ...s, finished: false };
    case "run.completed":
    case "run.finished":
      return { ...s, finished: true, phase: s.phase === "verify" || s.phase === "triage" ? "report" : s.phase };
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
        usedSteps: s.usedSteps + 1,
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
    case "model.call":
      return { ...s, modelCalls: s.modelCalls + 1 };
    case "log":
      return { ...s, logs: [...s.logs.slice(-400), String(evt.message)] };
    default:
      return s;
  }
}
