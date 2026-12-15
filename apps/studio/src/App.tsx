import { useEffect, useState } from "react";
import { Bug, BookOpen, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "./api";
import { Launch } from "./screens/Launch";
import { Run } from "./screens/Run";
import { Ledger } from "./screens/Ledger";
import type { RunSummary } from "./types";

type View = { kind: "launch" } | { kind: "run"; runId: string } | { kind: "ledger"; runId: string };

export default function App() {
  const [view, setView] = useState<View>({ kind: "launch" });
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const [dark, setDark] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  // Remember the current view in the URL so a reload reopens it.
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

  return (
    <div className="flex min-h-svh flex-col bg-muted/40">
      <header className="sticky top-0 z-30 flex h-14 items-center border-b bg-background/80 backdrop-blur">
        <div className="mx-auto flex w-full max-w-[1600px] items-center gap-3 px-4 sm:px-6">
          <button onClick={() => setView({ kind: "launch" })} className="flex items-center gap-2 text-sm font-semibold tracking-tight">
            <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Bug className="size-4" />
            </span>
            Gremlin
          </button>
          <span className="hidden text-sm text-muted-foreground sm:inline">exploratory tester for web apps</span>
          <div className="ml-auto flex items-center gap-2">
            {view.kind !== "launch" && (
              <Button variant="outline" size="sm" onClick={() => setView({ kind: "ledger", runId: view.runId })}>
                <BookOpen /> Model ledger
              </Button>
            )}
            <Button variant="ghost" size="icon" aria-label="Toggle theme" onClick={() => setDark((d) => !d)}>
              {dark ? <Sun /> : <Moon />}
            </Button>
          </div>
        </div>
      </header>

      {view.kind === "launch" && <Launch onStarted={(run) => setView({ kind: "run", runId: run.runId })} onOpenRun={(runId) => setView({ kind: "run", runId })} />}
      {view.kind === "run" && (
        <Run
          key={view.runId}
          runId={view.runId}
          summary={summary}
          onBack={() => setView({ kind: "launch" })}
          onOpenLedger={() => setView({ kind: "ledger", runId: view.runId })}
        />
      )}
      {view.kind === "ledger" && <Ledger runId={view.runId} onBack={() => setView({ kind: "run", runId: view.runId })} />}
    </div>
  );
}
