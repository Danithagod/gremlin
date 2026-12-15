import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { Toaster } from "@/components/ui/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { GremlinMark } from "@/components/GremlinMark";
import { api } from "./api";
import { Launch } from "./screens/Launch";
import { Run } from "./screens/Run";
import { Ledger } from "./screens/Ledger";
import type { RunSummary } from "./types";

type View = { kind: "launch" } | { kind: "run"; runId: string } | { kind: "ledger"; runId: string };

const THEME_KEY = "gremlin-theme";

function viewFromLocation(): View {
  const params = new URLSearchParams(location.search);
  const runId = params.get("run");
  const ledger = params.get("ledger");
  if (ledger) return { kind: "ledger", runId: ledger };
  if (runId) return { kind: "run", runId };
  return { kind: "launch" };
}

function searchForView(view: View): string {
  if (view.kind === "launch") return "";
  return `?${view.kind === "ledger" ? "ledger" : "run"}=${view.runId}`;
}

export default function App() {
  const [view, setView] = useState<View>(() => viewFromLocation());
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const [summaryMissing, setSummaryMissing] = useState(false);
  const [dark, setDark] = useState(() => {
    try {
      return localStorage.getItem(THEME_KEY) === "dark";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0f1420" : "#f6f3e9");
    try {
      localStorage.setItem(THEME_KEY, dark ? "dark" : "light");
    } catch {
      // private mode: ignore
    }
  }, [dark]);

  // Browser back/forward walks through the Studio's views.
  useEffect(() => {
    const onPop = () => setView(viewFromLocation());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Remember the current view in the URL so a reload reopens it.
  useEffect(() => {
    document.title = view.kind === "launch" ? "Gremlin — exploratory tester" : view.kind === "run" ? "Run · Gremlin" : "Model ledger · Gremlin";
    const target = searchForView(view);
    if (location.search !== target) history.pushState({}, "", location.pathname + target);
    if (view.kind === "launch") {
      setSummary(null);
      setSummaryMissing(false);
      return;
    }
    setSummaryMissing(false);
    api
      .run(view.runId)
      .then((s) => {
        setSummary(s);
        setSummaryMissing(false);
      })
      .catch(() => {
        setSummary(null);
        setSummaryMissing(true);
      });
  }, [view]);

  return (
    <div className="flex min-h-svh flex-col">
      <header className="sticky top-0 z-30 border-b bg-background/85 backdrop-blur-md">
        <div aria-hidden className="h-1 w-full bg-primer" />
        <div className="mx-auto flex h-14 w-full max-w-[1600px] items-center gap-3 px-4 sm:px-6">
          <button
            onClick={() => setView({ kind: "launch" })}
            className="gremlin-hover group flex items-center gap-2.5 rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            aria-label="Gremlin — back to launch"
          >
            <GremlinMark className="mark-shadow size-8 -rotate-3 transition-transform duration-200 group-hover:rotate-0" />
            <span className="font-display text-[26px] leading-none font-semibold tracking-tight">Gremlin</span>
          </button>

          <span aria-hidden className="mx-1 hidden h-5 w-px bg-border sm:block" />
          <span className="hidden items-center gap-1.5 text-[13px] text-muted-foreground md:flex">
            exploratory tester for web apps
          </span>
          <span className="annotation hidden rounded-full border border-foreground/15 bg-card px-2 py-1 lg:inline">mischief, verified</span>

          <div className="ml-auto flex items-center gap-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="Toggle light or dark theme"
                  onClick={() => setDark((d) => !d)}
                  className="flex size-9 items-center justify-center rounded-lg border border-foreground/15 bg-card text-foreground transition-all outline-none hover:border-foreground/40 hover:bg-accent focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 active:translate-y-px"
                >
                  {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{dark ? "Day shift" : "Night shift"}</TooltipContent>
            </Tooltip>
          </div>
        </div>
      </header>

      {view.kind === "launch" && <Launch onStarted={(run) => setView({ kind: "run", runId: run.runId })} onOpenRun={(runId) => setView({ kind: "run", runId })} />}
      {view.kind === "run" && (
        <Run
          key={view.runId}
          runId={view.runId}
          summary={summary}
          missing={summaryMissing}
          onBack={() => setView({ kind: "launch" })}
          onOpenLedger={() => setView({ kind: "ledger", runId: view.runId })}
        />
      )}
      {view.kind === "ledger" && (
        <Ledger
          runId={view.runId}
          missing={summaryMissing}
          onBack={() => setView({ kind: "run", runId: view.runId })}
          onHome={() => setView({ kind: "launch" })}
        />
      )}
      <Toaster theme={dark ? "dark" : "light"} position="bottom-right" />
    </div>
  );
}
