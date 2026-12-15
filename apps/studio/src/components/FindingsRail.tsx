import { useMemo, useState } from "react";
import type { FindingView } from "../types";

interface Props {
  findings: FindingView[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export function FindingsRail({ findings, selectedId, onSelect }: Props) {
  const [state, setState] = useState("all");
  const [severity, setSeverity] = useState("all");

  const shown = useMemo(() => {
    const order = { critical: 0, high: 1, medium: 2, low: 3 } as Record<string, number>;
    return [...findings]
      .filter((f) => (state === "all" ? true : f.verdict ? f.verdict.decision === state : f.status === state))
      .filter((f) => (severity === "all" ? true : f.severity === severity))
      .sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9));
  }, [findings, state, severity]);

  return (
    <div className="panel">
      <div className="panel-head">
        <h2>Findings</h2>
        <span className="mono muted">{findings.length}</span>
      </div>
      <div className="filters">
        <select aria-label="Filter by state" value={state} onChange={(e) => setState(e.target.value)}>
          <option value="all">Any state</option>
          <option value="confirmed">Confirmed</option>
          <option value="flaky">Flaky</option>
          <option value="not-reproduced">Not reproduced</option>
          <option value="bug">Stamped bug</option>
          <option value="not-a-bug">Cleared</option>
        </select>
        <select aria-label="Filter by severity" value={severity} onChange={(e) => setSeverity(e.target.value)}>
          <option value="all">Any severity</option>
          <option value="critical">Critical</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
      </div>
      <div className="scroll">
        <div className="rail-list">
          {shown.length === 0 && (
            <p className="muted" style={{ fontSize: 13 }}>
              {findings.length === 0
                ? "No findings yet. They appear here as the gremlin triages what it saw."
                : "Nothing matches those filters."}
            </p>
          )}
          {shown.map((f) => {
            const tagState = f.verdict ? (f.verdict.decision === "bug" ? "confirmed" : f.verdict.decision === "not-a-bug" ? "cleared" : "flaky") : f.status;
            return (
              <button
                key={f.id}
                className="tag"
                data-state={tagState}
                aria-selected={selectedId === f.id}
                onClick={() => onSelect(f.id)}
              >
                <div>
                  <span className="id">{f.id}</span>
                  <span className={`badge ${f.severity === "critical" ? "red" : f.severity === "high" ? "yellow" : ""}`}>{f.severity}</span>
                </div>
                <div className="title">{f.title}</div>
                <div className="meta">
                  {f.status} · {f.steps.length} step{f.steps.length === 1 ? "" : "s"}
                  {f.verdict ? ` · stamped ${f.verdict.decision}` : ""}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
