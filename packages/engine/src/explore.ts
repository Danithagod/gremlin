/** Explore mode (PRD 9.6): walk the frontier, act, record, map. */

import { recordAction } from "./record-action.js";
import { randomUUID } from "node:crypto";
import type { Brain } from "@gremlin/brain";
import type { Action, Budgets, Observation, Signal, Surface, Target } from "@gremlin/core";
import type { StateGraph } from "./graph.js";
import { Frontier, controlKey, priorityFor } from "./frontier.js";
import { PathTemplates } from "@gremlin/core";
import { guideSurface, guidedActions, type Guidance } from "./guidance.js";

export interface ExploreContext {
  brain?: Brain;
  allowDestructive?: boolean;
  target: Target;
  graph: StateGraph;
  budgets: Budgets;
  startedAt: number;
  /** Optional phase deadline (ms since epoch) so later phases keep part of the run budget */
  deadlineAt?: number;
  shouldStop: () => boolean;
  emit(event: Record<string, unknown> & { type: string }): void;
  log(message: string): void;
  /** Extra priority from the property checker (PRD v2 §10A.6), given the screen URL */
  searchBonus?: (url: string, action: Action) => number;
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
    writes?: Observation["writes"];
    failed?: boolean;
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
  // Links into one URL template (/product/:slug) count as one control for novelty: after
  // two instances, the rest of a thirty-item list is not worth thirty steps.
  const templates = new PathTemplates();
  const frontier = new Frontier((action) => {
    const link = (action.payload as { linkPath?: string } | null)?.linkPath;
    return link && templates.isTemplated(link) ? `${action.kind}|link|${templates.templateOf(link)}` : controlKey(action);
  });
  let steps = 0;
  let signals = 0;
  let currentSurface: Surface = await target.observe();
  graph.addNode(currentSurface, 0, urlOf(currentSurface));
  const startId = currentSurface.id;
  const deadline = ctx.deadlineAt ?? ctx.startedAt + budgets.timeMs;
  const guidance = new Map<string, Guidance>();

  const enqueueFor = async (surface: Surface, depth: number): Promise<Action[]> => {
    if (ctx.shouldStop() || steps >= budgets.steps || Date.now() >= deadline) return [];
    const node = graph.node(surface.id);
    const candidates = await target.actions(surface);
    for (const a of candidates) {
      const link = (a.payload as { linkPath?: string } | null)?.linkPath;
      if (link) templates.observe(link);
    }
    if (node) node.controls = candidates.map((a) => a.label).slice(0, 40);
    const cached = guidance.get(surface.id);
    if (cached) return queue(surface, candidates, cached, depth, false);
    // Guidance never blocks exploration: queue the actions with code defaults now, and
    // apply the model's labels, risk calls and form values when they arrive (in place).
    const defaults: Guidance = { label: surface.label || surface.id, choices: new Map(), values: new Map() };
    guidance.set(surface.id, defaults);
    if (!pendingGuidance.has(surface.id)) {
      const job = guideSurface(surface, candidates, ctx.brain, Math.min(deadline, Date.now() + 20_000))
        .then((advice) => {
          guidance.set(surface.id, advice);
          const n = graph.node(surface.id);
          if (n) n.label = advice.label;
          if (!ctx.shouldStop() && Date.now() < deadline) queue(surface, candidates, advice, depth, true);
        })
        .catch(() => undefined);
      pendingGuidance.set(surface.id, job);
    }
    return queue(surface, candidates, defaults, depth, false);
  };

