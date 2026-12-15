import { useState } from "react";
import { Image as ImageIcon, ImageOff } from "lucide-react";
import { artifactUrl } from "@/api";
import type { FindingView, StepView } from "@/types";
import { Button } from "@/components/ui/button";
import { GremlinMark } from "@/components/GremlinMark";
import { cn } from "@/lib/utils";

interface Props {
  runId: string;
  step: StepView | null;
  finding: FindingView | null;
  showBefore: boolean;
  onToggle: () => void;
  emptyHint?: string;
}

function CornerMarks() {
  const base = "pointer-events-none absolute size-3.5 border-foreground/45";
  return (
    <>
      <span aria-hidden className={cn(base, "top-2.5 left-2.5 border-t-2 border-l-2")} />
      <span aria-hidden className={cn(base, "top-2.5 right-2.5 border-t-2 border-r-2")} />
      <span aria-hidden className={cn(base, "bottom-2.5 left-2.5 border-b-2 border-l-2")} />
      <span aria-hidden className={cn(base, "right-2.5 bottom-2.5 border-r-2 border-b-2")} />
    </>
  );
}

/** The stage: a screenshot in an inspection frame, with a before/after switch in review. */
export function Stage({ runId, step, finding, showBefore, onToggle, emptyHint }: Props) {
  const [failedShot, setFailedShot] = useState<string | null>(null);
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

  const caption = finding
    ? `${finding.id} · ${showBefore ? "before" : "after"} · press Space to flip`
    : step
      ? `${step.actionLabel}${showBefore ? " · before" : ""} · press Space to flip`
      : "Waiting for the first step";
  const showShot = Boolean(shot) && failedShot !== shot;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-dashed border-foreground/15 px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <span className="panel-tab">02</span>
          <span className="flex items-center gap-1.5 font-display text-xl leading-none font-semibold">
            <ImageIcon className="size-4 text-muted-foreground" />
            Stage
          </span>
        </div>
        <span className="annotation truncate">{finding ? finding.id : step ? step.stepId : "waiting"}</span>
      </div>

      <div className="stage-bg relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-muted/30 p-5 sm:p-6">
        <CornerMarks />
        {shot && showShot ? (
          <img
            key={shot}
            src={artifactUrl(runId, shot)}
            alt={caption}
            onError={() => setFailedShot(shot)}
            className="block max-h-full max-w-full rounded-xl border-[6px] border-card bg-background object-contain shadow-[5px_5px_0_0_var(--hard-shadow)] ring-2 ring-foreground/80"
          />
        ) : (
          <div className="flex max-w-xs flex-col items-center gap-3 text-center text-muted-foreground">
            <GremlinOrOff finding={finding} />
            <p className="text-[13px] leading-relaxed">
              {finding
                ? shot
                  ? "This screenshot could not be loaded."
                  : "This finding has no screenshots stored."
                : (emptyHint ?? "Release a gremlin and its screens appear here, one step at a time.")}
            </p>
          </div>
        )}
      </div>

      <div className="flex min-h-11 items-center gap-3 border-t border-dashed border-foreground/15 bg-card px-4 py-2">
        <span
          aria-hidden
          className={cn(
            "size-1.5 shrink-0 rounded-[2px]",
            finding ? "bg-destructive" : showShot ? "bg-primer ring-1 ring-ink/70" : "bg-muted-foreground/40",
          )}
        />
        <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground">{caption}</span>
        <span className="flex-1" />
        {step && !finding && (
          <span className="hidden font-mono text-[11px] text-muted-foreground tabular-nums sm:inline">
            {step.durationMs} ms · settle {step.settleMs} ms
          </span>
        )}
        {finding && (
          <div className="flex rounded-full border border-foreground/15 bg-background/60 p-0.5" role="group" aria-label="Before or after">
            {(
              [
                { key: false, label: "After" },
                { key: true, label: "Before" },
              ] as const
            ).map((opt) => (
              <Button
                key={opt.label}
                type="button"
                size="sm"
                variant={showBefore === opt.key ? "default" : "ghost"}
                className={cn(
                  "h-7 rounded-full px-3 text-xs shadow-none",
                  showBefore === opt.key ? "bg-foreground text-background hover:bg-foreground/90" : "hover:bg-background",
                )}
                onClick={() => {
                  if (showBefore !== opt.key) onToggle();
                }}
              >
                {opt.label}
              </Button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function GremlinOrOff({ finding }: { finding: FindingView | null }) {
  if (finding) {
    return (
      <span className="flex size-11 items-center justify-center rounded-xl border border-foreground/15 bg-card">
        <ImageOff className="size-5 text-muted-foreground" />
      </span>
    );
  }
  return <GremlinMark mood="sleep" className="size-12 -rotate-3 opacity-90" />;
}
