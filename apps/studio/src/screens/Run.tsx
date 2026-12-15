import { useEffect, useMemo, useState } from "react";
import { Activity, ArrowLeft, BookOpen, CircleStop, Globe, Layers, ListTree, Loader2, Square, XCircle } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/api";
import { useRun } from "@/useRun";
import { FlightRecorder } from "@/components/FlightRecorder";
import { FindingsRail } from "@/components/FindingsRail";
import { Inspector } from "@/components/Inspector";
import { Stage } from "@/components/Stage";
import { GremlinMark } from "@/components/GremlinMark";
import type { FindingView, RunSummary } from "@/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

interface Props {
  runId: string;
  summary: RunSummary | null;
  missing: boolean;
  onBack: () => void;
  onOpenLedger: () => void;
}

function Stat({ icon, label, value }: { icon: React.ReactNode; label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center gap-1.5 px-2.5 py-1">
      <span className="text-muted-foreground">{icon}</span>
      <span className="font-display text-[19px] leading-none font-semibold tabular-nums">{value}</span>
      <span className="annotation hidden text-[9.5px] sm:inline">{label}</span>
    </div>
  );
}

function StatusBadge({ finished, status, phase }: { finished: boolean; status: string | null; phase: string }) {
  if (!finished) {
    const label = phase === "launch" ? "starting" : phase;
    return (
      <Badge
        aria-live="polite"
        className="gap-1.5 rounded-full border-2 border-foreground bg-primer px-3 py-1 font-mono text-[10.5px] font-bold tracking-[0.12em] text-ink uppercase hover:bg-primer"
      >
        <span className="blink-dot size-1.5 rounded-full bg-ink" />
        {label}
      </Badge>
    );
  }
  if (status === "failed") {
    return (
      <Badge
        variant="outline"
        aria-live="polite"
        className="gap-1.5 rounded-full border-destructive/40 bg-destructive/10 px-3 py-1 font-mono text-[10.5px] font-bold tracking-[0.12em] text-destructive uppercase"
      >
        <XCircle className="size-3" />
        run failed
      </Badge>
    );
  }
  if (status === "stopped") {
    return (
      <Badge
        variant="outline"
        aria-live="polite"
        className="gap-1.5 rounded-full border-foreground/25 bg-muted px-3 py-1 font-mono text-[10.5px] font-bold tracking-[0.12em] text-muted-foreground uppercase"
      >
        <CircleStop className="size-3" />
        run stopped
      </Badge>
    );
  }
  return (
    <Badge
      variant="outline"
      aria-live="polite"
      className="gap-1.5 rounded-full border-success/40 bg-success/10 px-3 py-1 font-mono text-[10.5px] font-bold tracking-[0.12em] text-success uppercase"
    >
      <span className="size-1.5 rounded-full bg-success" />
      run complete
    </Badge>
  );
}

function firstLine(text: string): string {
  const line = text.split(/\r?\n/)[0]?.trim() ?? "";
  return line.length > 180 ? `${line.slice(0, 177)}…` : line;
}