  const pendingGuidance = new Map<string, Promise<void>>();
  const queue = (surface: Surface, candidates: Action[], advice: Guidance, depth: number, report: boolean): Action[] => {
    const node = graph.node(surface.id);
    const actions = candidates.flatMap((action) => guidedActions(action, advice)).filter((action) => {
      if (action.risk === "safe" || (action.risk === "destructive" && ctx.allowDestructive)) return true;
      if (report) ctx.emit({ type: "action.skipped", surfaceId: surface.id, label: action.label, reason: action.risk });
      return false;
    });
    for (const action of actions) {
      if (graph.hasEdge(surface.id, action.id)) continue;
      frontier.upsert({
        surfaceId: surface.id,
        action,
        depth,
        enqueuedAt: Date.now(),
        priority: priorityFor({
          surfaceVisitCount: node?.visitCount ?? 1,
          depth,
          maxDepth: budgets.maxDepth,
          risk: action.risk,
          brainBoost: ((advice.choices.get(action.id)?.interest ?? 50) - 50) / 2,
          kind: action.kind,
          label: action.label,
          submit: Boolean((action.payload as { submit?: boolean } | null)?.submit),
          inNav: Boolean((action.payload as { inNav?: boolean } | null)?.inNav),
        }),
      });
    }
    ctx.emit({
      type: "log",
      level: "info",
      message: `Surface ${surface.id}: ${actions.length} actions, ${frontier.size()} in the frontier`,
    });
    return actions;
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
    if (Date.now() >= deadline) {
      stopReason = "time-budget";
      break;
    }
    if (frontier.all().every((i) => i.depth >= budgets.maxDepth)) {
      stopReason = "depth-budget";
      break;
    }

    // Coverage first: a link to a page type no screen has shown yet outranks more of the
    // same screen (PRD 9.6); the oracle adds its counterexample-search bonus (v2 §10A.6).
    const visited = new Set(graph.nodesList().map((n) => templates.templateOf(n.url)));
    const item = frontier.pop(currentSurface.id, (i) => {
      const p = i.action.payload as { linkPath?: string; opens?: boolean } | null;
      // A collapsed control that opens a dialog or menu (a cart drawer, an account menu)
      // reveals UI no screen has shown yet, like a link to an unvisited page type.
      const fresh = (p?.linkPath && !visited.has(templates.templateOf(p.linkPath))) ||
        (p?.opens && !frontier.tried(i.action)) ? 60 : 0;
      return fresh + (ctx.searchBonus?.(graph.node(i.surfaceId)?.url ?? "", i.action) ?? 0);
    })!;
    if (item.depth >= budgets.maxDepth) continue;

    // Getting back to the surface we want to act on (PRD 9.6).
    if (item.surfaceId !== currentSurface.id) {
      const path = graph.pathTo(item.surfaceId, startId);
      if (!path) {
        // Unreachable from the start surface: stop queueing work for it instead of
        // logging once per queued action.
        const dropped = frontier.dropSurface(item.surfaceId);
        ctx.log(`No path back to ${item.surfaceId}; dropped ${dropped} queued action(s)`);
        continue;
      }
      currentSurface = await replayPath(ctx, path, currentSurface);
      if (ctx.shouldStop() || Date.now() >= deadline) {
        stopReason = ctx.shouldStop() ? "stop-requested" : "time-budget";
        break;
      }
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
      // Who chose this step: the explore frontier's rules, not a model.
      actor: "rules",
      stepId,
      surfaceId: currentSurface.id,
      actionId: item.action.id,
      actionLabel: item.action.label,
      depth: item.depth,
    });

