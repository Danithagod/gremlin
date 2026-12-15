import { useState } from "react";
import { Activity, CheckCircle2, CircleSlash, FileCode2, HelpCircle, History, Image as ImageIcon, ListChecks, RotateCw, ScrollText, SquareStack, TriangleAlert, XCircle } from "lucide-react";
import type { FindingView, SignalView, StepView } from "@/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { severityClass, statusLabel } from "./FindingsRail";
import { cn } from "@/lib/utils";

interface Props {
  step: StepView | null;
  finding: FindingView | null;
  signals: SignalView[];
  logs: string[];
  onVerdict: (decision: string) => void;
  onReplay: () => void;
  replayState: string | null;
}

export function statusBadgeClass(f: FindingView): string {
  if (f.verdict?.decision === "not-a-bug") return "border-emerald-600/30 bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300";
  if (f.status === "confirmed") return "border-destructive/30 bg-destructive/10 text-destructive";
  if (f.status === "flaky" || f.status === "candidate") return "border-amber-500/30 bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300";
  return "";
}

/** The inspector: the selected finding's full detail, or the selected step's evidence. */
export function Inspector({ step, finding, signals, logs, onVerdict, onReplay, replayState }: Props) {
  const [tab, setTab] = useState("signals");
  const stepSignals = step ? signals.filter((s) => s.stepId === step.stepId) : [];

  if (finding) {
    const evidence = finding.evidence ?? [];
    const decided = finding.verdict?.decision;
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <span className="font-mono text-xs font-medium text-muted-foreground">{finding.id}</span>
          <div className="flex items-center gap-1.5">
            <Badge variant="outline" className={cn("capitalize", severityClass(finding.severity))}>
              {finding.severity}
            </Badge>
            <Badge variant="outline" className={statusBadgeClass(finding)}>
              {statusLabel(finding)}
            </Badge>
          </div>
        </div>

        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-5 p-4">
            <div>
              <h3 className="text-[15px] leading-snug font-semibold">{finding.title}</h3>
              <p className="mt-1 text-xs text-muted-foreground">
                Confidence {Math.round(finding.confidence * 100)}% · {finding.category}
              </p>
              {finding.repro && (
                <div className="mt-2 flex items-center gap-2 rounded-md border bg-muted/50 px-2.5 py-1.5 text-xs">
                  <RotateCw className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="tabular-nums">
                    Reproduced <b>{finding.repro.reproduced}</b> of <b>{finding.repro.attempts}</b>
                  </span>
                  <span className="ml-auto truncate font-mono text-[11px] text-muted-foreground" title={finding.repro.scriptPath}>
                    {finding.repro.scriptPath.split(/[\\/]/).pop()}
                  </span>
                </div>
              )}
            </div>

            <div className="grid gap-3">
              <div className="rounded-lg border bg-background p-3">
                <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <CheckCircle2 className="size-3.5" /> Expected
                </div>
                <p className="text-sm leading-relaxed">{finding.expected}</p>
              </div>
              <div className="rounded-lg border border-destructive/20 bg-destructive/[0.03] p-3">
                <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-destructive">
                  <TriangleAlert className="size-3.5" /> What happened
                </div>
                <p className="text-sm leading-relaxed break-words">{finding.actual}</p>
              </div>
            </div>

            <div>
              <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <ListChecks className="size-3.5" /> Steps to reproduce
              </div>
              <ol className="space-y-1.5 text-sm">
                {finding.steps.map((s, i) => (
                  <li key={i} className="flex gap-2.5">
                    <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-muted font-mono text-[11px] text-muted-foreground">{i + 1}</span>
                    <span className="leading-snug">{s}</span>
                  </li>
                ))}
              </ol>
            </div>

            <Separator />

            <div>
              <div className="mb-2 text-xs font-medium text-muted-foreground">Your verdict</div>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  size="sm"
                  variant={decided === "bug" ? "default" : "outline"}
                  className={cn("justify-start", decided === "bug" && "bg-destructive text-white hover:bg-destructive/90")}
                  onClick={() => onVerdict("bug")}
                >
                  <CheckCircle2 /> Confirm bug <kbd className="ml-auto font-mono text-[10px] opacity-60">B</kbd>
                </Button>
                <Button
                  size="sm"
                  variant={decided === "not-a-bug" ? "default" : "outline"}
                  className={cn("justify-start", decided === "not-a-bug" && "bg-emerald-600 text-white hover:bg-emerald-600/90")}
                  onClick={() => onVerdict("not-a-bug")}
                >
                  <CircleSlash /> Clear <kbd className="ml-auto font-mono text-[10px] opacity-60">C</kbd>
                </Button>
                <Button size="sm" variant={decided === "duplicate" ? "default" : "outline"} className="justify-start" onClick={() => onVerdict("duplicate")}>
                  <SquareStack /> Mark duplicate <kbd className="ml-auto font-mono text-[10px] opacity-60">D</kbd>
                </Button>
                <Button size="sm" variant={decided === "needs-info" ? "default" : "outline"} className="justify-start" onClick={() => onVerdict("needs-info")}>
                  <HelpCircle /> Needs info <kbd className="ml-auto font-mono text-[10px] opacity-60">N</kbd>
                </Button>
              </div>

              {finding.verdict && (
                <div className="mt-3 flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-xs">
                  <span className="font-medium">Stamped:</span>
                  <span className="capitalize">{finding.verdict.decision}</span>
                  {finding.verdict.note && <span className="truncate text-muted-foreground">— {finding.verdict.note}</span>}
                </div>
              )}

              <div className="mt-3 flex items-center gap-2">
                <Button size="sm" variant="secondary" onClick={onReplay}>
                  <RotateCw /> Replay reproduction <kbd className="ml-auto font-mono text-[10px] opacity-60">R</kbd>
                </Button>
                {replayState && <span className="truncate font-mono text-xs text-muted-foreground">{replayState}</span>}
              </div>
            </div>

            <Separator />

            <div>
              <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <FileCode2 className="size-3.5" /> Evidence
              </div>
              {evidence.length === 0 ? (
                <p className="text-xs text-muted-foreground">No evidence files.</p>
              ) : (
                <ul className="space-y-1">
                  {evidence.map((e, i) => (
                    <li key={i} className="flex items-center gap-2 rounded-md border bg-background px-2.5 py-1.5 font-mono text-[11px]">
                      {e.kind === "screenshot" ? <ImageIcon className="size-3.5 shrink-0 text-muted-foreground" /> : <FileCode2 className="size-3.5 shrink-0 text-muted-foreground" />}
                      <span className="truncate">{e.path}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </ScrollArea>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Activity className="size-4 text-muted-foreground" />
          Inspector
        </div>
        {step && <span className="font-mono text-xs text-muted-foreground">{step.stepId}</span>}
      </div>

      {!step ? (
        <div className="p-4 text-sm text-muted-foreground">Pick a step on the recorder, or a finding on the left.</div>
      ) : (
        <>
          <div className="border-b p-4">
            <h3 className="text-sm leading-snug font-semibold">{step.actionLabel}</h3>
            <dl className="mt-3 grid grid-cols-[88px_1fr] gap-x-3 gap-y-1.5 text-sm">
              <dt className="text-muted-foreground">From</dt>
              <dd className="font-mono text-xs">{step.surfaceId}</dd>
              <dt className="text-muted-foreground">To</dt>
              <dd className="font-mono text-xs">{step.afterSurfaceId}</dd>
              <dt className="text-muted-foreground">Took</dt>
              <dd className="tabular-nums">{step.durationMs} ms</dd>
              <dt className="text-muted-foreground">Settle</dt>
              <dd className="tabular-nums">{step.settleMs} ms</dd>
            </dl>
          </div>
          <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
            <TabsList className="mx-4 mt-3 w-fit">
              <TabsTrigger value="signals" className="gap-1.5">
                <TriangleAlert className="size-3.5" /> Signals
                <Badge variant="secondary" className="h-4 px-1 text-[10px] tabular-nums">
                  {stepSignals.length}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="log" className="gap-1.5">
                <ScrollText className="size-3.5" /> Log
              </TabsTrigger>
              <TabsTrigger value="timing" className="gap-1.5">
                <History className="size-3.5" /> Timing
              </TabsTrigger>
            </TabsList>
            <ScrollArea className="min-h-0 flex-1">
              <div className="p-4">
                <TabsContent value="signals" className="mt-0 space-y-2">
                  {stepSignals.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No signals on this step.</p>
                  ) : (
                    stepSignals.map((s) => (
                      <div
                        key={s.id}
                        className={cn(
                          "rounded-md border border-l-[3px] bg-background p-2.5",
                          s.category === "error" || s.category === "crash" ? "border-l-destructive" : "border-l-amber-400",
                        )}
                      >
                        <div className="font-mono text-[11px] font-medium">{s.detector}</div>
                        <div className="mt-0.5 text-[13px] break-words">{s.message}</div>
                      </div>
                    ))
                  )}
                </TabsContent>
                <TabsContent value="log" className="mt-0">
                  <pre className="max-h-[320px] overflow-auto rounded-md border bg-background p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap">{logs.slice(-60).join("\n") || "No log lines yet."}</pre>
                </TabsContent>
                <TabsContent value="timing" className="mt-0">
                  <dl className="grid grid-cols-[120px_1fr] gap-x-3 gap-y-2 text-sm">
                    <dt className="text-muted-foreground">Slowest input</dt>
                    <dd className="tabular-nums">{step.interactionMs == null ? "none observed" : `${step.interactionMs} ms`}</dd>
                    <dt className="text-muted-foreground">Step total</dt>
                    <dd className="tabular-nums">{step.durationMs} ms</dd>
                    <dt className="text-muted-foreground">Settle wait</dt>
                    <dd className="tabular-nums">{step.settleMs} ms</dd>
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
