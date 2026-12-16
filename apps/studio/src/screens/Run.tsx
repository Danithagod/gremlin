import { useEffect, useMemo, useState } from "react";
import { Activity, ArrowLeft, BookOpen, CircleStop, Globe, Layers, ListTree, Loader2, Square, XCircle } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/api";
import { useRun } from "@/useRun";
import { Degradation } from "@/components/Degradation";
import { RunMap } from "@/components/RunMap";
import { FlightRecorder } from "@/components/FlightRecorder";
import { FindingsRail } from "@/components/FindingsRail";
import { Inspector } from "@/components/Inspector";
import { Stage } from "@/components/Stage";
import { GremlinMark } from "@/components/GremlinMark";
import type { FindingView, ReviewDraft, RunSummary } from "@/types";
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
  const [replays, setReplays] = useState<Record<string, string>>({});
  const [visible, setVisible] = useState<FindingView[]>([]);
  const [drafts, setDrafts] = useState<Record<string, ReviewDraft>>({});
  const [outboundCalls, setOutboundCalls] = useState<number>();
  const [panel, setPanel] = useState<"review" | "map" | "degradation">("review");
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
    return [...byId.values()].map((f) => {
      const saved = patches[f.id]?.verdict;
      const verdict = saved && (!f.verdict || saved.at >= f.verdict.at) ? saved : f.verdict;
      return { ...f, severity: verdict?.severityOverride ?? f.severity, verdict };
    });
  }, [persisted, state.findings, patches]);

  const finding = useMemo(() => findings.find((f) => f.id === selectedFinding) ?? null, [findings, selectedFinding]);
  const step = state.steps.length ? state.steps[selectedStep < 0 ? state.steps.length - 1 : Math.min(selectedStep, state.steps.length - 1)] : null;

  // A historical run's summary knows whether it finished, stopped or failed even when the
  // event log has no run.finished event.
  const summaryFinished = summary != null && summary.status !== "running";
  const finished = state.finished || summaryFinished;
  const runStatus = state.status ?? (summaryFinished ? summary.status : null) ?? (finished ? "completed" : null);
  const runError = state.error ?? summary?.error ?? null;

  useEffect(() => {
    if (!finished) return;
    let active = true;
    api.ledger(runId).then((calls) => {
      if (active && calls.length) setOutboundCalls(calls.filter((c) => !c.cached).length);
    }).catch(() => {});
    return () => { active = false; };
  }, [runId, finished]);

  const draft = (finding && drafts[finding.id]) ?? {
    note: finding?.verdict?.note ?? "",
    severityOverride: finding?.verdict?.severityOverride,
    ignoreSimilar: finding?.verdict?.ignoreSimilar ?? false,
  };

  const editDraft = (changes: Partial<ReviewDraft>) => {
    if (!finding) return;
    setDrafts((current) => ({ ...current, [finding.id]: { ...draft, ...changes } }));
  };

  const selectFinding = (id: string) => {
    setPanel("review");
    setSelectedFinding(id);
    setShowBefore(false);
    const f = findings.find((x) => x.id === id);
    if (f?.stepIds[0]) {
      const idx = f.stepIds.map((id) => state.steps.findIndex((s) => s.stepId === id)).find((i) => i >= 0);
      if (idx != null) setSelectedStep(idx);
    }
  };

  const inspectStep = (index: number) => {
    setSelectedStep(index);
    setSelectedFinding(null);
    setShowBefore(false);
    setPanel("review");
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
    if (!visible.length) return;
    const idx = visible.findIndex((f) => f.id === selectedFinding);
    const nextIdx = idx < 0 ? (delta > 0 ? 0 : visible.length - 1) : (idx + delta + visible.length) % visible.length;
    selectFinding(visible[nextIdx].id);
  };

  const verdict = async (decision: string) => {
    if (!finding) return;
    try {
      const updated = await api.verdict(runId, finding.id, {
        decision,
        note: draft.note.trim(),
        severityOverride: draft.severityOverride,
        ignoreSimilar: decision === "not-a-bug" && draft.ignoreSimilar,
      });
      setDrafts((d) => {
        const next = { ...d };
        delete next[finding.id];
        return next;
      });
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
    if (!finding?.repro || replays[finding.id] === "Replaying three times…") return;
    const setReplayState = (message: string) => setReplays((all) => ({ ...all, [finding.id]: message }));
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
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || el?.closest("input, textarea, select, [contenteditable], [role=combobox], [role=listbox]")) return;
      if (e.key === " " && el?.closest("button,a") && el.matches(":focus-visible")) return;
      if (panel !== "review") {
        if (e.key === "Escape") setPanel("review");
        return;
      }
      if (finding && /^[1-4]$/.test(e.key)) {
        const levels = ["critical", "high", "medium", "low"] as const;
        const severityOverride = levels[Number(e.key) - 1];
        editDraft({ severityOverride });
        toast.info(`${finding.id} · ${severityOverride}. Stamp a verdict to save.`);
        return;
      }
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
  const confirmed = findings.filter((f) => f.status === "confirmed").length;
  const failed = runStatus === "failed";
  const reviewed = findings.filter((f) => f.verdict?.decision === "bug" || f.verdict?.decision === "not-a-bug");
  const precision = reviewed.length ? reviewed.filter((f) => f.verdict?.decision === "bug").length / reviewed.length : undefined;
  const byDetector = new Map<string, { reviewed: number; bugs: number }>();
  for (const f of reviewed) {
    for (const name of new Set(f.detectors ?? [])) {
      const row = byDetector.get(name) ?? { reviewed: 0, bugs: 0 };
      row.reviewed++;
      if (f.verdict?.decision === "bug") row.bugs++;
      byDetector.set(name, row);
    }
  }
  const modelCalls = outboundCalls ?? Math.max(state.modelCalls, summary?.modelCalls ?? 0);
  const stopReason = state.stopReason ?? summary?.stopReason;
  const summaryText = [state.summaryText ?? summary?.summaryText, stopReason && stopReason !== "completed" ? stopReason.replaceAll("-", " ") : ""].filter(Boolean).join(" · ");
  const budgets = state.budgets;
  const clock = (ms: number) => Math.floor(ms / 60000) + ":" + String(Math.floor(ms / 1000) % 60).padStart(2, "0");
  const elapsed = state.elapsedMs || (summary?.endedAt ? summary.endedAt - summary.startedAt : 0);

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
            <Stat icon={<ListTree className="size-3.5" />} label="steps" value={budgets ? `${state.usedSteps}/${budgets.steps}` : state.usedSteps} />
            <Stat icon={<Layers className="size-3.5" />} label="screens" value={state.surfaces.length} />
            <Stat icon={<Activity className="size-3.5" />} label="confirmed" value={confirmed} />
            <div className="hidden sm:block">
              <Stat icon={<Square className="size-3.5 fill-current" />} label="calls" value={budgets ? `${modelCalls}/${budgets.modelCalls}` : modelCalls} />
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

      <div className="flex flex-wrap items-center gap-2">
        <nav aria-label="Run views" className="flex items-center gap-0.5 rounded-full border bg-card p-0.5">
          {(["review", "map", "degradation"] as const).map((view) => (
            <button
              type="button"
              key={view}
              aria-pressed={panel === view}
              onClick={() => setPanel(view)}
              className="rounded-full px-3 py-1 text-xs font-medium capitalize hover:bg-muted aria-pressed:bg-foreground aria-pressed:text-background"
            >
              {view === "review" && !finished ? "Live run" : view}
            </button>
          ))}
        </nav>
        <span className="ml-1 font-mono text-xs tabular-nums" aria-label="Elapsed time and time budget">
          {clock(elapsed)}{budgets && " / " + clock(budgets.timeMs)}
        </span>
        {!finished && budgets && (
          <progress className="h-1.5 w-20 accent-blueprint" aria-label="Run time" max={budgets.timeMs} value={elapsed} />
        )}
        <div className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={finished ? summaryText : state.logs.at(-1)}>
          {finished ? summaryText : state.logs.at(-1)}
        </div>
        {precision != null && (
          <details className="relative text-xs tabular-nums">
            <summary className="cursor-pointer rounded-full border bg-card px-3 py-1.5">
              Precision {Math.round(precision * 100)}% · {reviewed.length} reviewed
            </summary>
            <div className="absolute right-0 z-20 mt-1 max-h-72 w-72 space-y-2 overflow-y-auto rounded-xl border-2 bg-card p-3 shadow-sm">
              <p className="text-muted-foreground">Bugs as a share of bug and clear verdicts. Each finding counts once per detector.</p>
              {[...byDetector.entries()].map(([name, counts]) => (
                <div key={name} className="flex justify-between gap-2 border-t pt-2 font-mono text-[11px]">
                  <span>{name}</span>
                  <span>{counts.bugs}/{counts.reviewed} · {Math.round(counts.bugs * 100 / counts.reviewed)}%</span>
                </div>
              ))}
            </div>
          </details>
        )}
        {finished && !failed && (
          <Button variant="outline" size="sm" className="rounded-full bg-card" asChild>
            <a href={`/api/report/${runId}`} target="_blank" rel="noreferrer">Export report</a>
          </Button>
        )}
      </div>
      {panel === "map" && (
        <Card className="overflow-hidden rounded-2xl border-2 border-foreground/15 py-0">
          <RunMap runId={runId} finished={finished} surfaces={state.surfaces} steps={state.steps} findings={findings}
            onStep={inspectStep} onFinding={selectFinding} />
        </Card>
      )}
      {panel === "degradation" && (
        <Card className="overflow-hidden rounded-2xl border-2 border-foreground/15 py-0">
          <Degradation samples={state.samples} finished={finished} />
        </Card>
      )}
      {/* Keep the inspector and filters mounted when switching views. */}
      <div
        className={cn(
          panel === "review" ? "grid" : "hidden",
          "grid-cols-1 gap-3 lg:min-h-[340px] lg:flex-none lg:grid-cols-[300px_minmax(0,1fr)_360px] xl:grid-cols-[320px_minmax(0,1fr)_400px]",
          failed ? "lg:h-[calc(100svh_-_504px)] xl:h-[calc(100svh_-_468px)]" : "lg:h-[calc(100svh_-_454px)] xl:h-[calc(100svh_-_416px)]",
        )}
      >
        <Card className="h-[320px] gap-0 overflow-hidden rounded-2xl border-2 border-foreground/12 bg-card py-0 shadow-none lg:h-auto">
          <FindingsRail onVisible={setVisible} findings={findings} selectedId={selectedFinding} onSelect={selectFinding} />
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
            key={finding?.id ?? "step"}
            runId={runId}
            draft={draft}
            onEdit={editDraft}
            step={step}
            finding={finding}
            signals={state.signals}
            logs={state.logs}
            onVerdict={verdict}
            onReplay={replay}
            replayState={finding ? replays[finding.id] ?? null : null}
          />
        </Card>
      </div>

      {/* flight recorder */}
      <Card className="gap-0 overflow-hidden rounded-2xl border-2 border-foreground/15 bg-card py-0 shadow-[3px_3px_0_0_var(--hard-shadow)]">
        <div className="flex items-center justify-between gap-3 border-b border-dashed border-foreground/15 px-4 py-2">
          <div className="flex items-center gap-2.5">
            <span className="panel-tab">04</span>
            <span className="font-display text-lg leading-none font-semibold">Flight recorder</span>
            {state.samples.length ? (
              <button type="button" className="hidden gap-1.5 font-mono text-[11px] text-muted-foreground md:inline-flex"
                onClick={() => setPanel("degradation")} title="View loop details">
                <span className="text-blueprint">Heap {state.samples.at(-1)?.metrics.heapMB} MB</span>
                <span>· DOM {state.samples.at(-1)?.metrics.domNodes}</span>
              </button>
            ) : <span className="annotation hidden md:inline">the whole run on one tape</span>}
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
            onSelect={inspectStep}
            onFinding={selectFinding}
            samples={state.samples}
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
            <kbd className="keycap ml-1">1–4</kbd> severity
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