    const observation = await target.perform(item.action, stepId);
    frontier.markTried(item.action);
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
      writes: observation.writes,
      failed: Boolean(observation.actionError),
    });
    ctx.emit({
      type: "budget.updated",
      budgets,
      used: { steps, timeMs: Date.now() - ctx.startedAt, modelCalls: ctx.brain?.budget().used ?? 0 },
    });

    const available = await enqueueFor(afterSurface, node.depth);

    // Filling a field often leaves the screen fingerprint unchanged, so the button that
    // consumes it (Apply, Submit, Search) looks "already tried". Re-queue those follow-up
    // controls with a boost so a filled filter or form actually gets submitted.
    if ((item.action.kind === "fill" || item.action.kind === "select") && observation.after === item.surfaceId) {
      // Consumers are form submits, plus the next two buttons after the field in document
      // order (an "apply" button beside a filter), never site navigation. Structural, so
      // no app's wording is built in.
      type ClickPayload = { submit?: boolean; inNav?: boolean; elementRole?: string; locator?: unknown };
      const p = (a: Action) => (a.payload ?? {}) as ClickPayload;
      const locKey = (a: Action) => JSON.stringify(p(a).locator ?? null);
      const at = available.findIndex((a) => a.kind === item.action.kind && locKey(a) === locKey(item.action));
      const submits = available.filter((a) => a.kind === "click" && p(a).submit);
      const nearby = (at >= 0 ? available.slice(at + 1) : [])
        .filter((a) => a.kind === "click" && p(a).elementRole === "button" && !p(a).inNav && !p(a).submit)
        .slice(0, 2);
      const followUps = [...submits, ...nearby];
      for (const action of followUps) {
        frontier.push({
          surfaceId: afterSurface.id,
          action,
          depth: node.depth,
          enqueuedAt: Date.now(),
          // Run the consuming control right after the input, before another action can
          // re-render the form and wipe the value that was just typed.
          priority: 5000,
        });
      }
    }
  }

  if (ctx.shouldStop()) stopReason = "stop-requested";
  else if (steps >= budgets.steps) stopReason = "step-budget";
  else if (Date.now() >= deadline) stopReason = "time-budget";
  return { steps, surfaces: graph.nodesList().length, signals, stopReason };
}

async function replayPath(ctx: ExploreContext, path: import("./graph.js").GraphEdge[], from: Surface): Promise<Surface> {
  const { target } = ctx;
  ctx.beginTrail();
  await target.reset();
  let current = await target.observe();
  // Most screens of a web app have their own URL: try opening it directly (one step), and
  // keep the result only if it is the same screen (same fingerprint). A screen that needs
  // state the URL does not carry (a filled cart, an open dialog) fails the check and is
  // replayed click by click as before.
  const wanted = path[path.length - 1]?.to;
  const url = wanted ? ctx.graph.node(wanted)?.url : undefined;
  if (path.length >= 2 && url && wanted !== current.id) {
    let u: URL | null = null;
    try { u = new URL(url); } catch { u = null; }
    if (u) {
      // A hash route is part of the address (Port, 19 Dec: /#/work/one opened as /).
      const where = `${u.pathname}${u.search}${/^#!?\//.test(u.hash) ? u.hash : ""}`;
      const action: Action = {
        id: `goto|${where}`, kind: "navigate", label: `Open ${where}`, risk: "safe",
        payload: { locator: { strategy: "css", css: "body" }, key: "goto", url: where },
      };
      const obs = await recordAction(ctx, action, current.id);
      if (obs.after === wanted) {
        ctx.recordStep({
          stepId: obs.stepId, surfaceId: current.id, afterSurfaceId: obs.after, action, durationMs: obs.durationMs,
          settleMs: obs.settleMs, interactionMs: obs.interactionMs ?? null, signals: obs.signals, writes: obs.writes,
        });
        ctx.log(`Opened ${where} directly instead of replaying ${path.length} step(s)`);
        return target.observe();
      }
      ctx.beginTrail();
      await target.reset();
      current = await target.observe();
    }
  }
  ctx.log(`Resetting and replaying ${path.length} step(s) to reach a known surface`);
  for (const edge of path) {
    if (ctx.shouldStop() || Date.now() >= (ctx.deadlineAt ?? ctx.startedAt + ctx.budgets.timeMs)) break;
    if (!edge.action) {
      edge.stale = true;
      break;
    }
    const obs = await recordAction(ctx, edge.action, edge.from);
    ctx.recordStep({
      stepId: obs.stepId,
      surfaceId: edge.from,
      afterSurfaceId: obs.after,
      action: edge.action,
      durationMs: obs.durationMs,
      settleMs: obs.settleMs,
      interactionMs: obs.interactionMs ?? null,
      signals: obs.signals,
      writes: obs.writes,
      failed: Boolean(obs.actionError),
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
