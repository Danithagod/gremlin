import { useEffect, useMemo, useState } from "react";
import { Activity, ArrowLeft, BookOpen, CircleStop, Globe, Layers, ListTree, Square, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/api";
import { useRun } from "@/useRun";
import { FlightRecorder } from "@/components/FlightRecorder";
import { FindingsRail } from "@/components/FindingsRail";
import { Inspector } from "@/components/Inspector";
import { Stage } from "@/components/Stage";
import type { RunSummary } from "@/types";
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
    <div className="flex items-center gap-2 rounded-lg border bg-background px-2.5 py-1.5">
      <span className="text-muted-foreground">{icon}</span>
      <span className="hidden text-xs text-muted-foreground sm:inline">{label}</span>
      <span className="text-sm font-semibold tabular-nums">{value}</span>
    </div>
  );
}

export function Run({ runId, summary, onBack, onOpenLedger }: Props) {
  const state = useRun(runId);
  const [selectedStep, setSelectedStep] = useState(-1);
  const [selectedFinding, setSelectedFinding] = useState<string | null>(null);
  const [showBefore, setShowBefore] = useState(false);
  const [replayState, setReplayState] = useState<string | null>(null);

  const finding = useMemo(() => state.findings.find((f) => f.id === selectedFinding) ?? null, [state.findings, selectedFinding]);
  const step = state.steps.length ? state.steps[selectedStep < 0 ? state.steps.length - 1 : Math.min(selectedStep, state.steps.length - 1)] : null;

  const selectFinding = (id: string) => {
    setSelectedFinding(id);
    setShowBefore(false);
    setReplayState(null);
    const f = state.findings.find((x) => x.id === id);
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
    if (!state.findings.length) return;
    const idx = state.findings.findIndex((f) => f.id === selectedFinding);
    const next = state.findings[(idx + delta + state.findings.length) % state.findings.length];
    if (next) selectFinding(next.id);
  };

  const verdict = async (decision: string) => {
    if (!finding) return;
    try {
      await api.verdict(finding.id, { decision });
      toast.success(`Stamped ${finding.id}`, { description: decision === "bug" ? "Confirmed as a real bug" : decision === "not-a-bug" ? "Cleared" : decision });
    } catch (err) {
      toast.error("Could not save the verdict", { description: err instanceof Error ? err.message : String(err) });
    }
  };

  const replay = async () => {
    if (!finding) return;
    setReplayState("Replaying three times…");
    try {
      const result = await api.replay(finding.id);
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
  const confirmed = state.findings.filter((f) => f.status === "confirmed").length;

  return (
    <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-4 px-4 py-4 sm:px-6">
      {/* run header */}
      <div className="flex flex-wrap flex-wrap items-center gap-3">
        <Button variant="ghost" size="sm" onClick={onBack} className="-ml-2">
          <ArrowLeft /> Runs
        </Button>
        <div className="flex min-w-0 items-center gap-2">
          <Globe className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate font-mono text-sm">{target || "loading run…"}</span>
        </div>
        <Badge variant={state.finished ? "secondary" : "default"} className="gap-1.5">
          {!state.finished && <span className="size-1.5 animate-pulse rounded-full bg-current" />}
          {state.finished ? "Completed" : state.phase}
        </Badge>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Stat icon={<ListTree className="size-3.5" />} label="Steps" value={state.usedSteps} />
          <Stat icon={<Layers className="size-3.5" />} label="Screens" value={state.surfaces.length} />
          <Stat icon={<Sparkles className="size-3.5" />} label="Confirmed" value={confirmed} />
          <Stat icon={<Activity className="size-3.5" />} label="Model calls" value={state.modelCalls} />
          {!state.finished ? (
            <Button
              variant="destructive"
              size="sm"
              className="ml-1"
              onClick={() => {
                api.stopRun(runId).catch(() => {});
              }}
            >
              <CircleStop /> Stop run
            </Button>
          ) : (
            <Button variant="outline" size="sm" className="ml-1" onClick={onOpenLedger}>
              <BookOpen /> Ledger
            </Button>
          )}
        </div>
      </div>

      {/* workspace */}
      <div className="grid min-h-[520px] flex-1 grid-cols-1 gap-4 lg:h-[calc(100svh_-_350px)] lg:min-h-[400px] lg:flex-none lg:grid-cols-[300px_minmax(0,1fr)_360px] xl:grid-cols-[320px_minmax(0,1fr)_400px]">
        <Card className="flex max-h-[70svh] min-h-0 flex-col overflow-hidden py-0 lg:max-h-none">
          <FindingsRail findings={state.findings} selectedId={selectedFinding} onSelect={selectFinding} />
        </Card>

        <Card className="flex max-h-[70svh] min-h-0 flex-col overflow-hidden py-0 lg:max-h-none">
          <Stage runId={runId} step={step} finding={finding} showBefore={showBefore} onToggle={() => setShowBefore((v) => !v)} />
        </Card>

        <Card className="hidden max-h-[70svh] min-h-0 flex-col overflow-hidden py-0 lg:flex lg:max-h-none">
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
      <Card className="overflow-hidden py-0 shadow-sm">
        <div className="flex items-center justify-between gap-2 border-b px-4 py-2">
          <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <Square className="size-3 fill-current" />
            Flight recorder
          </div>
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="tabular-nums">
              {state.usedSteps} step{state.usedSteps === 1 ? "" : "s"} · {state.signals.length} signals
            </span>
            <span className={cn("flex items-center gap-1.5", !state.finished && state.connected && "text-emerald-600")}>
              <span className={cn("size-1.5 rounded-full bg-muted-foreground/40", !state.finished && state.connected && "animate-pulse bg-emerald-500")} />
              {state.finished ? "complete" : state.connected ? "live" : "connecting…"}
            </span>
          </div>
        </div>
        <div className="h-36 w-full">
          <FlightRecorder
            steps={state.steps}
            signals={state.signals}
            findings={state.findings}
            selected={selectedStep}
            onSelect={(i) => {
              setSelectedStep(i);
              setSelectedFinding(null);
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t bg-muted/30 px-4 py-1.5 text-[11px] text-muted-foreground">
          <span>
            <kbd className="rounded border bg-background px-1 font-mono">J</kbd>/<kbd className="rounded border bg-background px-1 font-mono">K</kbd> findings
          </span>
          <span>
            <kbd className="rounded border bg-background px-1 font-mono">B</kbd> bug · <kbd className="rounded border bg-background px-1 font-mono">C</kbd> clear ·{" "}
            <kbd className="rounded border bg-background px-1 font-mono">D</kbd> duplicate · <kbd className="rounded border bg-background px-1 font-mono">N</kbd> needs info
          </span>
          <span>
            <kbd className="rounded border bg-background px-1 font-mono">Space</kbd> before/after · <kbd className="rounded border bg-background px-1 font-mono">←</kbd>/
            <kbd className="rounded border bg-background px-1 font-mono">→</kbd> step · <kbd className="rounded border bg-background px-1 font-mono">R</kbd> replay
          </span>
        </div>
      </Card>
    </main>
  );
}
