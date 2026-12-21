import { useEffect, useState } from "react";
import { Accessibility, Activity, CheckCircle2, ChevronRight, CircleSlash, FileCode2, FileWarning, Gauge, HelpCircle, Image as ImageIcon, ImageOff, LayoutGrid, ListChecks, Repeat, RotateCw, ScrollText, SquareStack, TriangleAlert, Unplug, Waypoints, Wrench, type LucideIcon } from "lucide-react";
import { artifactUrl } from "@/api";
import type { ReviewDraft, FindingView, SignalView, StepView } from "@/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { GremlinMark } from "@/components/GremlinMark";
import { FixWithAgent } from "@/components/FixWithAgent";
import { severityClass, signalFamily, signalName, statusLabel } from "@/lib/findings";
import { cn } from "@/lib/utils";

/** One icon per kind of signal, so a list of them reads at a glance. */
const FAMILY_ICON: Record<string, LucideIcon> = {
  a11y: Accessibility,
  console: ScrollText,
  js: FileWarning,
  layout: LayoutGrid,
  nav: Waypoints,
  net: Unplug,
  perf: Gauge,
  soak: Repeat,
  spec: ListChecks,
};

function signalIcon(detector: string): LucideIcon {
  if (detector === "layout.broken-image") return ImageOff;
  return FAMILY_ICON[signalFamily(detector)] ?? Activity;
}

