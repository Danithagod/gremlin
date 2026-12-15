import { ImageOff, MonitorPlay } from "lucide-react";
import { artifactUrl } from "@/api";
import type { FindingView, StepView } from "@/types";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface Props {
  runId: string;
  step: StepView | null;
  finding: FindingView | null;
  showBefore: boolean;
  onToggle: () => void;
}

/** The stage: a screenshot in a subtle frame, with a before/after switch in review. */
export function Stage({ runId, step, finding, showBefore, onToggle }: Props) {
  const evidence = finding?.evidence ?? [];
  const shot = finding
    ? showBefore
      ? (evidence.find((e) => e.kind === "screenshot" && e.note === "before")?.path ?? (finding.stepIds?.[0] ? `steps/${finding.stepIds[0]}/before.png` : null))
      : (evidence.find((e) => e.kind === "screenshot" && e.note === "after")?.path ?? (finding.stepIds?.[0] ? `steps/${finding.stepIds[0]}/after.png` : null))
    : showBefore
      ? step?.screenshotBefore
      : step?.screenshotAfter;

  const caption = finding
    ? `${finding.id} · ${showBefore ? "before" : "after"} · press Space to flip`
    : step
      ? `${step.actionLabel}`
      : "Waiting for the first step";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4 sm:p-6">
        {shot ? (
          <div className="flex h-full w-full items-center justify-center">
            <img
              key={shot}
              src={artifactUrl(runId, shot)}
              alt={caption}
              className="block max-h-full max-w-full rounded-lg border bg-background object-contain shadow-sm ring-1 ring-black/5 transition-opacity duration-200"
            />
          </div>
        ) : (
          <div className="flex max-w-sm flex-col items-center gap-3 text-center text-muted-foreground">
            <div className="flex size-12 items-center justify-center rounded-full bg-muted">
              {finding ? <ImageOff className="size-5" /> : <MonitorPlay className="size-5" />}
            </div>
            <p className="text-sm">{finding ? "This finding has no screenshots stored." : "Release a gremlin and its screens appear here, one step at a time."}</p>
          </div>
        )}
      </div>

      <div className="flex min-h-12 items-center gap-3 border-t bg-background/60 px-4 py-2">
        <span className="truncate font-mono text-xs text-muted-foreground">{caption}</span>
        <span className="flex-1" />
        {step && !finding && (
          <span className="hidden font-mono text-xs text-muted-foreground tabular-nums sm:inline">
            {step.durationMs} ms · settle {step.settleMs} ms
          </span>
        )}
        {finding && (
          <div className="flex rounded-md border bg-muted/50 p-0.5" role="group" aria-label="Before or after">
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
                className={cn("h-7 px-2.5 text-xs", showBefore !== opt.key && "hover:bg-background")}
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
