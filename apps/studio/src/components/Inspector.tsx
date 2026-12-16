import { useEffect, useState } from "react";
import { Activity, CheckCircle2, CircleSlash, FileCode2, HelpCircle, Image as ImageIcon, ListChecks, RotateCw, SquareStack, TriangleAlert } from "lucide-react";
import { artifactUrl } from "@/api";
import type { ReviewDraft, FindingView, SignalView, StepView } from "@/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { GremlinMark } from "@/components/GremlinMark";
import { severityClass, statusLabel } from "./FindingsRail";
import { cn } from "@/lib/utils";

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

export function statusBadgeClass(f: FindingView): string {
  if (f.verdict?.decision === "not-a-bug") return "border-success/35 bg-success/10 text-success";
  if (f.verdict?.decision === "bug") return "border-destructive/35 bg-destructive/10 text-destructive";
  if (f.verdict) return "border-foreground/20 bg-muted text-muted-foreground";
  if (f.status === "confirmed") return "border-destructive/35 bg-destructive/10 text-destructive";
  if (f.status === "flaky" || f.status === "candidate") return "border-warning/50 bg-warning/15 text-foreground";
  return "border-foreground/15 text-muted-foreground";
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
        <div className="flex items-center justify-between gap-2 border-b border-dashed border-foreground/15 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="panel-tab shrink-0">03</span>
            <span className="truncate rounded-md border border-foreground/15 bg-background/60 px-2 py-1 font-mono text-[11px] font-medium text-foreground">
              {finding.id}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Badge variant="outline" className={cn("rounded-md font-mono text-[10px] tracking-wide uppercase", severityClass(finding.severity))}>
              {finding.severity}
            </Badge>
            <Badge variant="outline" className={cn("rounded-md text-[11px]", statusBadgeClass(finding))}>
              {statusLabel(finding)}
            </Badge>
          </div>
        </div>

        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-4 p-4">
            <div>
              <h3 className="text-[16px] leading-snug font-semibold [overflow-wrap:anywhere]">{finding.title}</h3>
              <p className="annotation mt-1.5">
                confidence {Math.round(finding.confidence * 100)}% · {finding.category}
              </p>
              {finding.repro && (
                <div className="mt-2.5 flex items-center gap-2.5 rounded-xl border-2 border-foreground/12 bg-background/60 px-3 py-2 text-xs">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-ink/40 bg-primer text-ink">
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
                    "stamp-in mt-3 flex w-fit -rotate-2 items-center gap-3 rounded-lg border-[2.5px] bg-background/70 px-3 py-1.5",
                    stamp.tone,
                  )}
                >
                  <span className="font-display text-[21px] leading-none font-semibold tracking-[0.12em] uppercase">{stamp.label}</span>
                  <span className="text-right font-mono text-[9.5px] leading-tight opacity-80">
                    stamped
                    <br />
                    {stampedAt}
                  </span>
                </div>
              )}
            </div>

            <div className="grid gap-2.5">
              <div className="relative rounded-xl border-2 border-success/30 bg-success/[0.05] py-2.5 pr-3 pl-4">
                <span aria-hidden className="absolute inset-y-2 left-0 w-1.5 rounded-r-full bg-success" />
                <div className="annotation mb-1 flex items-center gap-1.5 text-success!">
                  <CheckCircle2 className="size-3.5" /> expected
                </div>
                <p className="text-[13px] leading-relaxed [overflow-wrap:anywhere]">{finding.expected}</p>
              </div>
              <div className="relative rounded-xl border-2 border-destructive/30 bg-destructive/[0.05] py-2.5 pr-3 pl-4">
                <span aria-hidden className="absolute inset-y-2 left-0 w-1.5 rounded-r-full bg-destructive" />
                <div className="annotation mb-1 flex items-center gap-1.5 text-destructive!">
                  <TriangleAlert className="size-3.5" /> what happened
                </div>
                <p className="text-[13px] leading-relaxed [overflow-wrap:anywhere]">{finding.actual}</p>
              </div>
            </div>

            <div>
              <div className="annotation mb-2 flex items-center gap-1.5">
                <ListChecks className="size-3.5" /> steps to reproduce
              </div>
              <ol className="space-y-1.5 text-[13px]">
                {finding.steps.map((s, i) => (
                  <li key={i} className="flex gap-2.5">
                    <span className="mt-px flex size-5 shrink-0 items-center justify-center rounded-full border border-ink/50 bg-primer font-mono text-[10.5px] font-bold text-ink">
                      {i + 1}
                    </span>
                    <span className="min-w-0 leading-snug [overflow-wrap:anywhere]">{s}</span>
                  </li>
                ))}
              </ol>
            </div>

            <Separator />

            <div>
              <div className="annotation mb-2">your verdict</div>
              <div className="mb-3 space-y-2.5 text-xs">
                <label className="flex items-center justify-between gap-2">
                  Severity
                  <select
                    className="rounded-lg border bg-background px-2 py-1.5"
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
                    className="mt-1 block w-full resize-y rounded-lg border bg-background p-2 text-sm"
                    rows={2}
                    placeholder="Optional · saved with your verdict"
                    value={draft.note}
                    onChange={(e) => onEdit({ note: e.target.value })}
                  />
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={draft.ignoreSimilar} onChange={(e) => onEdit({ ignoreSimilar: e.target.checked })} />
                  Ignore similar findings when I clear this
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className={cn(
                    "h-10 justify-start gap-1.5 rounded-xl border-2 px-3 text-[13px] font-medium shadow-none transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] active:translate-y-px",
                    decided === "bug"
                      ? "border-destructive bg-destructive text-destructive-foreground hover:bg-destructive/90 hover:text-destructive-foreground dark:border-destructive dark:bg-destructive/60 dark:text-destructive-foreground dark:hover:bg-destructive/50 dark:hover:text-destructive-foreground"
                      : "border-foreground/15 bg-background/60 hover:border-foreground/40 hover:bg-card",
                  )}
                  onClick={() => onVerdict("bug")}
                >
                  <CheckCircle2 /> Confirm bug <kbd className="keycap ml-auto">B</kbd>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className={cn(
                    "h-10 justify-start gap-1.5 rounded-xl border-2 px-3 text-[13px] font-medium shadow-none transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] active:translate-y-px",
                    decided === "not-a-bug"
                      ? "border-success bg-success text-white hover:bg-success/90 hover:text-white dark:border-success dark:bg-success dark:text-ink dark:hover:bg-success/90 dark:hover:text-ink"
                      : "border-foreground/15 bg-background/60 hover:border-foreground/40 hover:bg-card",
                  )}
                  onClick={() => onVerdict("not-a-bug")}
                >
                  <CircleSlash /> Clear <kbd className="keycap ml-auto">C</kbd>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className={cn(
                    "h-10 justify-start gap-1.5 rounded-xl border-2 px-3 text-[13px] font-medium shadow-none transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] active:translate-y-px",
                    decided === "duplicate"
                      ? "border-foreground bg-foreground text-background hover:bg-foreground/90 hover:text-background dark:border-foreground dark:bg-foreground dark:text-background dark:hover:bg-foreground/90 dark:hover:text-background"
                      : "border-foreground/15 bg-background/60 hover:border-foreground/40 hover:bg-card",
                  )}
                  onClick={() => onVerdict("duplicate")}
                >
                  <SquareStack /> Mark duplicate <kbd className="keycap ml-auto">D</kbd>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className={cn(
                    "h-10 justify-start gap-1.5 rounded-xl border-2 px-3 text-[13px] font-medium shadow-none transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] active:translate-y-px",
                    decided === "needs-info"
                      ? "border-foreground bg-foreground text-background hover:bg-foreground/90 hover:text-background dark:border-foreground dark:bg-foreground dark:text-background dark:hover:bg-foreground/90 dark:hover:text-background"
                      : "border-foreground/15 bg-background/60 hover:border-foreground/40 hover:bg-card",
                  )}
                  onClick={() => onVerdict("needs-info")}
                >
                  <HelpCircle /> Needs info <kbd className="keycap ml-auto">N</kbd>
                </Button>
              </div>

              <div className="mt-3 flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-10 rounded-full px-4 transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] active:translate-y-px"
                  disabled={!finding.repro || replayState === "Replaying three times…"}
                  onClick={onReplay}
                >
                  <RotateCw /> Replay reproduction <kbd className="keycap ml-1.5">R</kbd>
                </Button>
                {replayState && <span className="truncate font-mono text-[11px] text-muted-foreground">{replayState}</span>}
              </div>
            </div>

            <Separator />

            <div>
              <div className="annotation mb-2 flex items-center gap-1.5">
                <FileCode2 className="size-3.5" /> evidence
              </div>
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
                          className="flex items-center gap-2 rounded-lg border border-foreground/12 bg-background/60 px-2.5 py-1.5 font-mono text-[10.5px]"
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
            </div>
          </div>
        </ScrollArea>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-dashed border-foreground/15 px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <span className="panel-tab">03</span>
          <span className="flex items-center gap-1.5 font-display text-xl leading-none font-semibold">
            <Activity className="size-4 text-muted-foreground" />
            Inspector
          </span>
        </div>
        {step && (
          <span className="truncate rounded-md border border-foreground/15 bg-background/60 px-2 py-1 font-mono text-[11px] text-muted-foreground">
            {step.stepId}
          </span>
        )}
      </div>

      {!step ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <GremlinMark mood="sleep" className="size-12 -rotate-3 opacity-90" />
          <p className="max-w-[26ch] text-[13px] leading-relaxed text-muted-foreground">Pick a step on the recorder, or a finding on the left, to inspect it.</p>
        </div>
      ) : (
        <>
          <div className="max-h-[45%] overflow-y-auto border-b border-dashed p-3">
            <div className="annotation mb-1.5">action</div>
            <h3 className="text-sm leading-snug font-semibold [overflow-wrap:anywhere]">{step.actionLabel}</h3>
            <dl className="mt-3 grid grid-cols-[64px_1fr] gap-x-3 gap-y-1.5 text-sm">
              <dt className="annotation self-center">from</dt>
              <dd className="truncate font-mono text-[11px]">{step.surfaceId}</dd>
              <dt className="annotation self-center">to</dt>
              <dd className="truncate font-mono text-[11px]">{step.afterSurfaceId}</dd>
              <dt className="annotation self-center">took</dt>
              <dd className="font-mono text-[12px] tabular-nums">{step.durationMs} ms</dd>
              <dt className="annotation self-center">settle</dt>
              <dd className="font-mono text-[12px] tabular-nums">{step.settleMs} ms</dd>
            </dl>
          </div>
          <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col gap-0">
            <TabsList className="mx-2 mt-2 h-auto! w-auto flex-wrap rounded-lg bg-muted">
              <TabsTrigger value="signals" className="px-1.5 text-xs">Signals ({stepSignals.length})</TabsTrigger>
              <TabsTrigger value="console" className="px-1.5 text-xs">Console</TabsTrigger>
              <TabsTrigger value="network" className="px-1.5 text-xs">Network</TabsTrigger>
              <TabsTrigger value="timing" className="px-1.5 text-xs">Timing</TabsTrigger>
              <TabsTrigger value="log" className="px-1.5 text-xs">Log</TabsTrigger>
            </TabsList>
            <ScrollArea className="min-h-0 flex-1">
              <div className="p-4">
                <TabsContent value="signals" className="mt-0 space-y-2">
                  {stepSignals.length === 0 ? (
                    <p className="text-[13px] text-muted-foreground">No signals on this step. A quiet step is a good step.</p>
                  ) : (
                    stepSignals.map((s) => (
                      <div key={s.id} className="relative rounded-lg border-2 border-foreground/10 bg-background/60 py-2.5 pr-3 pl-4">
                        <span
                          aria-hidden
                          className={cn(
                            "absolute inset-y-2 left-0 w-1.5 rounded-r-full",
                            s.category === "error" || s.category === "crash" ? "bg-destructive" : "bg-warning",
                          )}
                        />
                        <div className="font-mono text-[10.5px] font-bold tracking-wide uppercase">{s.detector}</div>
                        <div className="mt-1 text-[13px] [overflow-wrap:anywhere]">{s.message}</div>
                      </div>
                    ))
                  )}
                </TabsContent>
                <EvidenceTabs runId={runId} stepId={step.stepId} />
                <TabsContent value="log" className="mt-0">
                  <pre className="tape max-h-[320px] overflow-auto rounded-xl border border-foreground/20 p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[#e4ecd4]">
                    {logs.slice(-60).join("\n") || "No log lines yet."}
                  </pre>
                </TabsContent>
                <TabsContent value="timing" className="mt-0">
                  <dl className="grid grid-cols-3 gap-2">
                    {[
                      { label: "slowest input", value: step.interactionMs == null ? "—" : `${step.interactionMs} ms`, hint: step.interactionMs == null ? "none observed" : "worst event" },
                      { label: "step total", value: `${step.durationMs} ms`, hint: "wall clock" },
                      { label: "settle wait", value: `${step.settleMs} ms`, hint: "quiet network" },
                    ].map((s) => (
                      <div key={s.label} className="rounded-xl border-2 border-foreground/12 bg-background/60 p-3">
                        <dt className="annotation">{s.label}</dt>
                        <dd className="mt-1.5 font-display text-2xl leading-none font-semibold tabular-nums">{s.value}</dd>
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
    <pre className="tape max-h-[320px] overflow-auto rounded-xl p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[#e4ecd4] [overflow-wrap:anywhere]">
      {body}
    </pre>
  );
}
