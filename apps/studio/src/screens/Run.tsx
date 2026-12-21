import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Loader2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/api";
import { getRunState, shallow, useRunSelect, type RunState } from "@/useRun";
import { Degradation } from "@/components/Degradation";
import { RunMap } from "@/components/RunMap";
import { FlightRecorder } from "@/components/FlightRecorder";
import { FindingsPanel, tabOf, type PanelTab } from "@/components/FindingsPanel";
import { Inspector } from "@/components/Inspector";
import { Stage } from "@/components/Stage";
import { FocusStage } from "@/components/FocusStage";
import { AgentPanel } from "@/components/AgentPanel";
import { GremlinMark } from "@/components/GremlinMark";
import { Icon } from "@/components/icons";
import type { DesignIssueView, FindingView, ReviewDraft, RunSummary, StepView } from "@/types";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface Props {
  runId: string;
  /** False while the ledger is open over this run: it stays mounted but hidden. */
  active: boolean;
  summary: RunSummary | null;
  missing: boolean;
  /** Top-bar slot for this run's navigation, status and actions */
  headerSlot: HTMLElement | null;
  onBack: () => void;
  onOpenLedger: () => void;
}

type Panel = "review" | "map" | "degradation";

const RECORDER_KEY = "gremlin-recorder";

/** What each phase is called in the header. */
const PHASES: Record<string, string> = {
  launch: "Starting",
  agent: "Agent session",
  explore: "Exploring",
  plan: "Planning",
  mission: "Testing the plan",
  exercise: "Exercising",
  chaos: "Chaos",
  soak: "Soak",
  design: "Design check",
  triage: "Triaging findings",
  verify: "Replaying findings",
  report: "Writing the report",
};

const clock = (ms: number) => Math.floor(ms / 60000) + ":" + String(Math.floor(ms / 1000) % 60).padStart(2, "0");

function hostPath(url: string): string {
  try {
    const u = new URL(url);
    return u.host + (u.pathname === "/" ? "" : u.pathname);
  } catch {
    return url;
  }
}

function firstLine(text: string): string {
  const line = text.split(/\r?\n/)[0]?.trim() ?? "";
  return line.length > 180 ? `${line.slice(0, 177)}…` : line;
}

/** The step a view should show: a pinned step, or the newest one while following. */
function pickStep(s: RunState, selected: number): StepView | null {
  if (!s.steps.length) return null;
  return s.steps[selected < 0 ? s.steps.length - 1 : Math.min(selected, s.steps.length - 1)] ?? null;
}

/*
 * Each part of the run screen below subscribes only to the slice of run state it shows.
 * A new step redraws the activity area, the recorder and the clock; the panel redraws when
 * a finding changes; the shell that holds them redraws only on your own clicks.
 */

/** Top bar: views, status and clock, stop or export. Redraws on the clock tick only. */
/** Write the run's static report (token'd POST) and open it in a new tab. */
async function exportReport(runId: string): Promise<void> {
  try {
    const r = await api.report(runId);
    window.open(r.url, "_blank", "noreferrer");
  } catch (err) {
    toast.error(err instanceof Error ? err.message : "The report could not be written.");
  }
}

