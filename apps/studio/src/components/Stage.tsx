import { artifactUrl } from "../api";
import type { FindingView, StepView } from "../types";

interface Props {
  runId: string;
  step: StepView | null;
  finding: FindingView | null;
  showBefore: boolean;
  onToggle: () => void;
}

/** The stage (PRD 16.5 inspection frame). Screenshots only; no page chrome. */
export function Stage({ runId, step, finding, showBefore, onToggle }: Props) {
  const evidence = finding?.evidence ?? [];
  const shot = finding
    ? showBefore
      ? evidence.find((e) => e.kind === "screenshot" && e.note === "before")?.path ??
        (finding.stepIds?.[0] ? `steps/${finding.stepIds[0]}/before.png` : null)
      : evidence.find((e) => e.kind === "screenshot" && e.note === "after")?.path ??
        (finding.stepIds?.[0] ? `steps/${finding.stepIds[0]}/after.png` : null)
    : showBefore
      ? step?.screenshotBefore
      : step?.screenshotAfter;

  const caption = finding
    ? `${finding.id} · ${showBefore ? "before" : "after"} · press Space to flip`
    : step
      ? `Step ${step.actionLabel} · ${step.durationMs}ms (settle ${step.settleMs}ms)`
      : "Waiting for the first step";

  return (
    <div className="stage">
      <div className="stage-body">
        {shot ? (
          <div className="frame">
            <span className="corner tl" />
            <span className="corner tr" />
            <span className="corner bl" />
            <span className="corner br" />
            <img src={artifactUrl(runId, shot)} alt={caption} />
          </div>
        ) : (
          <p className="empty">
            {finding
              ? "This finding has no screenshots stored."
              : "Release a gremlin and its screens appear here, one step at a time."}
          </p>
        )}
      </div>
      <div className="stage-caption">
        <span>{caption}</span>
        <span style={{ flex: 1 }} />
        {finding && (
          <button className="ghost" onClick={onToggle} aria-label="Toggle before and after">
            {showBefore ? "Show after" : "Show before"}
          </button>
        )}
      </div>
    </div>
  );
}
