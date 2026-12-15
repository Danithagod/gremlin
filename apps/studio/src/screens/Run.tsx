import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { useRun } from "../useRun";
import { FlightRecorder } from "../components/FlightRecorder";
import { FindingsRail } from "../components/FindingsRail";
import { Inspector } from "../components/Inspector";
import { Stage } from "../components/Stage";
import type { RunSummary } from "../types";

interface Props {
  runId: string;
  summary: RunSummary | null;
  onBack: () => void;
}

export function Run({ runId, summary, onBack }: Props) {
  const state = useRun(runId);
  const [selectedStep, setSelectedStep] = useState(-1);
  const [selectedFinding, setSelectedFinding] = useState<string | null>(null);
  const [showBefore, setShowBefore] = useState(false);
  const [replayState, setReplayState] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const finding = useMemo(() => state.findings.find((f) => f.id === selectedFinding) ?? null, [state.findings, selectedFinding]);
  const step = state.steps.length ? state.steps[selectedStep < 0 ? state.steps.length - 1 : Math.min(selectedStep, state.steps.length - 1)] : null;

  const selectFinding = (id: string) => {
    setSelectedFinding(id);
    setShowBefore(false);
    const f = state.findings.find((x) => x.id === id);
    if (f?.stepIds[0]) {
      const idx = state.steps.findIndex((s) => s.stepId === f.stepIds[0]);
      if (idx >= 0) setSelectedStep(idx);
    }
  };

  const stepBy = (delta: number) => {
    if (!state.steps.length) return;
    setSelectedStep((cur) => {
      const base = cur < 0 ? state.steps.length - 1 : cur;
      return Math.max(0, Math.min(state.steps.length - 1, base + delta));
    });
    setSelectedFinding(null);
  };

  const moveFinding = (delta: number) => {
    if (!state.findings.length) return;
    const idx = state.findings.findIndex((f) => f.id === selectedFinding);
    const next = state.findings[(idx + delta + state.findings.length) % state.findings.length];
    if (next) selectFinding(next.id);
  };

  const verdict = async (decision: string) => {
    if (!finding) return;
    try {
      await api.verdict(finding.id, { decision });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const replay = async () => {
    if (!finding) return;
    setReplayState("Replaying three times…");
    try {
      const result = await api.replay(finding.id);
      setReplayState(`Reproduced ${result.reproduced} of ${result.attempts}`);
    } catch (err) {
      setReplayState(err instanceof Error ? err.message : String(err));
    }
  };

  // Keyboard shortcuts (PRD 16.9). Ignore keys while typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT")) return;
      switch (e.key) {
        case "j":
        case "J":
          moveFinding(1);
          break;
        case "k":
        case "K":
          moveFinding(-1);
          break;
        case "ArrowLeft":
          stepBy(-1);
          e.preventDefault();
          break;
        case "ArrowRight":
          stepBy(1);
          e.preventDefault();
          break;
        case " ":
          setShowBefore((v) => !v);
          e.preventDefault();
          break;
        case "b":
        case "B":
          void verdict("bug");
          break;
        case "c":
        case "C":
          void verdict("not-a-bug");
          break;
        case "d":
        case "D":
          void verdict("duplicate");
          break;
        case "n":
        case "N":
          void verdict("needs-info");
          break;
        case "r":
        case "R":
          void replay();
          break;
        default:
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const target = summary?.url ?? "";
  const used = state.usedSteps;

  return (
    <div ref={rootRef} className="app">
      <header className="topbar">
        <div className="brand">
          <span className="mark" />
          Gremlin
        </div>
        <span className="target">{target}</span>
        <span className="spacer" />
        <div className="budget">
          <span>
            Phase <b>{state.phase}</b>
          </span>
          <span>
            Steps <b>{used}</b>
          </span>
          <span>
            Screens <b>{state.surfaces.length}</b>
          </span>
          <span>
            Model calls <b>{state.modelCalls}</b>
          </span>
        </div>
        {!state.finished ? (
          <button
            onClick={() => {
              api.stopRun(runId).catch(() => {});
            }}
          >
            Stop run
          </button>
        ) : (
          <button onClick={onBack}>Back to launch</button>
        )}
      </header>

      {error && (
        <div role="alert" style={{ padding: "6px 24px", color: "var(--tag-red)", background: "var(--panel)" }}>
          {error}
        </div>
      )}

      <div className="workspace">
        <FindingsRail findings={state.findings} selectedId={selectedFinding} onSelect={selectFinding} />
        <Stage runId={runId} step={step} finding={finding} showBefore={showBefore} onToggle={() => setShowBefore((v) => !v)} />
        <Inspector
          step={step}
          finding={finding}
          signals={state.signals}
          logs={state.logs}
          onVerdict={verdict}
          onReplay={replay}
          replayState={replayState}
        />
      </div>

      <div className="recorder">
        <div className="recorder-labels">
          <span>Flight recorder</span>
          <span>{state.finished ? "run complete" : state.connected ? "live" : "connecting…"}</span>
          <span>
            {used} step{used === 1 ? "" : "s"} · {state.signals.length} signals
          </span>
        </div>
        <FlightRecorder
          steps={state.steps}
          signals={state.signals}
          findings={state.findings}
          selected={selectedStep}
          onSelect={(i) => {
            setSelectedStep(i);
            setSelectedFinding(null);
          }}
        />
      </div>
    </div>
  );
}