function RunHeader({
  runId,
  summary,
  finished,
  runStatus,
  panel,
  onPanel,
  onOpenLedger,
  stopping,
  onStop,
}: {
  runId: string;
  summary: RunSummary | null;
  finished: boolean;
  runStatus: string | null;
  panel: Panel;
  onPanel: (p: Panel) => void;
  onOpenLedger: () => void;
  stopping: boolean;
  onStop: () => void;
}) {
  const { phase, elapsedMs, budgetMs, verify } = useRunSelect(runId, (s) => ({ phase: s.phase, elapsedMs: s.elapsedMs, budgetMs: s.budgets?.timeMs, verify: s.verify }), shallow);
  const [exporting, setExporting] = useState(false);
  const target = summary?.url ?? "";
  const elapsed = elapsedMs || (summary?.endedAt ? summary.endedAt - summary.startedAt : 0);
  const failed = runStatus === "failed";
  const tone = !finished ? "bg-primer/35 text-foreground dark:bg-primer/20" : failed ? "bg-destructive/15 text-destructive" : "bg-muted text-muted-foreground";
  const named = PHASES[phase] ?? phase.charAt(0).toUpperCase() + phase.slice(1);
  const label = !finished
    ? phase === "verify" && verify?.total
      ? `${named} · ${Math.min(verify.done + (verify.replaying.length ? 1 : 0), verify.total)} of ${verify.total}`
      : named
    : failed
      ? "Run failed"
      : runStatus === "stopped"
        ? "Run stopped"
        : "Run complete";
  // On phones the status pill shows the short form so the action button stays on the row.
  const shortLabel = !finished ? label : failed ? "Failed" : runStatus === "stopped" ? "Stopped" : "Complete";
  const views = [
    { id: "review" as const, icon: "live" as const, label: finished ? "Run" : "Live" },
    { id: "map" as const, icon: "map" as const, label: "Map" },
    { id: "degradation" as const, icon: "recorder" as const, label: "Loops" },
  ];
  const navButton = "flex h-8 items-center justify-center gap-1.5 rounded-[10px] px-2 text-[13.5px] outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-2.5";
  const actionButton = "flex h-8 w-8 items-center justify-center gap-1.5 rounded-[10px] px-0 lg:h-9 lg:w-auto";
  const actionLabel = "hidden lg:inline";

  return (
    <>
      <span className="hidden max-w-[260px] truncate text-[14px] text-muted-foreground xl:inline" title={target}>
        {target ? hostPath(target) : "loading run…"}
      </span>
      <nav aria-label="Run views" className="segmented shrink-0">
        {views.map((v) => (
          <button
            key={v.id}
            type="button"
            aria-label={v.label}
            title={v.label}
            aria-current={panel === v.id ? "page" : undefined}
            onClick={() => onPanel(v.id)}
            className={cn(navButton, "w-7 min-[360px]:w-8 sm:w-auto")}
          >
            <Icon name={v.icon} className="size-4 shrink-0" />
            <span className={actionLabel}>{v.label}</span>
          </button>
        ))}
        <button type="button" aria-label="Ledger" title="Ledger" onClick={onOpenLedger} className={cn(navButton, "w-7 min-[360px]:w-8 sm:w-auto")}>
          <Icon name="ledger" className="size-4 shrink-0" />
          <span className={actionLabel}>Ledger</span>
        </button>
      </nav>
      <span className="hidden flex-1 sm:block" />
      <span className={cn("inline-flex h-8 min-w-0 items-center gap-1.5 rounded-[10px] px-1.5 text-[11.5px] font-semibold whitespace-nowrap min-[360px]:px-2 min-[360px]:text-[12px] sm:gap-2 sm:px-3 sm:text-[13px]", tone)}>
        <span className={cn("size-[7px] shrink-0 rounded-full", !finished ? "blink-dot bg-success" : failed ? "bg-destructive" : "bg-stone")} />
        <span aria-live="polite" className="truncate">
          <span className="sm:hidden">{shortLabel}</span>
          <span className="hidden sm:inline">{label}</span>
        </span>
        {/* Full ink (it was faded below readable contrast); the budget only while it still applies:
            past it the run is triaging and replaying, and "5:11 of 5:00" reads as an error. */}
        <span className="shrink-0 font-normal tabular-nums">
          · {clock(elapsed)}
          {budgetMs && !finished && elapsed < budgetMs ? <span className="hidden md:inline"> of {clock(budgetMs)}</span> : null}
        </span>
      </span>
      {!finished && (
        <button
          type="button"
          aria-label={stopping ? "Stopping run" : "Stop run"}
          title="Stop run"
          disabled={stopping}
          onClick={onStop}
          className={cn(actionButton, "border-[1.5px] border-ring text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 lg:px-3")}
        >
          {stopping ? <Loader2 className="size-4 animate-spin" /> : <Icon name="stop" className="size-4" />}
          <span className={actionLabel}>{stopping ? "Stopping…" : "Stop run"}</span>
        </button>
      )}
      {finished && !failed && (
        <button
          type="button"
          aria-label="Export report"
          title="Export report"
          disabled={exporting}
          onClick={() => {
            setExporting(true);
            void exportReport(runId).finally(() => setExporting(false));
          }}
          className={cn(actionButton, "bg-primary text-primary-foreground outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 lg:px-3.5")}
        >
          {exporting ? <Loader2 className="size-4 animate-spin" /> : <Icon name="export" className="size-4" />}
          <span className={actionLabel}>Export report</span>
        </button>
      )}
    </>
  );
}

