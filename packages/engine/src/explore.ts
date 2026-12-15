/** Explore mode (PRD 9.6): walk the frontier, act, record, map. */

import { randomUUID } from "node:crypto";
import type { Action, Budgets, Observation, Signal, Surface, Target } from "@gremlin/core";
import type { StateGraph } from "./graph.js";
import { Frontier, priorityFor } from "./frontier.js";

export interface ExploreContext {
  target: Target;
  graph: StateGraph;
  budgets: Budgets;
  startedAt: number;
  shouldStop: () => boolean;
  emit(event: Record<string, unknown> & { type: string }): void;
  log(message: string): void;
  /** Start a fresh execution trail (the target was reset) */
  beginTrail(): void;
  /** Record a step performed outside the normal loop (replay steps) */
  recordStep(step: {
    stepId: string;
    surfaceId: string;
    afterSurfaceId: string;
    action: Action;
    durationMs: number;
    settleMs: number;
    interactionMs: number | null;
    signals: Observation["signals"];
  }): void;
  onStep(step: {
    stepId: string;
    surfaceId: string;
    afterSurfaceId: string;
    action: Action;
    actionLabel: string;
    durationMs: number;
    settleMs: number;
    interactionMs: number | null;
    signals: Observation["signals"];
    screenshotBefore: string;
    screenshotAfter: string;
  }): void;
}

export interface ExploreResult {
  steps: number;
  surfaces: number;
  signals: number;
  stopReason: "frontier-empty" | "step-budget" | "time-budget" | "depth-budget" | "stop-requested";
}

