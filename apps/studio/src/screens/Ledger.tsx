import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import type { ModelCallView } from "../types";

export function Ledger({ runId, onBack }: { runId: string; onBack: () => void }) {
  const [calls, setCalls] = useState<ModelCallView[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .ledger(runId)
      .then(setCalls)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, [runId]);

  const stats = useMemo(() => {
    const byModel = new Map<string, number>();
    let cached = 0;
    const speeds: number[] = [];
    for (const c of calls) {
      const key = c.servedModel ?? (c.cached ? "cache" : "unknown");
      byModel.set(key, (byModel.get(key) ?? 0) + 1);
      if (c.cached) cached += 1;
      if (c.tokensPerSec != null) speeds.push(c.tokensPerSec);
    }
    speeds.sort((a, b) => a - b);
    const median = speeds.length ? speeds[Math.floor(speeds.length / 2)] : null;
    return { byModel: [...byModel.entries()], cached, median, total: calls.length };
  }, [calls]);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="mark" />
          Gremlin
        </div>
        <span className="target">model ledger</span>
        <span className="spacer" />
        <button onClick={onBack}>Back</button>
      </header>
      <div className="ledger">
        <h1>How the gremlin used the model</h1>
        {error && <p style={{ color: "var(--tag-red)" }}>{error}</p>}
        <div className="summary-grid">
          <div className="stat">
            <b>{stats.total}</b>
            <span>model calls</span>
          </div>
          <div className="stat">
            <b>{stats.median == null ? "—" : `${Math.round(stats.median)}`}</b>
            <span>median tokens per second</span>
          </div>
          <div className="stat">
            <b>{stats.total ? `${Math.round((stats.cached / stats.total) * 100)}%` : "—"}</b>
            <span>cache hit rate</span>
          </div>
          {stats.byModel.map(([model, count]) => (
            <div className="stat" key={model}>
              <b>{Math.round((count / Math.max(stats.total, 1)) * 100)}%</b>
              <span>served by {model}</span>
            </div>
          ))}
        </div>
        {calls.length === 0 ? (
          <p className="muted">
            No model calls in this run. The Brain was off, so every judgment used the code-only fallback. Set{" "}
            <span className="mono">GREMLIN_LLM_API_KEY</span> and run again to see the ledger.
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Task</th>
                <th>Served by</th>
                <th>Prompt tokens</th>
                <th>Completion tokens</th>
                <th>Latency</th>
                <th>Tokens/s</th>
                <th>Cached</th>
              </tr>
            </thead>
            <tbody>
              {calls.map((c) => (
                <tr key={c.id}>
                  <td className="mono">{c.task}</td>
                  <td className="mono">{c.servedModel ?? "—"}</td>
                  <td className="num">{c.promptTokens ?? "—"}</td>
                  <td className="num">{c.completionTokens ?? "—"}</td>
                  <td className="num">{c.latencyMs} ms</td>
                  <td className="num">{c.tokensPerSec ?? "—"}</td>
                  <td>{c.cached ? "yes" : "no"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
