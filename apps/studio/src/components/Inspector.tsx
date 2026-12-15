import { useState } from "react";
import type { FindingView, SignalView, StepView } from "../types";

interface Props {
  step: StepView | null;
  finding: FindingView | null;
  signals: SignalView[];
  logs: string[];
  onVerdict: (decision: string) => void;
  onReplay: () => void;
  replayState: string | null;
}

type Tab = "signals" | "console" | "timing";

/** The inspector: either the selected step's evidence, or the selected finding. */
export function Inspector({ step, finding, signals, logs, onVerdict, onReplay, replayState }: Props) {
  const [tab, setTab] = useState<Tab>("signals" as Tab);
  const stepSignals = step ? signals.filter((s) => s.stepId === step.stepId) : [];

  if (finding) {
    return (
      <div className="panel inspector scroll">
        <div className="section">
          <div className="muted mono">{finding.id}</div>
          <h3>{finding.title}</h3>
          <div className="row" style={{ marginTop: 6 }}>
            <span className={`badge ${finding.status === "confirmed" ? "red" : finding.status === "not-reproduced" ? "" : "yellow"}`}>
              {finding.status}
            </span>
            <span className="badge">{finding.severity}</span>
            <span className="badge">confidence {Math.round(finding.confidence * 100)}%</span>
          </div>
          {finding.repro && (
            <p className="mono muted" style={{ margin: "8px 0 0" }}>
              Reproduced {finding.repro.reproduced} of {finding.repro.attempts} · {finding.repro.scriptPath}
            </p>
          )}
        </div>

        <div className="section">
          <h3>Expected</h3>
          <p style={{ margin: 0 }}>{finding.expected}</p>
        </div>
        <div className="section">
          <h3>What happened</h3>
          <p style={{ margin: 0 }}>{finding.actual}</p>
        </div>

        <div className="section">
          <h3>Steps to reproduce</h3>
          <ol style={{ margin: 0, paddingLeft: 20 }}>
            {finding.steps.map((s, i) => (
              <li key={i} style={{ marginBottom: 4 }}>
                {s}
              </li>
            ))}
          </ol>
        </div>

        <div className="section">
          <h3>Your verdict</h3>
          <div className="verdicts">
            <button className="bug" onClick={() => onVerdict("bug")} title="B">
              Confirm bug
            </button>
            <button className="clear" onClick={() => onVerdict("not-a-bug")} title="C">
              Clear
            </button>
            <button onClick={() => onVerdict("duplicate")} title="D">
              Mark duplicate
            </button>
            <button onClick={() => onVerdict("needs-info")} title="N">
              Needs info
            </button>
          </div>
          {finding.verdict && (
            <p className={`mono stamp`} style={{ marginTop: 10, color: "var(--tag-green)" }}>
              Stamped: {finding.verdict.decision}
              {finding.verdict.note ? ` — ${finding.verdict.note}` : ""}
            </p>
          )}
          <div className="row" style={{ marginTop: 10 }}>
            <button onClick={onReplay} title="R">
              Replay reproduction
            </button>
            {replayState && <span className="mono muted">{replayState}</span>}
          </div>
        </div>

        <div className="section">
          <h3>Evidence</h3>
          <div className="mono muted" style={{ fontSize: 11.5 }}>
            {(finding.evidence ?? []).length === 0 && "No evidence files."}
            {(finding.evidence ?? []).map((e, i) => (
              <div key={i}>
                {e.kind}: {e.path}
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="panel inspector">
      <div className="panel-head">
        <h2>Inspector</h2>
        {step && <span className="mono muted">{step.stepId}</span>}
      </div>
      {!step ? (
        <div className="section">
          <p className="empty" style={{ textAlign: "left" }}>
            Pick a step on the recorder, or a finding on the left.
          </p>
        </div>
      ) : (
        <>
          <div className="section">
            <h3>{step.actionLabel}</h3>
            <dl className="kv">
              <dt>From</dt>
              <dd className="mono">{step.surfaceId}</dd>
              <dt>To</dt>
              <dd className="mono">{step.afterSurfaceId}</dd>
              <dt>Took</dt>
              <dd className="tnum">{step.durationMs} ms</dd>
              <dt>Settle</dt>
              <dd className="tnum">{step.settleMs} ms</dd>
              <dt>Slowest input</dt>
              <dd className="tnum">{step.interactionMs == null ? "—" : `${step.interactionMs} ms`}</dd>
            </dl>
          </div>
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={tab === "signals"} onClick={() => setTab("signals" as Tab)}>
              Signals ({stepSignals.length})
            </button>
            <button role="tab" aria-selected={tab === "console"} onClick={() => setTab("console" as Tab)}>
              Log
            </button>
            <button role="tab" aria-selected={tab === "timing"} onClick={() => setTab("timing" as Tab)}>
              Timing
            </button>
          </div>
          <div className="section scroll">
            {tab === ("signals" as Tab) &&
              (stepSignals.length ? (
                stepSignals.map((s) => (
                  <div key={s.id} className={`signal ${s.category === "error" || s.category === "crash" ? "error" : ""}`}>
                    <b>{s.detector}</b>
                    <div>{s.message}</div>
                  </div>
                ))
              ) : (
                <p className="muted">No signals on this step.</p>
              ))}
            {tab === ("console" as Tab) && <pre className="log">{logs.slice(-40).join("\n") || "No log lines yet."}</pre>}
            {tab === ("timing" as Tab) && (
              <dl className="kv">
                <dt>Interaction</dt>
                <dd className="tnum">{step.interactionMs == null ? "none observed" : `${step.interactionMs} ms`}</dd>
                <dt>Step total</dt>
                <dd className="tnum">{step.durationMs} ms</dd>
                <dt>Settle wait</dt>
                <dd className="tnum">{step.settleMs} ms</dd>
              </dl>
            )}
          </div>
        </>
      )}
    </div>
  );
}