export function Run({ runId, summary, missing, onBack, onOpenLedger }: Props) {
  const state = useRun(runId);
  const [selectedStep, setSelectedStep] = useState(-1);
  const [selectedFinding, setSelectedFinding] = useState<string | null>(null);
  const [showBefore, setShowBefore] = useState(false);
  const [replayState, setReplayState] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  // Verdicts on historical runs come back from the API only; keep them locally so the
  // stamp appears immediately without waiting for a reload.
  const [patches, setPatches] = useState<Record<string, FindingView>>({});
  // The SSE replay carries the events as they happened, before later verdicts. Load the
  // persisted findings too so stamps survive a reload.
  const [persisted, setPersisted] = useState<FindingView[]>([]);
  useEffect(() => {
    let alive = true;
    api
      .findings(runId)
      .then((list) => {
        if (alive) setPersisted(list);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [runId]);

  const findings = useMemo(() => {
    const byId = new Map<string, FindingView>();
    for (const f of persisted) byId.set(f.id, f);
    for (const f of state.findings) {
      const prev = byId.get(f.id);
      byId.set(f.id, prev?.verdict && !f.verdict ? { ...f, verdict: prev.verdict } : f);
    }
    return [...byId.values()].map((f) => patches[f.id] ?? f);
  }, [persisted, state.findings, patches]);

  const finding = useMemo(() => findings.find((f) => f.id === selectedFinding) ?? null, [findings, selectedFinding]);
  const step = state.steps.length ? state.steps[selectedStep < 0 ? state.steps.length - 1 : Math.min(selectedStep, state.steps.length - 1)] : null;

  // A historical run's summary knows whether it finished, stopped or failed even when the
  // event log has no run.finished event.
  const summaryFinished = summary != null && summary.status !== "running";
  const finished = state.finished || summaryFinished;
  const runStatus = state.status ?? (summaryFinished ? summary.status : null) ?? (finished ? "completed" : null);
  const runError = state.error ?? summary?.error ?? null;

  const selectFinding = (id: string) => {
    setSelectedFinding(id);
    setShowBefore(false);
    setReplayState(null);
    const f = findings.find((x) => x.id === id);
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
    setShowBefore(false);
  };

  const moveFinding = (delta: number) => {
    if (!findings.length) return;
    const idx = findings.findIndex((f) => f.id === selectedFinding);
    const nextIdx = idx < 0 ? (delta > 0 ? 0 : findings.length - 1) : (idx + delta + findings.length) % findings.length;
    const next = findings[nextIdx];
    if (next) selectFinding(next.id);
  };

  const verdict = async (decision: string) => {
    if (!finding) return;
    try {
      const updated = await api.verdict(runId, finding.id, { decision });
      setPatches((p) => ({ ...p, [finding.id]: updated }));
      const descriptions: Record<string, string> = {
        bug: "Confirmed as a real bug",
        "not-a-bug": "Cleared",
        duplicate: "Marked as a duplicate",
        "needs-info": "Flagged as needing more info",
      };
      toast.success(`Stamped ${finding.id}`, { description: descriptions[decision] ?? decision });
    } catch (err) {
      toast.error("Could not save the verdict", { description: err instanceof Error ? err.message : String(err) });
    }
  };

  const replay = async () => {
    if (!finding) return;
    setReplayState("Replaying three times…");
    try {
      const result = await api.replay(runId, finding.id);
      setReplayState(`Reproduced ${result.reproduced} of ${result.attempts}`);
      toast.info(`${finding.id}: reproduced ${result.reproduced} of ${result.attempts}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setReplayState(message);
      toast.error("Replay failed", { description: message });
    }
  };

  const stopRun = async () => {
    if (stopping) return;
    setStopping(true);
    try {
      await api.stopRun(runId);
    } catch (err) {
      setStopping(false);
      toast.error("Could not stop the run", { description: err instanceof Error ? err.message : String(err) });
    }
  };

  // Keyboard shortcuts. Ignore keys while typing in a field.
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

  if (missing) {
    return (
      <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col px-4 py-6 sm:px-6">
        <div className="flex flex-1 items-center justify-center">
          <Card className="max-w-md items-center gap-4 rounded-2xl border-2 border-foreground bg-card px-6 py-8 text-center shadow-[5px_5px_0_0_var(--hard-shadow)]">
            <GremlinMark mood="sleep" className="mark-shadow-lg size-16 -rotate-3" />
            <div>
              <h1 className="font-display text-3xl leading-none font-semibold">This run isn't here.</h1>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                It may have been deleted, or the link is wrong. Runs live in <span className="font-mono text-[12px]">.gremlin/runs/</span> on this machine.
              </p>
            </div>
            <Button onClick={onBack} className="rounded-lg">
              <ArrowLeft /> Back to runs
            </Button>
          </Card>
        </div>
      </main>
    );
  }

  const target = summary?.url ?? "";
  const confirmed = findings.filter((f) => f.status === "confirmed" || f.verdict?.decision === "bug").length;
  const failed = runStatus === "failed";
  // Live runs count model.call events; historical runs only have the persisted total.
  const modelCalls = Math.max(state.modelCalls, summary?.modelCalls ?? 0);

  return (
    <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-3 px-4 py-3 sm:px-6">
      {/* run header */}
      <div className="flex flex-wrap items-center gap-2.5">
        <Button
          variant="outline"
          size="sm"
          onClick={onBack}
          className="h-8 rounded-full border-foreground/15 bg-card px-3 text-muted-foreground shadow-none transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] hover:-translate-x-px hover:border-foreground/35 hover:text-foreground active:translate-x-0"
        >
          <ArrowLeft /> Runs
        </Button>

        <div className="flex min-w-0 items-center overflow-hidden rounded-lg border border-foreground/15 bg-card">
          <span aria-hidden className="flex items-center border-r border-foreground/15 bg-muted/50 px-2.5 text-muted-foreground">
            <Globe className="size-3.5" />
          </span>
          <span className="max-w-[300px] truncate px-3 py-1.5 font-mono text-[12.5px] sm:max-w-[420px]">{target || "loading run…"}</span>
        </div>

        <StatusBadge finished={finished} status={runStatus} phase={state.phase} />

        <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
          <div className="flex items-center divide-x divide-dashed divide-foreground/15 rounded-xl border border-foreground/15 bg-card py-0.5">
            <Stat icon={<ListTree className="size-3.5" />} label="steps" value={state.usedSteps} />
            <Stat icon={<Layers className="size-3.5" />} label="screens" value={state.surfaces.length} />
            <Stat icon={<Activity className="size-3.5" />} label="confirmed" value={confirmed} />
            <div className="hidden sm:block">
              <Stat icon={<Square className="size-3.5 fill-current" />} label="calls" value={modelCalls} />
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="h-8 rounded-full border-foreground/20 bg-card px-3.5 shadow-none transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] hover:border-foreground/40 active:translate-y-px"
            onClick={onOpenLedger}
          >
            <BookOpen /> Ledger
          </Button>
          {!finished && (
            <Button
              variant="destructive"
              size="sm"
              disabled={stopping}
              className="h-8 rounded-lg shadow-[2px_2px_0_0_var(--hard-shadow)] transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] hover:-translate-x-px hover:-translate-y-px hover:shadow-[3px_3px_0_0_var(--hard-shadow)] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none"
              onClick={() => void stopRun()}
            >
              {stopping ? <Loader2 className="animate-spin" /> : <CircleStop />} {stopping ? "Stopping…" : "Stop run"}
            </Button>
          )}
        </div>
      </div>

      {failed && (
        <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-destructive/[0.06] px-3.5 py-2.5 text-sm">
          <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
          <div className="min-w-0">
            <div className="font-semibold text-destructive">The run failed before it finished.</div>
            <p className="mt-0.5 text-[13px] leading-relaxed break-words text-foreground">
              {firstLine(runError ?? "No error message was recorded.")}{" "}
              <span className="text-muted-foreground">Check that the app is running at that address, then release the gremlin again.</span>
            </p>
          </div>
        </div>
      )}

      {/* workspace */}
      <div
        className={cn(
          "grid grid-cols-1 gap-3 lg:min-h-[340px] lg:flex-none lg:grid-cols-[300px_minmax(0,1fr)_360px] xl:grid-cols-[320px_minmax(0,1fr)_400px]",
          failed ? "lg:h-[calc(100svh_-_470px)] xl:h-[calc(100svh_-_432px)]" : "lg:h-[calc(100svh_-_412px)] xl:h-[calc(100svh_-_374px)]",
        )}
      >
        <Card className="h-[320px] gap-0 overflow-hidden rounded-2xl border-2 border-foreground/12 bg-card py-0 shadow-none lg:h-auto">
          <FindingsRail findings={findings} selectedId={selectedFinding} onSelect={selectFinding} />
        </Card>

        <Card className="h-[360px] gap-0 overflow-hidden rounded-2xl border-2 border-foreground/15 bg-card py-0 shadow-none lg:h-auto">
          <Stage
            runId={runId}
            step={step}
            finding={finding}
            showBefore={showBefore}
            onToggle={() => setShowBefore((v) => !v)}
            emptyHint={failed ? "The run failed before it could capture a screen." : undefined}
          />
        </Card>

        <Card className="flex h-[420px] gap-0 overflow-hidden rounded-2xl border-2 border-foreground/12 bg-card py-0 shadow-none lg:h-auto">
          <Inspector
            step={step}
            finding={finding}
            signals={state.signals}
            logs={state.logs}
            onVerdict={verdict}
            onReplay={replay}
            replayState={replayState}
          />
        </Card>
      </div>

      {/* flight recorder */}
      <Card className="gap-0 overflow-hidden rounded-2xl border-2 border-foreground/15 bg-card py-0 shadow-[3px_3px_0_0_var(--hard-shadow)]">
        <div className="flex items-center justify-between gap-3 border-b border-dashed border-foreground/15 px-4 py-2">
          <div className="flex items-center gap-2.5">
            <span className="panel-tab">04</span>
            <span className="font-display text-lg leading-none font-semibold">Flight recorder</span>
            <span className="annotation hidden md:inline">the whole run on one tape</span>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
            <span className="hidden items-center gap-1.5 font-mono lg:inline-flex">
              <span className="h-0.5 w-3 rounded bg-[#8fae2f]" /> latency
              <span className="ml-2 inline-block h-2.5 w-0.5 rounded bg-destructive" /> signal
              <span className="ml-2 inline-block size-2 rounded-[2px] bg-warning" /> finding
            </span>
            <span className="hidden font-mono tabular-nums sm:inline">
              {state.usedSteps} step{state.usedSteps === 1 ? "" : "s"} · {state.signals.length} signals
            </span>
            <span className={cn("flex items-center gap-1.5 font-mono", !finished && state.connected && "text-success")}>
              <span className={cn("size-1.5 rounded-full bg-muted-foreground/40", !finished && state.connected && "blink-dot bg-success")} />
              {finished ? (runStatus === "failed" ? "failed" : runStatus === "stopped" ? "stopped" : "complete") : state.connected ? "live" : "connecting…"}
            </span>
          </div>
        </div>
        <div className="tape h-36 w-full">
          <FlightRecorder
            steps={state.steps}
            signals={state.signals}
            findings={findings}
            selected={selectedStep}
            emptyText={failed ? "The run failed before any steps were recorded." : undefined}
            onSelect={(i) => {
              setSelectedStep(i);
              setSelectedFinding(null);
              setShowBefore(false);
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-dashed bg-muted/30 px-4 py-2 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <kbd className="keycap">J</kbd>
            <kbd className="keycap">K</kbd>
            <span className="ml-1">findings</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <kbd className="keycap">B</kbd> bug
            <kbd className="keycap ml-1">C</kbd> clear
            <kbd className="keycap ml-1">D</kbd> duplicate
            <kbd className="keycap ml-1">N</kbd> needs info
          </span>
          <span className="inline-flex items-center gap-1">
            <kbd className="keycap">Space</kbd> before/after
            <kbd className="keycap ml-1">←</kbd>
            <kbd className="keycap">→</kbd> step
            <kbd className="keycap ml-1">R</kbd> replay
          </span>
        </div>
      </Card>
    </main>
  );
}
