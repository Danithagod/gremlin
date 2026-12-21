import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { GremlinMark } from "@/components/GremlinMark";
import { Icon } from "@/components/icons";
import { AgentStatus } from "@/components/AgentPanel";
import { api } from "./api";
import { cn } from "./lib/utils";
import { Launch } from "./screens/Launch";
import { Run } from "./screens/Run";
import { Ledger } from "./screens/Ledger";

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
  // Follow the agent: open each run it starts. Off once someone opens a run from the history,
  // so a run they chose to read is not taken away from them.
  const [follow, setFollow] = useState(() => viewFromLocation().kind === "launch");
  // A run the agent started while the Studio stayed put (after a fix was sent from this run):
  // offered in the top bar, never opened over the run being worked on.
  const [offered, setOffered] = useState<string | null>(null);
  // The run a fix was sent from, while looking at a session the agent opened after it.
  const [returnTo, setReturnTo] = useState<string | null>(null);
  // The run and ledger screens render their navigation and actions into the top bar.
  const [headerSlot, setHeaderSlot] = useState<HTMLDivElement | null>(null);
  const [dark, setDark] = useState(() => {
    try {
      return localStorage.getItem(THEME_KEY) === "dark";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#1b1a22" : "#e9e8e4");
    try {
      localStorage.setItem(THEME_KEY, dark ? "dark" : "light");
    } catch {
      // private mode: ignore
    }
  }, [dark]);

  // Sending a fix ties the Studio to that run (decisions, 21 Dec 2026): the agent works on it in
  // its OpenCode session, and any session it opens to re-check is offered, not opened.
  useEffect(() => {
    const stay = () => setFollow(false);
    window.addEventListener("gremlin:stay", stay);
    return () => window.removeEventListener("gremlin:stay", stay);
  }, []);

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
  }, [view]);

  // The run summary is cached per run: moving between a run and its ledger never refetches
  // it from blank, and the status pill does not blink.
  const runId = view.kind === "launch" ? null : view.runId;
  const summaryQuery = useQuery({
    queryKey: ["run", runId],
    queryFn: () => api.run(runId!),
    enabled: runId != null,
    // While a run is live, check its status now and then so the ledger knows when it ends.
    refetchInterval: (q) => (q.state.data?.status === "running" ? 3000 : false),
  });
  const summary = summaryQuery.data ?? null;
  const summaryMissing = summaryQuery.isError;

  // Every few seconds, so a run started from anywhere (the agent, the CLI) shows up.
  const runsQuery = useQuery({ queryKey: ["runs"], queryFn: api.runs, refetchInterval: 4000 });
  const seenRuns = useRef<Set<string> | null>(null);
  useEffect(() => {
    const runs = runsQuery.data;
    if (!runs) return;
    const live = runs.filter((r) => r.status === "running").sort((a, b) => b.startedAt - a.startedAt);
    if (!seenRuns.current) {
      seenRuns.current = new Set(runs.map((r) => r.runId));
      // Opened while something is running: show it, rather than the start screen.
      if (view.kind === "launch" && live[0]) {
        setFollow(true);
        setView({ kind: "run", runId: live[0].runId });
      }
      return;
    }
    const fresh = live.find((r) => !seenRuns.current!.has(r.runId));
    for (const r of runs) seenRuns.current.add(r.runId);
    if (!fresh) return;
    // A new run opens from the start screen, or from a finished run the Studio was following
    // (the agent's plan run ends, its session starts). Never over a live run or the ledger.
    const current = view.kind === "run" ? runs.find((r) => r.runId === view.runId) : null;
    if (view.kind === "launch" || (view.kind === "run" && follow && current?.status !== "running")) {
      setFollow(true);
      setView({ kind: "run", runId: fresh.runId });
    } else if (view.kind === "run" && !follow) {
      setOffered(fresh.runId);
    }
  }, [runsQuery.data, view, follow]);

  // One locked screen on large displays: the window never scrolls. Long content scrolls
  // inside its own panel. On smaller screens the shell stays fixed too; each view scrolls
  // inside its main area, and the top bar gives the view controls their own row.
  return (
    <div className="flex h-svh flex-col gap-2 overflow-hidden p-2 sm:gap-3 sm:p-3">
      <header className="board z-30 flex min-h-[48px] shrink-0 flex-wrap items-center gap-x-2 gap-y-2 py-1.5 pr-2 pl-2.5 sm:min-h-[52px] sm:gap-x-3 sm:pl-3">
        <button
          onClick={() => {
            setFollow(true);
            setView({ kind: "launch" });
          }}
          className="gremlin-hover flex items-center gap-2 rounded-[10px] px-1 py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring sm:gap-2.5"
          aria-label="Gremlin — back to launch"
        >
          <GremlinMark className="size-[28px] sm:size-[30px]" />
          <span className="text-[17px] leading-none font-bold tracking-[-0.01em] sm:text-[18px]">gremlin</span>
        </button>

        <div
          ref={setHeaderSlot}
          className={cn(
            "min-w-0",
            view.kind === "launch"
              ? "hidden sm:flex sm:flex-1 sm:items-center sm:gap-x-3"
              : "order-3 flex basis-full flex-wrap items-center gap-x-1.5 gap-y-2 min-[360px]:gap-x-2 sm:order-none sm:flex-1 sm:basis-0 sm:gap-x-3",
          )}
        >
          {view.kind === "launch" && <span className="hidden text-[14px] text-muted-foreground md:inline">exploratory tester for web apps</span>}
        </div>

        {returnTo && view.kind === "run" && view.runId !== returnTo && (
          <button
            type="button"
            onClick={() => {
              setView({ kind: "run", runId: returnTo });
              setReturnTo(null);
            }}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] bg-muted px-2.5 text-[12px] font-semibold whitespace-nowrap outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring sm:text-[13px]"
          >
            <Icon name="back" className="size-3.5" />
            Back to your run
          </button>
        )}
        {offered && view.kind === "run" && view.runId !== offered && (
          <button
            type="button"
            title="Your agent opened a new Gremlin session, for example to check its fix"
            onClick={() => {
              setReturnTo(view.runId);
              setView({ kind: "run", runId: offered });
              setOffered(null);
            }}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] bg-primer/35 px-2.5 text-[12px] font-semibold whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-[13px] dark:bg-primer/20"
          >
            New agent session
            <Icon name="arrow" className="size-3.5" />
          </button>
        )}
        {/* The coding agent: working, and for how long. Opens its panel. */}
        <AgentStatus onOpen={() => window.dispatchEvent(new CustomEvent("gremlin:agent"))} />

        <Tooltip>
          <TooltipTrigger asChild>
            <div role="group" aria-label="Theme" className="segmented">
              <button
                type="button"
                aria-label="Light"
                aria-pressed={!dark}
                onClick={() => setDark(false)}
                className="flex size-8 items-center justify-center rounded-[10px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:text-foreground"
              >
                <Icon name="sun" className="size-4" />
              </button>
              <button
                type="button"
                aria-label="Dark"
                aria-pressed={dark}
                onClick={() => setDark(true)}
                className="flex size-8 items-center justify-center rounded-[10px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:text-foreground"
              >
                <Icon name="moon" className="size-4" />
              </button>
            </div>
          </TooltipTrigger>
          <TooltipContent side="bottom">{dark ? "Switch to light" : "Switch to dark"}</TooltipContent>
        </Tooltip>
      </header>

      {view.kind === "launch" && (
        <Launch
          ready={runsQuery.isSuccess || runsQuery.isError}
          onStarted={(run) => {
            setFollow(true);
            setView({ kind: "run", runId: run.runId });
          }}
          onOpenRun={(runId, followed = false) => {
            setFollow(followed);
            setView({ kind: "run", runId });
          }}
        />
      )}
      {view.kind !== "launch" && (
        // The run stays mounted under its ledger, so its selection, tab and scroll position
        // are still there on the way back.
        <Run
          key={view.runId}
          runId={view.runId}
          active={view.kind === "run"}
          summary={summary}
          missing={summaryMissing}
          headerSlot={headerSlot}
          onBack={() => setView({ kind: "launch" })}
          onOpenLedger={() => setView({ kind: "ledger", runId: view.runId })}
        />
      )}
      {view.kind === "ledger" && (
        <Ledger
          runId={view.runId}
          running={summary?.status === "running"}
          missing={summaryMissing}
          headerSlot={headerSlot}
          onBack={() => setView({ kind: "run", runId: view.runId })}
          onHome={() => setView({ kind: "launch" })}
        />
      )}
      <Toaster theme={dark ? "dark" : "light"} position="bottom-right" />
    </div>
  );
}