/** The activity area: the screen the gremlin is on and its commentary. Redraws per step. */
function Activity({
  runId,
  selectedStep,
  finding,
  failed,
  finished,
  toolbar,
  focus,
}: {
  runId: string;
  selectedStep: number;
  finding: FindingView | null;
  failed: boolean;
  finished: boolean;
  toolbar: ReactNode;
  /** A design issue open in the Design tab: the stage focuses on it */
  focus: DesignIssueView | null;
}) {
  const step = useRunSelect(runId, (s) => (finding ? s.steps.find((x) => x.stepId === finding.stepIds[0]) ?? null : pickStep(s, selectedStep)));
  const url = useRunSelect(runId, (s) => {
    const at = (id?: string) => s.surfaces.find((x) => x.surfaceId === id)?.url ?? "";
    return step ? at(step.afterSurfaceId) || at(step.surfaceId) : "";
  });
  // A planning run maps the app and tests nothing: say so, with what it has found so far.
  const planning = useRunSelect(runId, (s) => s.modes.includes("plan"));
  const screens = useRunSelect(runId, (s) => new Set(s.surfaces.map((x) => x.url.replace(/[?#].*$/, ""))).size);
  const path = url ? url.replace(/^https?:\/\/[^/]+/, "") || "/" : "";
  const doing = planning
    ? finished
      ? { label: "Mapped", text: `Mapped ${screens} screen${screens === 1 ? "" : "s"} for the plan · see Plan` }
      : { label: "Mapping", text: `Mapping the app for the plan · ${screens} screen${screens === 1 ? "" : "s"} found${path ? ` · trying ${path}` : ""}` }
    : null;
  if (focus && !finding) return <FocusStage runId={runId} issue={focus} toolbar={toolbar} />;
  return (
    <Stage
      runId={runId}
      step={step}
      finding={finding}
      emptyHint={failed ? "The run failed before it could capture a screen." : undefined}
      toolbar={toolbar}
      url={url}
      live={!finished && selectedStep < 0 && !finding}
      doing={doing}
    />
  );
}

/** The flight recorder dock: the run on one tape. Redraws per step. */
function RecorderDock({
  runId,
  findings,
  selectedStep,
  finished,
  runStatus,
  outboundCalls,
  onSelect,
  onFinding,
  onClose,
  onLoops,
}: {
  runId: string;
  findings: FindingView[];
  selectedStep: number;
  finished: boolean;
  runStatus: string | null;
  outboundCalls?: number;
  onSelect: (i: number) => void;
  onFinding: (id: string) => void;
  onClose: () => void;
  onLoops: () => void;
}) {
  const s = useRunSelect(
    runId,
    (r) => ({ steps: r.steps, signals: r.signals, samples: r.samples, usedSteps: r.usedSteps, budgets: r.budgets, modelCalls: r.modelCalls, connected: r.connected }),
    shallow,
  );
  const modelCalls = outboundCalls ?? s.modelCalls;
  const latest = s.samples.at(-1);
  return (
    <section aria-label="Flight recorder" className="board flex shrink-0 flex-col gap-2 px-2.5 pt-2.5 pb-3 sm:px-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 sm:gap-x-4">
        <span className="pl-1 text-[13.5px] font-bold sm:text-[14px]">Flight recorder</span>
        <span className="hidden items-center gap-3 text-[12px] text-muted-foreground min-[1440px]:inline-flex">
          <span className="inline-flex items-center gap-1.5"><span className="h-3 w-1.5 rounded-[2px] bg-stone/75" /> action</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-3 w-1.5 rounded-[2px] bg-stone/30" /> waiting</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-3 w-1.5 rounded-[2px] bg-destructive" /> signal</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-3.5 rounded-[3px] bg-oat" /> finding</span>
        </span>
        {latest && (
          <button type="button" className="hidden gap-1.5 text-[12px] text-muted-foreground tabular-nums hover:text-foreground min-[1360px]:inline-flex" onClick={onLoops} title="View loop details">
            Heap {latest.metrics.heapMB} MB · DOM {latest.metrics.domNodes}
          </button>
        )}
        <span className="flex-1" />
        <span className="order-last basis-full text-[11.5px] text-muted-foreground tabular-nums sm:order-none sm:basis-auto sm:text-[12px]">
          {s.usedSteps}
          {s.budgets ? ` of ${s.budgets.steps}` : ""} steps · {s.signals.length} signals · {modelCalls}
          {s.budgets ? ` of ${s.budgets.modelCalls}` : ""} calls
        </span>
        <span className={cn("flex items-center gap-1.5 text-[12px] font-semibold", !finished && s.connected ? "text-success" : "text-muted-foreground")}>
          <span className={cn("size-1.5 rounded-full bg-stone/50", !finished && s.connected && "blink-dot bg-success")} />
          {finished ? (runStatus === "failed" ? "failed" : runStatus === "stopped" ? "stopped" : "complete") : s.connected ? "live" : "connecting…"}
        </span>
        <button
          type="button"
          aria-label="Hide flight recorder"
          onClick={onClose}
          className="flex size-7 shrink-0 items-center justify-center rounded-[9px] border-[1.5px] border-input outline-none hover:border-ring focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Icon name="close" className="size-3.5" />
        </button>
      </div>
      <div className="tape h-[104px] w-full rounded-[14px] border-[1.5px] border-border sm:h-[120px]">
        <FlightRecorder
          steps={s.steps}
          signals={s.signals}
          findings={findings}
          selected={selectedStep}
          emptyText={runStatus === "failed" ? "The run failed before any steps were recorded." : undefined}
          onSelect={onSelect}
          onFinding={onFinding}
          samples={s.samples}
        />
      </div>
    </section>
  );
}

/** The map view: screens and the actions between them. Redraws when the map grows. */
function MapView({ runId, finished, findings, onStep, onFinding }: { runId: string; finished: boolean; findings: FindingView[]; onStep: (i: number) => void; onFinding: (id: string) => void }) {
  const s = useRunSelect(runId, (r) => ({ surfaces: r.surfaces, steps: r.steps }), shallow);
  return <RunMap runId={runId} finished={finished} surfaces={s.surfaces} steps={s.steps} findings={findings} onStep={onStep} onFinding={onFinding} />;
}

function LoopsView({ runId, finished }: { runId: string; finished: boolean }) {
  const samples = useRunSelect(runId, (r) => r.samples);
  return <Degradation samples={samples} finished={finished} />;
}

/** The finding or step detail in the right panel. Reads signals and logs for its step. */
function Detail(props: Omit<Parameters<typeof Inspector>[0], "signals" | "logs"> & { runId: string }) {
  const s = useRunSelect(props.runId, (r) => ({ signals: r.signals, logs: r.logs }), shallow);
  return <Inspector {...props} signals={s.signals} logs={s.logs} />;
}

/** The right panel. Its report tab subscribes to run totals only while it is open. */
function RunPanel({
  runId,
  summary,
  tab,
  finished,
  failed,
  outboundCalls,
  ...rest
}: Omit<Parameters<typeof FindingsPanel>[0], "report" | "design" | "plan" | "planResult" | "designSystem"> & {
  runId: string;
  summary: RunSummary | null;
  finished: boolean;
  failed: boolean;
  outboundCalls?: number;
}) {
  const totals = useRunSelect(
    runId,
    (s) =>
      tab === "report"
        ? { usedSteps: s.usedSteps, surfaces: s.surfaces, modelCalls: s.modelCalls, elapsedMs: s.elapsedMs, summaryText: s.summaryText, stopReason: s.stopReason }
        : null,
    shallow,
  );
  const report = useMemo(() => {
    if (!totals) return emptyReport;
    const reviewed = rest.findings.filter((f) => f.verdict?.decision === "bug" || f.verdict?.decision === "not-a-bug");
    const byDetector = new Map<string, { reviewed: number; bugs: number }>();
    for (const f of reviewed) {
      for (const name of new Set(f.detectors ?? [])) {
        const row = byDetector.get(name) ?? { reviewed: 0, bugs: 0 };
        row.reviewed++;
        if (f.verdict?.decision === "bug") row.bugs++;
        byDetector.set(name, row);
      }
    }
    const precision = reviewed.length ? reviewed.filter((f) => f.verdict?.decision === "bug").length / reviewed.length : undefined;
    const stopReason = totals.stopReason ?? summary?.stopReason;
    const elapsed = totals.elapsedMs || (summary?.endedAt ? summary.endedAt - summary.startedAt : 0);
    return {
      steps: String(totals.usedSteps),
      screens: totals.surfaces.length,
      modelCalls: String(outboundCalls ?? Math.max(totals.modelCalls, summary?.modelCalls ?? 0)),
      elapsed: `in ${clock(elapsed)}`,
      summaryText: [totals.summaryText ?? summary?.summaryText, stopReason && stopReason !== "completed" ? stopReason.replaceAll("-", " ") : ""].filter(Boolean).join(" · "),
      precision: precision != null ? { share: precision, reviewed: reviewed.length, byDetector: [...byDetector.entries()] } : undefined,
      surfaces: totals.surfaces,
      onExport: finished && !failed ? () => void exportReport(runId) : null,
    };
  }, [totals, rest.findings, summary, outboundCalls, finished, failed, runId]);
  const live = useRunSelect(runId, (s) => s.design);
  // Once the run is over, design.json is the full record (an event log from before 19 Dec
  // does not carry the pages an issue was measured on after it was raised).
  const saved = useQuery({ queryKey: ["design", runId], queryFn: () => api.design(runId), enabled: finished }).data;
  const design = useMemo(() => {
    if (!saved?.length) return live;
    const byId = new Map(saved.map((d) => [d.id, d]));
    return [...live.map((d) => byId.get(d.id) ?? d), ...saved.filter((d) => !live.some((x) => x.id === d.id))];
  }, [live, saved]);
  const plan = useRunSelect(runId, (s) => s.plan);
  const planResult = useRunSelect(runId, (s) => s.planResult);
  const designSystem = useRunSelect(runId, (s) => s.designSystem);
  const planning = useRunSelect(runId, (s) => s.modes.includes("plan"));
  return <FindingsPanel {...rest} runId={runId} tab={tab} report={report} design={design} plan={plan} planResult={planResult} designSystem={designSystem} planning={planning} />;
}

const emptyReport = { steps: "0", screens: 0, modelCalls: "0", elapsed: "", summaryText: "", surfaces: [], onExport: null };

export function Run({ runId, active, summary, missing, headerSlot, onBack, onOpenLedger }: Props) {
  const queryClient = useQueryClient();
  // The shell's own slice: how the run ended and its findings. Never the steps or logs.
  const core = useRunSelect(runId, (s) => ({ finished: s.finished, status: s.status, error: s.error, findings: s.findings }), shallow);
  const [selectedStep, setSelectedStep] = useState(-1);
  const [selectedFinding, setSelectedFinding] = useState<string | null>(null);
  const [focusDesign, setFocusDesign] = useState<DesignIssueView | null>(null);
  // The side panel: findings, or the coding agent's live session.
  const [side, setSide] = useState<"findings" | "agent">("findings");
  useEffect(() => {
    const open = () => setSide("agent");
    window.addEventListener("gremlin:agent", open);
    return () => window.removeEventListener("gremlin:agent", open);
  }, []);
  const agentLines = useRunSelect(runId, (s) => s.logs.filter((l) => l.startsWith("Agent: ")), shallow);
  // A live agent session opens on the agent's panel (its findings come later); once.
  const agentLive = useRunSelect(runId, (s) => s.phase === "agent" && !s.finished);
  const openedOnAgent = useRef(false);
  useEffect(() => {
    if (agentLive && !openedOnAgent.current) {
      openedOnAgent.current = true;
      setSide("agent");
    }
  }, [agentLive]);
  const [replays, setReplays] = useState<Record<string, string>>({});
  const [, setVisible] = useState<FindingView[]>([]);
  const [drafts, setDrafts] = useState<Record<string, ReviewDraft>>({});
  const [panel, setPanel] = useState<Panel>("review");
  const [stopping, setStopping] = useState(false);
  const [tab, setTab] = useState<PanelTab>("bugs");
  // What the right panel shows in place of its list: the selected finding, or a step.
  const [detail, setDetail] = useState<"finding" | "step" | null>(null);
  const [recorderOn, setRecorderOn] = useState(() => {
    try {
      return localStorage.getItem(RECORDER_KEY) !== "off";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(RECORDER_KEY, recorderOn ? "on" : "off");
    } catch {
      // private mode: ignore
    }
  }, [recorderOn]);
  // Verdicts on historical runs come back from the API only; keep them locally so the
  // stamp appears immediately without waiting for a reload.
  const [patches, setPatches] = useState<Record<string, FindingView>>({});
  // The SSE replay carries the events as they happened, before later verdicts. Load the
  // persisted findings too so stamps survive a reload.
  const persistedQuery = useQuery({ queryKey: ["findings", runId], queryFn: () => api.findings(runId) });
  const persisted = persistedQuery.data;

  const findings = useMemo(() => {
    const byId = new Map<string, FindingView>();
    for (const f of persisted ?? []) byId.set(f.id, f);
    for (const f of core.findings) {
      const prev = byId.get(f.id);
      byId.set(f.id, prev?.verdict && !f.verdict ? { ...f, verdict: prev.verdict } : f);
    }
    return [...byId.values()].map((f) => {
      const saved = patches[f.id]?.verdict;
      const verdict = saved && (!f.verdict || saved.at >= f.verdict.at) ? saved : f.verdict;
      return { ...f, severity: verdict?.severityOverride ?? f.severity, verdict };
    });
  }, [persisted, core.findings, patches]);

  const finding = useMemo(() => findings.find((f) => f.id === selectedFinding) ?? null, [findings, selectedFinding]);
  // Only a pinned step is read here; following the newest step is the activity area's job.
  const pinnedStep = useRunSelect(runId, (s) => (detail === "step" ? pickStep(s, selectedStep) : null));

  // A historical run's summary knows whether it finished, stopped or failed even when the
  // event log has no run.finished event.
  const summaryFinished = summary != null && summary.status !== "running";
  const finished = core.finished || summaryFinished;
  const runStatus = core.status ?? (summaryFinished ? summary.status : null) ?? (finished ? "completed" : null);
  const runError = core.error ?? summary?.error ?? null;
  const failed = runStatus === "failed";

  // Shared with the ledger screen, so opening it after the run shows the calls at once.
  const ledger = useQuery({ queryKey: ["ledger", runId], queryFn: () => api.ledger(runId), enabled: finished });
  const outboundCalls = ledger.data?.length ? ledger.data.filter((c) => !c.cached).length : undefined;

  // When the run ends, refresh what other screens cached about it (status, run list).
  useEffect(() => {
    if (!core.finished) return;
    void queryClient.invalidateQueries({ queryKey: ["run", runId] });
    void queryClient.invalidateQueries({ queryKey: ["runs"] });
    void queryClient.invalidateQueries({ queryKey: ["findings", runId] });
  }, [core.finished, runId, queryClient]);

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
    setDetail("finding");
    setSide("findings");
    const f = findings.find((x) => x.id === id);
    if (f) setTab(tabOf(f));
    if (f?.stepIds[0]) {
      const steps = getRunState(runId).steps;
      const idx = f.stepIds.map((sid) => steps.findIndex((s) => s.stepId === sid)).find((i) => i >= 0);
      if (idx != null) setSelectedStep(idx);
    }
  };

  const inspectStep = (index: number) => {
    setSelectedStep(index);
    setSelectedFinding(null);
    setDetail("step");
    setSide("findings");
    setPanel("review");
  };

  const closeDetail = () => {
    setDetail(null);
    setSelectedFinding(null);
  };

  /** Back to the newest step as the run goes on. */
  const follow = () => {
    setSelectedStep(-1);
    setSelectedFinding(null);
    if (detail === "finding") setDetail(null);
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
      queryClient.setQueryData<FindingView[]>(["findings", runId], (list) => list?.map((f) => (f.id === updated.id ? updated : f)));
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
      void queryClient.invalidateQueries({ queryKey: ["fixes", runId] });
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

  // Escape closes the detail, or goes back from the map or loops. No other keys.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (panel !== "review") setPanel("review");
      else if (detail) closeDetail();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (missing) {
    return (
      <main className={cn("flex flex-1 items-center justify-center p-4", !active && "hidden")}>
        <div className="board flex max-w-md flex-col items-center gap-4 px-5 py-7 text-center sm:px-6 sm:py-8">
          <GremlinMark mood="sleep" className="size-14" />
          <div>
            <h1 className="text-[26px] leading-tight font-semibold">This run isn't here.</h1>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              It may have been deleted, or the link is wrong. Runs live in <span className="font-mono text-[12px]">.gremlin/runs/</span> on this machine.
            </p>
          </div>
          <Button onClick={onBack} className="rounded-[10px]">
            <ArrowLeft /> Back to runs
          </Button>
        </div>
      </main>
    );
  }

  const toolButton = "flex h-8 items-center gap-1.5 rounded-[10px] border-[1.5px] border-input bg-card px-2 text-[12.5px] whitespace-nowrap outline-none hover:border-ring focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-muted sm:px-2.5 sm:text-[13px]";
  const toolbar = (
    <div role="group" aria-label="Stage controls" className="flex flex-wrap items-center gap-1.5 sm:gap-2">
      {/* A real toggle: on follows the newest step; a click while on stays on the step in view. */}
      <button
        type="button"
        aria-pressed={selectedStep < 0 && !finding}
        title={selectedStep < 0 && !finding ? "Stay on this step" : "Follow the newest step"}
        onClick={() => (selectedStep < 0 && !finding ? setSelectedStep(Math.max(0, getRunState(runId).steps.length - 1)) : follow())}
        className={toolButton}
      >
        <Icon name="eye" className="size-4" /> {finished ? "Latest step" : "Follow agent"}
      </button>
      <button type="button" aria-pressed={recorderOn} onClick={() => setRecorderOn((v) => !v)} className={toolButton}>
        <Icon name="recorder" className="size-4" /> Recorder {recorderOn ? "on" : "off"}
      </button>
    </div>
  );

  const showDetail = Boolean(finding || (detail === "step" && pinnedStep));
  const inspector = showDetail ? (
    <Detail
      key={finding?.id ?? pinnedStep?.stepId ?? "step"}
      runId={runId}
      draft={draft}
      onEdit={editDraft}
      step={pinnedStep}
      finding={finding}
      onVerdict={verdict}
      onReplay={replay}
      replayState={finding ? replays[finding.id] ?? null : null}
    />
  ) : null;

  return (
    <main className={cn("flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto sm:gap-3 lg:overflow-hidden", !active && "hidden")}>
      {active &&
        headerSlot &&
        createPortal(
          <RunHeader
            runId={runId}
            summary={summary}
            finished={finished}
            runStatus={runStatus}
            panel={panel}
            onPanel={setPanel}
            onOpenLedger={onOpenLedger}
            stopping={stopping}
            onStop={() => void stopRun()}
          />,
          headerSlot,
        )}

      {failed && (
        <div role="alert" className="board flex shrink-0 items-start gap-2.5 px-3 py-2.5 text-sm sm:px-4 sm:py-3">
          <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
          <div className="min-w-0">
            <div className="font-semibold text-destructive">The run failed before it finished.</div>
            <p className="mt-0.5 text-[13px] leading-relaxed break-words">
              {firstLine(runError ?? "No error message was recorded.")}{" "}
              <span className="text-muted-foreground">Check that the app is running at that address, then release the gremlin again.</span>
            </p>
          </div>
        </div>
      )}

      {/*
        Large screens lock the run to one viewport: activity left, findings right, both fill
        the height and scroll inside. Below lg the two stack in the page's own scroll area,
        so the wrapper must not be height-constrained — otherwise the left column collapses
        and the stage paints over the findings panel.
      */}
      <div className="flex flex-col gap-2 sm:gap-3 lg:min-h-0 lg:flex-1 lg:flex-row">
        <div className="flex min-w-0 flex-col gap-2 sm:gap-3 lg:min-h-0 lg:flex-1">
          <section aria-label="Activity" className={cn("board flex h-[380px] shrink-0 flex-col p-2 sm:h-[460px] lg:h-auto lg:min-h-0 lg:shrink lg:flex-1", panel !== "review" && "hidden")}>
            <Activity
              runId={runId}
              selectedStep={selectedStep}
              finding={finding}
              failed={failed}
              finished={finished}
              toolbar={toolbar}
              focus={focusDesign}
            />
          </section>
          {panel === "map" && (
            <section aria-label="Map" className="board min-h-[340px] flex-1 sm:min-h-[440px] lg:min-h-0 lg:overflow-hidden">
              <MapView runId={runId} finished={finished} findings={findings} onStep={inspectStep} onFinding={selectFinding} />
            </section>
          )}
          {panel === "degradation" && (
            <section aria-label="Loops" className="board min-h-[340px] flex-1 sm:min-h-[440px] lg:min-h-0 lg:overflow-hidden">
              <LoopsView runId={runId} finished={finished} />
            </section>
          )}

          {recorderOn && (
            <RecorderDock
              runId={runId}
              findings={findings}
              selectedStep={selectedStep}
              finished={finished}
              runStatus={runStatus}
              outboundCalls={outboundCalls}
              onSelect={inspectStep}
              onFinding={selectFinding}
              onClose={() => setRecorderOn(false)}
              onLoops={() => setPanel("degradation")}
            />
          )}
        </div>

        <aside aria-label="Findings and agent" className="board flex h-[540px] w-full shrink-0 flex-col p-2 sm:h-[620px] lg:h-auto lg:min-h-0 lg:w-[440px] lg:shrink xl:w-[500px] 2xl:w-[560px]">
          <div role="tablist" aria-label="Side panel" className="segmented mb-2 grid shrink-0 grid-cols-2">
            <button type="button" role="tab" aria-selected={side === "findings"} onClick={() => setSide("findings")} className="flex h-8 items-center justify-center gap-1.5 rounded-[10px] text-[13px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Icon name="bug" className="size-4" /> Findings
              {findings.length > 0 && <span className="font-normal text-muted-foreground tabular-nums">{findings.length}</span>}
            </button>
            <button type="button" role="tab" aria-selected={side === "agent"} onClick={() => setSide("agent")} className="flex h-8 items-center justify-center gap-1.5 rounded-[10px] text-[13px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Icon name="eye" className="size-4" /> Agent
            </button>
          </div>
          <div className={cn("flex min-h-0 flex-1 flex-col", side !== "agent" && "hidden")}>
            <AgentPanel fallback={agentLines} />
          </div>
          <div className={cn("flex min-h-0 flex-1 flex-col", side !== "findings" && "hidden")}>
          <RunPanel
            runId={runId}
            summary={summary}
            finished={finished}
            failed={failed}
            outboundCalls={outboundCalls}
            findings={findings}
            selectedId={selectedFinding}
            tab={tab}
            onTab={setTab}
            onVisible={setVisible}
            onSelect={selectFinding}
            detail={inspector}
            detailTitle={finding ? `${finding.id} · ${finding.category}` : pinnedStep ? `Step ${selectedStep + 1}` : ""}
            onCloseDetail={closeDetail}
            onFocusDesign={setFocusDesign}
          />
          </div>
        </aside>
      </div>
    </main>
  );
}
