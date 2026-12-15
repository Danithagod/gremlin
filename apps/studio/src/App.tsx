import { useEffect, useState } from "react";
import { api } from "./api";
import { Launch } from "./screens/Launch";
import { Run } from "./screens/Run";
import { Ledger } from "./screens/Ledger";
import type { RunSummary } from "./types";

type View = { kind: "launch" } | { kind: "run"; runId: string } | { kind: "ledger"; runId: string };

export default function App() {
  const [view, setView] = useState<View>({ kind: "launch" });
  const [summary, setSummary] = useState<RunSummary | null>(null);

  // Remember the current run in the URL so a reload reopens it.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const runId = params.get("run");
    const ledger = params.get("ledger");
    if (ledger) setView({ kind: "ledger", runId: ledger });
    else if (runId) setView({ kind: "run", runId });
  }, []);

  useEffect(() => {
    if (view.kind === "launch") {
      history.replaceState({}, "", location.pathname);
      setSummary(null);
      return;
    }
    history.replaceState({}, "", `?${view.kind === "ledger" ? "ledger" : "run"}=${view.runId}`);
    api
      .run(view.runId)
      .then(setSummary)
      .catch(() => setSummary(null));
  }, [view]);

  if (view.kind === "ledger") return <Ledger runId={view.runId} onBack={() => setView({ kind: "run", runId: view.runId })} />;

  if (view.kind === "run") {
    return (
      <Run
        runId={view.runId}
        summary={summary}
        onBack={() => setView({ kind: "launch" })}
      />
    );
  }

  return (
    <div className="app" style={{ gridTemplateRows: "auto 1fr" }}>
      <header className="topbar">
        <div className="brand">
          <span className="mark" />
          Gremlin
        </div>
        <span className="target">an exploratory tester for web apps</span>
        <span className="spacer" />
      </header>
      <Launch onStarted={(run) => setView({ kind: "run", runId: run.runId })} onOpenRun={(runId) => setView({ kind: "run", runId })} />
    </div>
  );
}
