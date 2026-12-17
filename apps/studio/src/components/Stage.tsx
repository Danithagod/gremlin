import { useEffect, useState, type ReactNode } from "react";
import { artifactUrl } from "@/api";
import type { FindingView, StepView } from "@/types";
import { GremlinMark } from "@/components/GremlinMark";
import { LiveScreen } from "@/components/LiveScreen";
import { Icon } from "@/components/icons";
import { cn } from "@/lib/utils";

interface Props {
  runId: string;
  step: StepView | null;
  finding: FindingView | null;
  showBefore: boolean;
  onToggle: () => void;
  emptyHint?: string;
  /** Controls in the activity header (pause, follow, recorder) */
  toolbar?: ReactNode;
  /** Address of the screen shown, if known */
  url?: string;
  /** The agent's latest lines, newest last; shown over the screen while it works */
  feed?: string[];
  live?: boolean;
}

/**
 * The screenshot to show for `src`. A new screenshot is loaded off screen and swapped in
 * once it has arrived, so the stage never goes blank between steps.
 */
function useLoadedShot(src: string | null): { shown: string | null; failed: boolean } {
  const [shown, setShown] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (!src || src === shown) return;
    let alive = true;
    const img = new Image();
    img.onload = () => {
      if (alive) setShown(src);
    };
    img.onerror = () => {
      if (alive) setFailed(src);
    };
    img.src = src;
    return () => {
      alive = false;
    };
  }, [src, shown]);
  return { shown: src ? shown : null, failed: src != null && failed === src };
}

