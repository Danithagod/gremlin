import { useEffect, useMemo, useState } from "react";
import { Activity, ArrowLeft, BookOpen, CircleStop, Globe, Layers, ListTree, Square } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/api";
import { useRun } from "@/useRun";
import { FlightRecorder } from "@/components/FlightRecorder";
import { FindingsRail } from "@/components/FindingsRail";
import { Inspector } from "@/components/Inspector";
import { Stage } from "@/components/Stage";
import type { FindingView, RunSummary } from "@/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

interface Props {
  runId: string;
  summary: RunSummary | null;
  onBack: () => void;
  onOpenLedger: () => void;
}

function Stat({ icon, label, value }: { icon: React.ReactNode; label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 px-2.5 py-1">
      <span className="text-muted-foreground">{icon}</span>
      <span className="annotation hidden sm:inline">{label}</span>
      <span className="font-display text-[19px] leading-none font-semibold tabular-nums">{value}</span>
    </div>
  );
}

function statusBadge(state: ReturnType<typeof useRun>) {
  if (!state.finished) {
    return (
      <Badge className="gap-1.5 rounded-lg border border-foreground bg-primer px-2.5 py-1 font-mono text-[10.5px] font-medium tracking-wide text-ink uppercase hover:bg-primer">
        <span className="blink-dot size-1.5 rounded-full bg-ink" />
        {state.phase}
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="gap-1.5 rounded-lg border-success/40 bg-success/10 px-2.5 py-1 font-mono text-[10.5px] font-medium tracking-wide text-success uppercase">
      <span className="size-1.5 rounded-full bg-success" />
      run complete
    </Badge>
  );
}

export function Run({ runId, summary, onBack, onOpenLedger }: Props) {
  const state = useRun(runId);
  const [selectedStep, setSelectedStep] = useState(-1);
  const [selectedFinding, setSelectedFinding] = useState<string | null>(null);
  const [showBefore, setShowBefore] = useState(false);
  const [replayState, setReplayState] = useState<string | null>(null);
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
  };

  const moveFinding = (delta: number) => {
    if (!findings.length) return;
    const idx = findings.findIndex((f) => f.id === selectedFinding);
    const next = findings[(idx + delta + findings.length) % findings.length];
    if (next) selectFinding(next.id);
  };

  const verdict = async (decision: string) => {
    if (!finding) return;
    try {
      const updated = await api.verdict(runId, finding.id, { decision });
      setPatches((p) => ({ ...p, [finding.id]: updated }));
      toast.success(`Stamped ${finding.id}`, {
        description: decision === "bug" ? "Confirmed as a real bug" : decision === "not-a-bug" ? "Cleared" : decision,
      });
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

  const target = summary?.url ?? "";
  const confirmed = findings.filter((f) => f.status === "confirmed" || f.verdict?.decision === "bug").length;

  return (
    <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-3 px-4 py-3 sm:px-6">
      {/* run header */}
      <div className="flex flex-wrap items-center gap-2.5">
        <Button variant="ghost" size="sm" onClick={onBack} className="-ml-2 h-8 rounded-lg text-muted-foreground hover:text-foreground">
          <ArrowLeft /> Runs
        </Button>

        <div className="flex min-w-0 items-center gap-2 rounded-lg border border-foreground/15 bg-card px-3 py-1.5">
          <Globe className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="max-w-[300px] truncate font-mono text-[12.5px] sm:max-w-[420px]">{target || "loading run…"}</span>
        </div>

        {statusBadge(state)}

        <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
          <div className="flex items-center divide-x divide-foreground/10 rounded-xl border border-foreground/15 bg-card py-0.5">
            <Stat icon={<ListTree className="size-3.5" />} label="steps" value={state.usedSteps} />
            <Stat icon={<Layers className="size-3.5" />} label="screens" value={state.surfaces.length} />
            <Stat icon={<Activity className="size-3.5" />} label="confirmed" value={confirmed} />
            <div className="hidden sm:block">
              <Stat icon={<Square className="size-3 fill-current" />} label="calls" value={state.modelCalls} />
            </div>
          </div>
          <Button variant="outline" size="sm" className="h-8 rounded-lg border-foreground/20 bg-card shadow-none" onClick={onOpenLedger}>
            <BookOpen /> Ledger
          </Button>
          {!state.finished && (
            <Button
              variant="destructive"
              size="sm"
              className="h-8 rounded-lg shadow-[2px_2px_0_0_var(--hard-shadow)]"
              onClick={() => {
                api.stopRun(runId).catch(() => {});
              }}
            >
              <CircleStop /> Stop run
            </Button>
          )}
        </div>
      </div>

      {/* workspace */}
      <div className="grid grid-cols-1 gap-3 lg:h-[calc(100svh_-_410px)] lg:min-h-[340px] lg:flex-none lg:grid-cols-[300px_minmax(0,1fr)_360px] xl:h-[calc(100svh_-_372px)] xl:grid-cols-[320px_minmax(0,1fr)_400px]">
        <Card className="h-[320px] gap-0 overflow-hidden rounded-2xl border-foreground/12 bg-card py-0 shadow-none lg:h-auto">
          <FindingsRail findings={findings} selectedId={selectedFinding} onSelect={selectFinding} />
        </Card>

        <Card className="h-[360px] gap-0 overflow-hidden rounded-2xl border-foreground/12 bg-card py-0 shadow-none lg:h-auto">
          <Stage runId={runId} step={step} finding={finding} showBefore={showBefore} onToggle={() => setShowBefore((v) => !v)} />
        </Card>

        <Card className="flex h-[420px] gap-0 overflow-hidden rounded-2xl border-foreground/12 bg-card py-0 shadow-none lg:h-auto">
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
      <Card className="gap-0 overflow-hidden rounded-2xl border-foreground/15 bg-card py-0 shadow-[3px_3px_0_0_var(--hard-shadow)]">
        <div className="flex items-center justify-between gap-3 border-b px-4 py-2">
          <div className="flex items-center gap-2">
            <span className="flex size-6 items-center justify-center rounded-md bg-foreground text-background">
              <Square className="size-3 fill-current" />
            </span>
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
            <span className={cn("flex items-center gap-1.5 font-mono", !state.finished && state.connected && "text-success")}>
              <span className={cn("size-1.5 rounded-full bg-muted-foreground/40", !state.finished && state.connected && "blink-dot bg-success")} />
              {state.finished ? "complete" : state.connected ? "live" : "connecting…"}
            </span>
          </div>
        </div>
        <div className="tape h-36 w-full">
          <FlightRecorder
            steps={state.steps}
            signals={state.signals}
            findings={findings}
            selected={selectedStep}
            onSelect={(i) => {
              setSelectedStep(i);
              setSelectedFinding(null);
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-dashed bg-muted/30 px-4 py-1.5 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded border border-foreground/20 bg-background px-1 font-mono text-[10px] text-foreground">J</kbd>
            <kbd className="rounded border border-foreground/20 bg-background px-1 font-mono text-[10px] text-foreground">K</kbd>
            <span className="ml-1">findings</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded border border-foreground/20 bg-background px-1 font-mono text-[10px] text-foreground">B</kbd> bug
            <kbd className="ml-1 rounded border border-foreground/20 bg-background px-1 font-mono text-[10px] text-foreground">C</kbd> clear
            <kbd className="ml-1 rounded border border-foreground/20 bg-background px-1 font-mono text-[10px] text-foreground">D</kbd> duplicate
            <kbd className="ml-1 rounded border border-foreground/20 bg-background px-1 font-mono text-[10px] text-foreground">N</kbd> needs info
          </span>
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded border border-foreground/20 bg-background px-1 font-mono text-[10px] text-foreground">Space</kbd> before/after
            <kbd className="ml-1 rounded border border-foreground/20 bg-background px-1 font-mono text-[10px] text-foreground">←</kbd>
            <kbd className="rounded border border-foreground/20 bg-background px-1 font-mono text-[10px] text-foreground">→</kbd> step
            <kbd className="ml-1 rounded border border-foreground/20 bg-background px-1 font-mono text-[10px] text-foreground">R</kbd> replay
          </span>
        </div>
      </Card>
    </main>
  );
}