export async function runExplore(ctx: ExploreContext): Promise<ExploreResult> {
  const { target, graph, budgets } = ctx;
  const frontier = new Frontier();
  let steps = 0;
  let signals = 0;
  let currentSurface: Surface = await target.observe();
  graph.addNode(currentSurface, 0, urlOf(currentSurface));
  const startId = currentSurface.id;

  const enqueueFor = async (surface: Surface, depth: number) => {
    const node = graph.node(surface.id);
    const actions = await target.actions(surface);
    for (const action of actions) {
      if (graph.hasEdge(surface.id, action.id)) continue;
      frontier.push({
        surfaceId: surface.id,
        action,
        depth,
        enqueuedAt: Date.now(),
        priority: priorityFor({
          surfaceVisitCount: node?.visitCount ?? 1,
          depth,
          maxDepth: budgets.maxDepth,
          risk: action.risk,
          kind: action.kind,
          label: action.label,
        }),
      });
    }
    ctx.emit({
      type: "log",
      level: "info",
      message: `Surface ${surface.id}: ${actions.length} actions, ${frontier.size()} in the frontier`,
    });
  };

  await enqueueFor(currentSurface, 0);

  let stopReason: ExploreResult["stopReason"] = "frontier-empty";
  ctx.beginTrail();

  while (!frontier.isEmpty()) {
    if (ctx.shouldStop()) {
      stopReason = "stop-requested";
      break;
    }
    if (steps >= budgets.steps) {
      stopReason = "step-budget";
      break;
    }
    if (Date.now() - ctx.startedAt >= budgets.timeMs) {
      stopReason = "time-budget";
      break;
    }
    if (frontier.all().every((i) => i.depth >= budgets.maxDepth)) {
      stopReason = "depth-budget";
      break;
    }

    const item = frontier.pop()!;
    if (item.depth >= budgets.maxDepth) continue;

    // Getting back to the surface we want to act on (PRD 9.6).
    if (item.surfaceId !== currentSurface.id) {
      const path = graph.pathTo(item.surfaceId, startId);
      if (!path) {
        ctx.log(`No path back to ${item.surfaceId}; skipping`);
        continue;
      }
      currentSurface = await replayPath(ctx, path, currentSurface);
      if (currentSurface.id !== item.surfaceId) {
        ctx.log(`Replay to ${item.surfaceId} landed on ${currentSurface.id}; path marked stale`);
        ctx.emit({
          type: "signal.raised",
          signal: {
            id: `sig_${randomUUID().slice(0, 8)}`,
            detector: "nav.back-broken",
            category: "navigation",
            weight: 0.5,
            message: `Replaying the path to ${item.surfaceId} landed on a different screen`,
            data: { wanted: item.surfaceId, landed: currentSurface.id },
            stepId: "",
            at: Date.now() - ctx.startedAt,
          } satisfies Signal,
        });
        // The target surface is unreachable from the start; stop queueing work for it.
        const dropped = frontier.dropSurface(item.surfaceId);
        ctx.log(`Dropped ${dropped} queued action(s) for unreachable surface ${item.surfaceId}`);
        await enqueueFor(currentSurface, graph.node(currentSurface.id)?.depth ?? 1);
        continue;
      }
    }

    const stepId = `st_${String(steps + 1).padStart(3, "0")}_${randomUUID().slice(0, 4)}`;
    ctx.emit({
      type: "step.started",
      stepId,
      surfaceId: currentSurface.id,
      actionId: item.action.id,
      actionLabel: item.action.label,
      depth: item.depth,
    });

    const observation = await target.perform(item.action, stepId);
    steps++;
    signals += observation.signals.length;

    graph.addEdge({
      from: item.surfaceId,
      actionId: item.action.id,
      actionLabel: item.action.label,
      to: observation.after,
      stepId,
      action: item.action,
    });
    const afterSurface = await target.observe();
    const node = graph.addNode(afterSurface, Math.min(item.depth + 1, budgets.maxDepth), urlOf(afterSurface));
    currentSurface = afterSurface;

    const before = `steps/${stepId}/before.png`;
    const after = `steps/${stepId}/after.png`;
    ctx.emit({
      type: "step.completed",
      stepId,
      surfaceId: item.surfaceId,
      afterSurfaceId: observation.after,
      actionLabel: item.action.label,
      durationMs: observation.durationMs,
      settleMs: observation.settleMs,
      interactionMs: observation.interactionMs ?? null,
      screenshotBefore: before,
      screenshotAfter: after,
    });
    ctx.onStep({
      stepId,
      surfaceId: item.surfaceId,
      afterSurfaceId: observation.after,
      action: item.action,
      actionLabel: item.action.label,
      durationMs: observation.durationMs,
      settleMs: observation.settleMs,
      interactionMs: observation.interactionMs ?? null,
      signals: observation.signals,
      screenshotBefore: before,
      screenshotAfter: after,
    });
    ctx.recordStep({
      stepId,
      surfaceId: item.surfaceId,
      afterSurfaceId: observation.after,
      action: item.action,
      durationMs: observation.durationMs,
      settleMs: observation.settleMs,
      interactionMs: observation.interactionMs ?? null,
      signals: observation.signals,
    });
    ctx.emit({
      type: "budget.updated",
      budgets,
      used: { steps, timeMs: Date.now() - ctx.startedAt, modelCalls: 0 },
    });

    await enqueueFor(afterSurface, node.depth);
  }

  return { steps, surfaces: graph.nodesList().length, signals, stopReason };
}

async function replayPath(ctx: ExploreContext, path: import("./graph.js").GraphEdge[], from: Surface): Promise<Surface> {
  const { target } = ctx;
  ctx.log(`Resetting and replaying ${path.length} step(s) to reach a known surface`);
  ctx.beginTrail();
  await target.reset();
  let current = await target.observe();
  for (const edge of path) {
    if (!edge.action) {
      edge.stale = true;
      break;
    }
    const obs = await target.perform(edge.action, `rp_${randomUUID().slice(0, 6)}`);
    ctx.recordStep({
      stepId: obs.stepId,
      surfaceId: edge.from,
      afterSurfaceId: obs.after,
      action: edge.action,
      durationMs: obs.durationMs,
      settleMs: obs.settleMs,
      interactionMs: obs.interactionMs ?? null,
      signals: obs.signals,
    });
    current = await target.observe();
    if (obs.after !== edge.to) {
      edge.stale = true;
      ctx.log(`Edge ${edge.from} -[${edge.actionLabel}]-> ${edge.to} is stale`);
      break;
    }
  }
  return current;
}

function urlOf(surface: Surface): string {
  const p = surface.payload as { url?: string } | undefined;
  return p?.url ?? "";
}

/** Actions that were deliberately not exercised, for the report (PRD 9.4). */
export function unexercisedActions(target: Target, surface: Surface): Promise<Action[]> {
  return target.actions(surface).then((all) => all.filter((a) => a.risk === "destructive" || a.risk === "external"));
}
