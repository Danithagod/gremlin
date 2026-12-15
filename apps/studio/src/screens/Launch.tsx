import { useEffect, useState } from "react";
import { api } from "../api";
import type { RunSummary } from "../types";

const MODES = ["explore", "chaos", "soak", "mission"] as const;

export function Launch({ onStarted, onOpenRun }: { onStarted: (run: RunSummary) => void; onOpenRun: (runId: string) => void }) {
  const [url, setUrl] = useState("http://127.0.0.1:4319/");
  const [modes, setModes] = useState<string[]>(["explore"]);
  const [steps, setSteps] = useState(250);
  const [minutes, setMinutes] = useState(5);
  const [modelCalls, setModelCalls] = useState(150);
  const [auth, setAuth] = useState("");
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.runs().then(setRuns).catch(() => {});
  }, []);

  const toggleMode = (m: string) => setModes((cur) => (cur.includes(m) ? cur.filter((x) => x !== m) : [...cur, m]));

  const release = async () => {
    setBusy(true);
    setError(null);
    try {
      const run = await api.startRun({ url, modes, steps, time: minutes, modelCalls, auth });
      onStarted(run);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="launch">
      <div>
        <h1>Release a gremlin into your app.</h1>
        <p className="lede">Come back to a verified list of what it broke. Gremlin explores the screens, presses the controls, fills the forms, and checks every finding in a clean browser before it reaches you.</p>
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            void release();
          }}
        >
          <div className="field">
            <label htmlFor="url">App URL (one you own or are allowed to test)</label>
            <input id="url" type="url" value={url} onChange={(e) => setUrl(e.target.value)} required placeholder="http://localhost:3000" />
          </div>

          <div className="field">
            <label>Modes</label>
            <div className="toggles">
              {MODES.map((m) => (
                <button key={m} type="button" className="toggle" aria-pressed={modes.includes(m)} onClick={() => toggleMode(m)}>
                  {m}
                </button>
              ))}
            </div>
            <span className="hint">Explore maps screens and acts on controls. Chaos and soak arrive with the depth milestone.</span>
          </div>

          <div className="row">
            <div className="field" style={{ flex: 1 }}>
              <label htmlFor="steps">Step budget</label>
              <input id="steps" type="number" min={1} max={2000} value={steps} onChange={(e) => setSteps(Number(e.target.value))} />
            </div>
            <div className="field" style={{ flex: 1 }}>
              <label htmlFor="minutes">Time budget (minutes)</label>
              <input id="minutes" type="number" min={1} max={60} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} />
            </div>
            <div className="field" style={{ flex: 1 }}>
              <label htmlFor="calls">Model calls</label>
              <input id="calls" type="number" min={0} max={1000} value={modelCalls} onChange={(e) => setModelCalls(Number(e.target.value))} />
            </div>
          </div>

          <div className="field">
            <label htmlFor="auth">Saved session file (optional)</label>
            <input id="auth" type="text" value={auth} onChange={(e) => setAuth(e.target.value)} placeholder="storage-state.json" />
          </div>

          {error && (
            <p role="alert" style={{ margin: 0, color: "var(--tag-red)" }}>
              {error}
            </p>
          )}

          <button type="submit" className="primary run-button" disabled={busy}>
            {busy ? "Releasing…" : "Release gremlin"}
          </button>
          <span className="hint">Destructive-looking controls (delete, pay, place order) are skipped unless you allow them on the command line.</span>
        </form>
      </div>

      <aside className="recent">
        <h2>Recent runs</h2>
        {runs.length === 0 ? (
          <p className="muted" style={{ padding: 16, margin: 0 }}>
            Enter the URL of an app you own to start a run.
          </p>
        ) : (
          <ul>
            {runs.map((r) => (
              <li key={r.runId}>
                <button onClick={() => onOpenRun(r.runId)}>
                  <div className="url">{r.url || "(no url recorded)"}</div>
                  <div className="when">
                    {r.status} · {r.steps} steps · {r.findings} findings · {r.runId.slice(0, 16)}…
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>
    </div>
  );
}