/** The activity area: what the gremlin sees, in a browser frame, with its running commentary. */
export function Stage({ runId, step, finding, showBefore, onToggle, emptyHint, toolbar, url, feed = [], live = false }: Props) {
  const evidence = finding?.evidence ?? [];
  // Evidence screenshots are stored as steps/<id>/after.png without a note field, so pick
  // the first after.png and derive its before.png sibling; fall back to the finding's step.
  const shots = evidence.filter((e) => e.kind === "screenshot").map((e) => e.path);
  const evidenceAfter = shots.find((p) => /after\.png$/i.test(p)) ?? shots[0] ?? null;
  const evidenceBefore = shots.find((p) => /before\.png$/i.test(p)) ?? (evidenceAfter && /after\.png$/i.test(evidenceAfter) ? evidenceAfter.replace(/after\.png$/i, "before.png") : null);
  const stepFallback = finding?.stepIds?.[0] ? `steps/${finding.stepIds[0]}` : null;
  const shot = finding
    ? showBefore
      ? (evidenceBefore ?? (stepFallback ? `${stepFallback}/before.png` : null))
      : (evidenceAfter ?? (stepFallback ? `${stepFallback}/after.png` : null))
    : showBefore
      ? step?.screenshotBefore
      : step?.screenshotAfter;

  const heading = finding ? `${finding.id} · ${finding.title}` : step ? step.actionLabel : "Waiting for the first step";
  const caption = finding ? `${finding.id} · ${showBefore ? "before" : "after"}` : step ? `${step.actionLabel}${showBefore ? " · before" : ""}` : "Waiting for the first step";
  const loaded = useLoadedShot(shot ? artifactUrl(runId, shot) : null);
  // While following a live run, the browser itself streams into the stage; step
  // screenshots are for looking back. "Before" always shows the stored screenshot.
  const [streamEnded, setStreamEnded] = useState(false);
  const [streamReady, setStreamReady] = useState(false);
  const streaming = live && !showBefore && !streamEnded;
  const streamShown = streaming && streamReady;
  const lines = feed.slice(-4);
  // Keys by position in the whole feed, so a new line updates the box in place.
  const offset = feed.length - lines.length;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2 px-1.5 pt-1 pb-2.5 sm:gap-x-3 sm:px-2">
        <span className="annotation flex items-center gap-1.5 text-foreground">
          <span className={cn("size-2 rounded-full", live ? "blink-dot bg-destructive" : finding ? "bg-destructive" : "bg-stone/50")} />
          {live ? "Live" : finding ? "Finding" : "Step"}
        </span>
        <span className="min-w-[110px] flex-1 truncate text-[14px] font-semibold sm:min-w-[160px] sm:text-[15px]" title={heading}>{heading}</span>
        {step && !finding && (
          <span className="hidden font-mono text-[11.5px] text-muted-foreground tabular-nums lg:inline">
            {step.durationMs} ms · settle {step.settleMs} ms
          </span>
        )}
        <div role="group" aria-label="Before or after" className="segmented">
          {([false, true] as const).map((before) => (
            <button
              key={String(before)}
              type="button"
              aria-pressed={showBefore === before}
              onClick={() => {
                if (showBefore !== before) onToggle();
              }}
              className="h-7 rounded-[10px] px-2.5 text-[12.5px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {before ? "Before" : "After"}
            </button>
          ))}
        </div>
        {toolbar}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[14px] border-[1.5px] border-border bg-paper">
        <div className="flex items-center gap-2 bg-muted px-2.5 py-2 sm:px-3">
          <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-input" />
          <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-input" />
          <span className="ml-1 min-w-0 max-w-[460px] flex-1 truncate rounded-[8px] bg-card px-2.5 py-1 font-mono text-[11.5px] text-muted-foreground sm:text-[12px]">
            {url || "about:blank"}
          </span>
          <span className="ml-auto hidden font-mono text-[11.5px] text-muted-foreground sm:inline">Space flips before/after</span>
        </div>

        <div className="stage-bg relative flex min-h-[180px] flex-1 items-center justify-center overflow-hidden p-2.5 sm:min-h-[200px] sm:p-4">
          {streaming && <LiveScreen runId={runId} onEnd={() => setStreamEnded(true)} onReady={() => setStreamReady(true)} className="absolute inset-2.5 sm:inset-4" />}
          {streamShown ? null : loaded.shown && !loaded.failed ? (
            // A fixed frame: screenshots of different sizes are fitted inside it, so the
            // stage does not jump between steps.
            <img src={loaded.shown} alt={caption} className="absolute inset-2.5 h-[calc(100%-1.25rem)] w-[calc(100%-1.25rem)] object-contain sm:inset-4 sm:h-[calc(100%-2rem)] sm:w-[calc(100%-2rem)]" />
          ) : shot && !loaded.failed ? (
            <span className="sr-only">Loading the screenshot</span>
          ) : (
            <div className="flex max-w-xs flex-col items-center gap-3 px-3 text-center text-muted-foreground">
              {finding ? <Icon name="step" className="size-8 text-stone" /> : <GremlinMark mood="sleep" className="size-11" />}
              <p className="text-[13px] leading-relaxed">
                {finding
                  ? shot
                    ? "This screenshot could not be loaded."
                    : "This finding has no screenshots stored."
                  : (emptyHint ?? "Release a gremlin and its screens appear here, one step at a time.")}
              </p>
            </div>
          )}

          {live && step && (
            <div className="absolute top-2.5 left-1/2 flex max-w-[calc(100%-1.25rem)] -translate-x-1/2 items-center gap-2.5 rounded-[14px] bg-ink py-1.5 pr-3.5 pl-1.5 text-[13px] text-paper shadow-lift sm:top-3 sm:max-w-[80%] dark:bg-[#1d1c25] dark:text-foreground">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-[8px] bg-primer text-[#2a2826]">
                <Icon name="live" className="size-4" />
              </span>
              <span className="truncate">{step.actionLabel}</span>
            </div>
          )}

          {lines.length > 0 && (
            <div className="absolute bottom-2.5 left-2.5 hidden w-[340px] max-w-[calc(100%-1.25rem)] flex-col gap-1 rounded-[14px] border-[1.5px] border-border bg-card/95 px-3.5 py-3 shadow-soft sm:bottom-3 sm:left-3 md:flex">
              <span className="annotation">Agent</span>
              {lines.map((line, i) => {
                const latest = i === lines.length - 1;
                return (
                  <span key={offset + i} className={cn("flex items-start gap-2 text-[12.5px] leading-snug", latest ? "font-semibold text-foreground" : "text-muted-foreground")}>
                    <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", latest ? "bg-foreground" : "bg-primer")} />
                    <span className="line-clamp-2 [overflow-wrap:anywhere]">{line}</span>
                  </span>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