/** The step's signals as one quiet list: icon, plain name, message, and how serious. */
function SignalList({ signals }: { signals: SignalView[] }) {
  return (
    <ul className="overflow-hidden rounded-[14px] bg-paper">
      {signals.map((s, i) => {
        const Glyph = signalIcon(s.detector);
        const severe = s.category === "error" || s.category === "crash";
        return (
          <li key={s.id} title={s.detector} className={cn("grid grid-cols-[32px_minmax(0,1fr)] gap-3 px-3 py-3", i > 0 && "border-t-[1.5px] border-card")}>
            <span className={cn("flex size-8 items-center justify-center rounded-[10px]", severe ? "bg-destructive/12 text-destructive" : "bg-card text-foreground shadow-soft")}>
              <Glyph className="size-4" strokeWidth={2} />
            </span>
            <span className="min-w-0">
              <span className="flex items-baseline justify-between gap-2">
                <span className="truncate text-[13.5px] font-semibold">{signalName(s.detector)}</span>
                <span className={cn("shrink-0 text-[11.5px] font-semibold", severe ? "text-destructive" : "text-muted-foreground")}>
                  {(s.category || "signal").replace("-", " ")}
                </span>
              </span>
              <span className="mt-0.5 block text-[12.5px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">{s.message}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

interface Props {
  runId: string;
  draft: ReviewDraft;
  onEdit: (update: Partial<ReviewDraft>) => void;
  step: StepView | null;
  finding: FindingView | null;
  signals: SignalView[];
  logs: string[];
  onVerdict: (decision: string) => void;
  onReplay: () => void;
  replayState: string | null;
}


/** A section that stays one line until opened: the finding's detail without the wall of it. */
function Fold({ icon, title, count, quiet = false, children }: { icon?: React.ReactNode; title: string; count?: number; quiet?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={cn("annotation flex w-full items-center gap-1.5 rounded-[8px] py-1 text-left outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring", quiet && "mb-1 normal-case tracking-normal")}
      >
        {icon}
        <span>{title}</span>
        {count != null && <span className="rounded-[6px] bg-muted px-1.5 font-mono text-[10.5px] text-muted-foreground tabular-nums">{count}</span>}
        <ChevronRight className={cn("ml-auto size-3.5 transition-transform", open && "rotate-90")} aria-hidden />
      </button>
      {open && <div className="mt-2">{children}</div>}
    </div>
  );
}

export function statusBadgeClass(f: FindingView): string {
  if (f.verdict?.decision === "not-a-bug") return "border-success/35 bg-success/10 text-success";
  if (f.verdict?.decision === "bug") return "border-destructive/35 bg-destructive/10 text-destructive";
  if (f.verdict) return "border-foreground/20 bg-muted text-muted-foreground";
  if (f.status === "confirmed") return "border-destructive/35 bg-destructive/10 text-destructive";
  if (f.status === "flaky" || f.status === "candidate") return "border-warning/50 bg-warning/15 text-foreground";
  return "border-input text-muted-foreground";
}

const VERDICT_STAMP: Record<string, { label: string; tone: string }> = {
  bug: { label: "bug confirmed", tone: "border-destructive text-destructive" },
  "not-a-bug": { label: "cleared", tone: "border-success text-success" },
  duplicate: { label: "duplicate", tone: "border-muted-foreground text-muted-foreground" },
  "needs-info": { label: "needs info", tone: "border-muted-foreground text-muted-foreground" },
};

/** The inspector: the selected finding's full detail, or the selected step's evidence. */
export function Inspector({ runId, draft, onEdit, step, finding, signals, logs, onVerdict, onReplay, replayState }: Props) {
  const [tab, setTab] = useState("signals");
  const stepSignals = step ? signals.filter((s) => s.stepId === step.stepId) : [];

  if (finding) {
    const evidence = finding.evidence ?? [];
    const decided = finding.verdict?.decision;
    const stamp = finding.verdict ? VERDICT_STAMP[finding.verdict.decision] : null;
    const stampedAt = finding.verdict ? new Date(finding.verdict.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b-[1.5px] border-border px-3 py-2.5 sm:px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="truncate rounded-[8px] bg-muted px-2 py-1 font-mono text-[11px] font-medium text-foreground">
              {finding.id}
            </span>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <Badge variant="outline" className={cn("rounded-md font-mono text-[10px] tracking-wide uppercase", severityClass(finding.severity))}>
              {finding.severity}
            </Badge>
            <Badge variant="outline" className={cn("rounded-md text-[11px]", statusBadgeClass(finding))}>
              {statusLabel(finding)}
            </Badge>
          </div>
        </div>

        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-4 p-3 sm:p-4">
            <div>
              <h3 className="text-[16px] leading-snug font-semibold [overflow-wrap:anywhere]">{finding.title}</h3>
              <p className="annotation mt-1.5">
                confidence {Math.round(finding.confidence * 100)}% · {finding.category}
              </p>
              {finding.repro && (
                <div className="mt-2.5 flex items-center gap-2.5 rounded-[12px] border-[1.5px] border-border bg-paper px-3 py-2 text-xs">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-oat text-foreground">
                    <RotateCw className="size-3" />
                  </span>
                  <span className="tabular-nums">
                    {finding.repro.attempts ? <>Reproduced <b>{finding.repro.reproduced}</b> of <b>{finding.repro.attempts}</b></> : "Awaiting verification"}
                  </span>
                  <span className="ml-auto min-w-0 truncate font-mono text-[10.5px] text-muted-foreground" title={finding.repro.scriptPath}>
                    {finding.repro.scriptPath.split(/[\\/]/).pop()}
                  </span>
                </div>
              )}

              {finding.verdict && stamp && (
                <div
                  key={`${finding.verdict.decision}-${finding.verdict.at}`}
                  className={cn(
                    "stamp-in mt-3 flex w-fit items-center gap-3 rounded-[10px] border-[1.5px] bg-paper px-3 py-1.5",
                    stamp.tone,
                  )}
                >
                  <span className="text-[15px] leading-none font-bold tracking-[0.04em] uppercase">{stamp.label}</span>
                  <span className="text-right font-mono text-[9.5px] leading-tight opacity-80">
                    stamped
                    <br />
                    {stampedAt}
                  </span>
                </div>
              )}
            </div>

            {/* Expected against actual: one block, two labelled rows. */}
            <dl className="overflow-hidden rounded-[14px] bg-paper">
              <div className="grid grid-cols-[32px_minmax(0,1fr)] gap-3 px-3 py-3">
                <dt className="flex size-8 items-center justify-center rounded-[10px] bg-card text-success shadow-soft" title="Expected">
                  <CheckCircle2 className="size-4" strokeWidth={2} />
                </dt>
                <dd className="min-w-0">
                  <span className="text-[12px] font-semibold text-muted-foreground">Expected</span>
                  <p className="mt-0.5 text-[13px] leading-relaxed [overflow-wrap:anywhere]">{finding.expected}</p>
                </dd>
              </div>
              <div className="grid grid-cols-[32px_minmax(0,1fr)] gap-3 border-t-[1.5px] border-card px-3 py-3">
                <dt className="flex size-8 items-center justify-center rounded-[10px] bg-destructive/12 text-destructive" title="What happened">
                  <TriangleAlert className="size-4" strokeWidth={2} />
                </dt>
                <dd className="min-w-0">
                  <span className="text-[12px] font-semibold text-muted-foreground">What happened</span>
                  <p className="mt-0.5 text-[13px] leading-relaxed [overflow-wrap:anywhere]">{finding.actual}</p>
                </dd>
              </div>
            </dl>

            {decided !== "not-a-bug" && decided !== "duplicate" && (
              <div>
                <div className="annotation mb-2 flex items-center gap-1.5">
                  <Wrench className="size-3.5" /> fix it
                </div>
                <FixWithAgent key={`${runId}:${finding.id}`} runId={runId} kind="finding" id={finding.id} canReplay={Boolean(finding.repro)} />
              </div>
            )}

            <Fold icon={<ListChecks className="size-3.5" />} title="steps to reproduce" count={finding.steps.length}>
              <ol className="space-y-1.5 text-[13px]">
                {finding.steps.map((s, i) => (
                  <li key={i} className="flex gap-2.5">
                    <span className="mt-px flex size-5 shrink-0 items-center justify-center rounded-full bg-oat font-mono text-[10.5px] font-bold text-foreground">
                      {i + 1}
                    </span>
                    <span className="min-w-0 leading-snug [overflow-wrap:anywhere]">{s}</span>
                  </li>
                ))}
              </ol>
            </Fold>

            <Separator />

            <div>
              <div className="annotation mb-2">your verdict</div>
              <Fold title="severity and note" quiet>
              <div className="mb-3 space-y-2.5 text-xs">
                <label className="flex items-center justify-between gap-2">
                  Severity
                  <select
                    className="rounded-[10px] border-[1.5px] border-input bg-card px-2 py-1.5"
                    value={draft.severityOverride ?? ""}
                    onChange={(e) => onEdit({ severityOverride: (e.target.value || undefined) as ReviewDraft["severityOverride"] })}
                  >
                    <option value="">Original severity</option>
                    <option value="critical">1 · Critical</option>
                    <option value="high">2 · High</option>
                    <option value="medium">3 · Medium</option>
                    <option value="low">4 · Low</option>
                  </select>
                </label>
                <label className="block">
                  Review note
                  <textarea
                    className="mt-1 block w-full resize-y rounded-[10px] border-[1.5px] border-input bg-card p-2 text-sm"
                    rows={2}
                    placeholder="Optional · saved with your verdict"
                    value={draft.note}
                    onChange={(e) => onEdit({ note: e.target.value })}
                  />
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" className="size-4 accent-[var(--primer)]" checked={draft.ignoreSimilar} onChange={(e) => onEdit({ ignoreSimilar: e.target.checked })} />
                  Ignore similar findings when I clear this
                </label>
              </div>
              </Fold>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Button
                  size="sm"
                  variant="outline"
                  className={cn(
                    "h-10 justify-start gap-1.5 rounded-[12px] border-[1.5px] px-2.5 text-[12.5px] font-medium shadow-none transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] active:translate-y-px xl:px-3 xl:text-[13px]",
                    decided === "bug"
                      ? "border-destructive bg-destructive text-destructive-foreground hover:bg-destructive/90 hover:text-destructive-foreground dark:border-destructive dark:bg-destructive dark:text-destructive-foreground dark:hover:bg-destructive/90 dark:hover:text-destructive-foreground"
                      : "border-input bg-paper hover:border-ring hover:bg-card",
                  )}
                  onClick={() => onVerdict("bug")}
                >
                  <CheckCircle2 /> Confirm bug <kbd className="keycap ml-auto">B</kbd>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className={cn(
                    "h-10 justify-start gap-1.5 rounded-[12px] border-[1.5px] px-2.5 text-[12.5px] font-medium shadow-none transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] active:translate-y-px xl:px-3 xl:text-[13px]",
                    decided === "not-a-bug"
                      ? "border-primary bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground dark:border-primary dark:bg-primary dark:text-primary-foreground dark:hover:bg-primary/90 dark:hover:text-primary-foreground"
                      : "border-input bg-paper hover:border-ring hover:bg-card",
                  )}
                  onClick={() => onVerdict("not-a-bug")}
                >
                  <CircleSlash /> Clear <kbd className="keycap ml-auto">C</kbd>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className={cn(
                    "h-10 justify-start gap-1.5 rounded-[12px] border-[1.5px] px-2.5 text-[12.5px] font-medium shadow-none transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] active:translate-y-px xl:px-3 xl:text-[13px]",
                    decided === "duplicate"
                      ? "border-foreground bg-foreground text-background hover:bg-foreground/90 hover:text-background dark:border-foreground dark:bg-foreground dark:text-background dark:hover:bg-foreground/90 dark:hover:text-background"
                      : "border-input bg-paper hover:border-ring hover:bg-card",
                  )}
                  onClick={() => onVerdict("duplicate")}
                >
                  <SquareStack /> Mark duplicate <kbd className="keycap ml-auto">D</kbd>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className={cn(
                    "h-10 justify-start gap-1.5 rounded-[12px] border-[1.5px] px-2.5 text-[12.5px] font-medium shadow-none transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] active:translate-y-px xl:px-3 xl:text-[13px]",
                    decided === "needs-info"
                      ? "border-foreground bg-foreground text-background hover:bg-foreground/90 hover:text-background dark:border-foreground dark:bg-foreground dark:text-background dark:hover:bg-foreground/90 dark:hover:text-background"
                      : "border-input bg-paper hover:border-ring hover:bg-card",
                  )}
                  onClick={() => onVerdict("needs-info")}
                >
                  <HelpCircle /> Needs info <kbd className="keycap ml-auto">N</kbd>
                </Button>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-10 rounded-[10px] px-4 transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] active:translate-y-px"
                  disabled={!finding.repro || replayState === "Replaying three times…"}
                  onClick={onReplay}
                >
                  <RotateCw /> Replay reproduction <kbd className="keycap ml-1.5">R</kbd>
                </Button>
                {replayState && <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground">{replayState}</span>}
              </div>
            </div>

            <Separator />

            <Fold icon={<FileCode2 className="size-3.5" />} title="evidence" count={evidence.length}>
              <Tabs defaultValue="files" className="mb-3">
                <TabsList>
                  <TabsTrigger value="files">Files</TabsTrigger>
                  <TabsTrigger disabled={!finding.stepIds[0]} value="console">Console</TabsTrigger>
                  <TabsTrigger disabled={!finding.stepIds[0]} value="network">Network</TabsTrigger>
                </TabsList>
                <EvidenceTabs runId={runId} stepId={finding.stepIds[0]} />
                <TabsContent value="files">
                  {evidence.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No evidence files.</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {evidence.map((e, i) => (
                        <li
                          key={i}
                          className="flex items-center gap-2 rounded-[10px] border-[1.5px] border-border bg-paper px-2.5 py-1.5 font-mono text-[10.5px]"
                        >
                          {e.kind === "screenshot" ? (
                            <ImageIcon className="size-3.5 shrink-0 text-muted-foreground" />
                          ) : (
                            <FileCode2 className="size-3.5 shrink-0 text-muted-foreground" />
                          )}
                          <a
                            className="min-w-0 truncate text-blueprint underline underline-offset-2"
                            href={artifactUrl(runId, e.path)}
                            target="_blank"
                            rel="noreferrer"
                          >{e.path}</a>
                        </li>
                      ))}
                    </ul>
                  )}
                </TabsContent>
              </Tabs>
            </Fold>
          </div>
        </ScrollArea>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {!step ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <GremlinMark mood="sleep" className="size-11" />
          <p className="max-w-[26ch] text-[13px] leading-relaxed text-muted-foreground">Pick a step on the recorder, or a finding in the list, to inspect it.</p>
        </div>
      ) : (
        <>
          {/* The action once, then its facts on one line. */}
          <div className="px-3 pt-3 pb-3 sm:px-4 sm:pt-4">
            <h3 className="text-[15px] leading-snug font-semibold [overflow-wrap:anywhere]">{step.actionLabel}</h3>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-muted-foreground tabular-nums">
              <span title="Screen before and after">
                {step.surfaceId} → {step.afterSurfaceId}
              </span>
              <span aria-hidden>·</span>
              <span>took {step.durationMs} ms</span>
              <span aria-hidden>·</span>
              <span>settled in {step.settleMs} ms</span>
              <span className="ml-auto font-mono text-[11px] opacity-70">{step.stepId}</span>
            </p>
          </div>
          <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col gap-0">
            <TabsList className="mx-2 mt-2 h-auto! w-auto flex-wrap rounded-[12px] bg-muted">
              <TabsTrigger value="signals" className="px-1.5 text-xs">Signals ({stepSignals.length})</TabsTrigger>
              <TabsTrigger value="console" className="px-1.5 text-xs">Console</TabsTrigger>
              <TabsTrigger value="network" className="px-1.5 text-xs">Network</TabsTrigger>
              <TabsTrigger value="timing" className="px-1.5 text-xs">Timing</TabsTrigger>
              <TabsTrigger value="log" className="px-1.5 text-xs">Log</TabsTrigger>
            </TabsList>
            <ScrollArea className="min-h-0 flex-1">
              <div className="p-3 sm:p-4">
                <TabsContent value="signals" className="mt-0">
                  {stepSignals.length === 0 ? (
                    <p className="text-[13px] text-muted-foreground">No signals on this step. A quiet step is a good step.</p>
                  ) : (
                    <SignalList signals={stepSignals} />
                  )}
                </TabsContent>
                <EvidenceTabs runId={runId} stepId={step.stepId} />
                <TabsContent value="log" className="mt-0">
                  <pre className="tape max-h-[320px] overflow-auto rounded-[12px] p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-foreground border-[1.5px] border-border">
                    {logs.slice(-60).join("\n") || "No log lines yet."}
                  </pre>
                </TabsContent>
                <TabsContent value="timing" className="mt-0">
                  <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {[
                      { label: "slowest input", value: step.interactionMs == null ? "—" : `${step.interactionMs} ms`, hint: step.interactionMs == null ? "none observed" : "worst event" },
                      { label: "step total", value: `${step.durationMs} ms`, hint: "wall clock" },
                      { label: "settle wait", value: `${step.settleMs} ms`, hint: "quiet network" },
                    ].map((s) => (
                      <div key={s.label} className="rounded-[12px] border-[1.5px] border-border bg-paper p-3">
                        <dt className="annotation">{s.label}</dt>
                        <dd className="mt-1.5 text-[22px] leading-none font-semibold tabular-nums">{s.value}</dd>
                        <dd className="mt-1 font-mono text-[10px] text-muted-foreground">{s.hint}</dd>
                      </div>
                    ))}
                  </dl>
                </TabsContent>
              </div>
            </ScrollArea>
          </Tabs>
        </>
      )}
    </div>
  );
}

function EvidenceTabs({ runId, stepId }: { runId: string; stepId: string }) {
  return (
    <>
      {(["console", "network"] as const).map((kind) => (
        <TabsContent key={kind} value={kind}>
          <StepFile
            key={stepId}
            url={artifactUrl(runId, `steps/${stepId}/${kind === "console" ? "console.txt" : "network.json"}`)}
            kind={kind}
          />
        </TabsContent>
      ))}
    </>
  );
}

function StepFile({ url, kind }: { url: string; kind: "console" | "network" }) {
  const [body, setBody] = useState("Loading…");
  useEffect(() => {
    const controller = new AbortController();
    fetch(url, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) return res.status === 404 ? "No file recorded for this step." : "Unable to read this file.";
        const content = kind === "network" ? JSON.stringify(await res.json(), null, 2) : await res.text();
        return !content.trim() || content === "[]" ? "No entries for this step." : content;
      })
      .then(setBody)
      .catch(() => {
        if (!controller.signal.aborted) setBody("Unable to read this file.");
      });
    return () => controller.abort();
  }, [url, kind]);
  return (
    <pre className="tape max-h-[320px] overflow-auto rounded-xl p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-foreground border-[1.5px] border-border [overflow-wrap:anywhere]">
      {body}
    </pre>
  );
}
