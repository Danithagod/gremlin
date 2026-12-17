import { randomUUID } from "node:crypto";
import type { Action, Target } from "@gremlin/core";

/** Replay, Chaos and Soak use the same recorder and step accounting as ordinary actions. */
export async function recordAction(
  ctx: {target: Target; emit(event: Record<string, unknown> & {type: string}): void},
  action: Action, surfaceId: string, stepId = "rp_" + randomUUID().slice(0, 8),
) {
  const fields = {stepId, surfaceId, actionLabel: action.label};
  // Replays (rp_) retrace a known path; chaos, exercise and soak pick steps by rule.
  ctx.emit({type: "step.started", ...fields, actor: stepId.startsWith("rp_") ? "replay" : "rules", actionId: action.id, depth: 0});
  const obs = await ctx.target.perform(action, stepId);
  ctx.emit({
    type: "step.completed", ...fields, afterSurfaceId: obs.after, durationMs: obs.durationMs,
    settleMs: obs.settleMs, interactionMs: obs.interactionMs ?? null,
    screenshotBefore: obs.evidence.find(e => e.note === "before")?.path ?? null,
    screenshotAfter: obs.evidence.find(e => e.note === "after")?.path ?? null,
  });
  return obs;
}
