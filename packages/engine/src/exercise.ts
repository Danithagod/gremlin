/**
 * Contract exercise (PRD v2 §10A.6): every active contract is tried at least twice, from
 * different states, so a property that explore triggered once (or never) gets a real
 * chance to fail. Knows nothing about any app: the states come from the recorded trail
 * (replayed), from a sibling copy of each state-building action in it (the next item of
 * the same list), and from a second value for numeric fills.
 */

import { randomUUID } from "node:crypto";
import type { Action, Observation, Signal, Surface, Target } from "@gremlin/core";
import { pathMatches, scopePathOf, type Property } from "@gremlin/core";
import type { StateGraph } from "./graph.js";
import { buildsState, type StepLog, type StepRecord } from "./steps.js";
import { recordAction } from "./record-action.js";
import type { Oracle } from "./oracle.js";
import { scopeOfPage } from "./declared.js";

export interface ExerciseOptions {
  target: Target;
  graph: StateGraph;
  steps: StepLog;
  oracle: Oracle;
  deadlineAt: number;
  shouldStop(): boolean;
  emit(event: Record<string, unknown> & { type: string }): void;
  log(message: string): void;
  beginTrail(): void;
  recordStep(obs: Observation, action: Action, surfaceId: string): void;
}

export interface ExerciseResult {
  /** Detector signals raised during exercise steps (property violations go through the oracle) */
  signals: Signal[];
  contracts: number;
  runs: number;
  steps: number;
}

/** Tries per contract, whether or not they reached a defined result. */
const MAX_TRIES = 3;

export async function runExercise(opts: ExerciseOptions): Promise<ExerciseResult> {
  const { target, graph, steps, oracle } = opts;
  const checker = oracle.checker;
  const inTime = () => !opts.shouldStop() && Date.now() < opts.deadlineAt;
  const tries = new Map<string, number>();
  /** Screens already visited for a never-triggered property */
  const triedNodes = new Map<string, Set<string>>();
  let runs = 0;
  let performed = 0;
  const signals: Signal[] = [];

  // Let specifications that are still being written land first (bounded).
  await oracle.drain(Math.min(opts.deadlineAt, Date.now() + 8000));

  const pathOf = (surfaceId: string) => scopePathOf(graph.node(surfaceId)?.url ?? "");

  const perform = async (action: Action, surfaceId: string): Promise<Observation | null> => {
    if (!inTime()) return null;
    const obs = await recordAction(opts, action, surfaceId, `ex_${String(++performed).padStart(3, "0")}_${randomUUID().slice(0, 4)}`);
    opts.recordStep(obs, action, surfaceId);
    signals.push(...obs.signals);
    return obs;
  };

  const restart = async () => {
    opts.beginTrail();
    await target.reset();
  };

  // Declared claims not placed yet: go to screens of their page on purpose (up to two each),
  // or open the page directly when it is a plain path, and offer them there.
  const visits = new Map<string, Set<string>>();
  for (;;) {
    if (!inTime()) break;
    const pending = oracle.pendingDeclared?.() ?? [];
    let visit: { claimId: string; nodeId: string; url: string } | null = null;
    for (const claim of pending) {
      const done = visits.get(claim.id) ?? new Set<string>();
      visits.set(claim.id, done);
      if (done.size >= 2) continue;
      const scope = scopeOfPage(claim.page);
      const node = graph.nodesList().find((n) => !done.has(n.id) && pathMatches(scope, scopePathOf(n.url)) && graph.pathTo(n.id));
      if (node) visit = { claimId: claim.id, nodeId: node.id, url: node.url };
      else if (!scope.includes(":") && !done.has(`goto:${scope}`)) visit = { claimId: claim.id, nodeId: `goto:${scope}`, url: scope };
      if (visit) break;
    }
    if (!visit) break;
    visits.get(visit.claimId)!.add(visit.nodeId);
    await restart();
    const edges = visit.nodeId.startsWith("goto:") ? [] : graph.pathTo(visit.nodeId) ?? [];
    for (const edge of edges) {
      if (!edge.action || !inTime()) break;
      await perform(edge.action, edge.from);
    }
    if (!edges.length) {
      let where = visit.url;
      try {
        const u = new URL(visit.url, "http://x.invalid");
        where = `${u.pathname}${u.search}`;
      } catch { /* keep as written */ }
      await perform(
        { id: `goto|${where}`, kind: "navigate", label: `Open ${where}`, risk: "safe", payload: { locator: { strategy: "css", css: "body" }, key: "goto", url: where } },
        visit.nodeId.startsWith("goto:") ? "s1" : visit.nodeId,
      );
    }
    if (!inTime()) break;
    const here = await target.observe();
    const labels = (await target.actions(here)).map((a) => a.label);
    await oracle.placeHere?.(labels, Math.min(opts.deadlineAt, Date.now() + 25_000));
    opts.log(`Exercise: offered declared ${visit.claimId} to ${here.id}`);
  }

  for (;;) {
    if (!inTime()) break;
    const due = checker
      .active()
      .filter((p) => p.kind !== "invariant" && checker.statsOf(p.id).checked < 2 && (tries.get(p.id) ?? 0) < MAX_TRIES)
      // The developer's own claims first, then the least exercised.
      .sort((a, b) => Number(b.source === "declared") - Number(a.source === "declared") || checker.statsOf(a.id).checked - checker.statsOf(b.id).checked || (tries.get(a.id) ?? 0) - (tries.get(b.id) ?? 0));
    const p = due[0];
    if (!p) break;
    const attempt = tries.get(p.id) ?? 0;
    tries.set(p.id, attempt + 1);
    runs++;

    // The most recent recorded use of the trigger on the property's screen.
    const previous = [...steps.all()]
      .reverse()
      .find((s) => !s.stepId.startsWith("rp_") && pathMatches(p.scopePath, pathOf(s.surfaceId)) && checker.contractsFor(p.scopePath, s.action.label).some((c) => c.id === p.id));

    if (previous) {
      const lead = steps.trailTo(previous.stepId).slice(0, -1);
      // Vary the state on every attempt after the first: a sibling of each state-building
      // action (one more item of the same list), and a different number for numeric fills.
      // The recorded trail already produced one state for this trigger; start varied.
      const vary = true;
      await restart();
      let ok = true;
      for (const s of lead) {
        if (!inTime()) break;
        const obs = await perform(s.action, s.surfaceId);
        if (!obs) { ok = false; break; }
        if (vary && buildsState(s)) {
          const sibling = siblingOf(s.action);
          if (sibling) await perform(sibling, s.surfaceId);
        }
      }
      if (!ok || !inTime()) break;
      const trigger = vary ? varied(previous.action) : previous.action;
      await perform(trigger, previous.surfaceId);
      opts.log(`Exercise ${p.id} (${p.kind}): ${trigger.label}${vary ? " from a varied state" : ""}`);
      continue;
    }

    // Never triggered: go to a screen of that path that offers a matching control. The
    // screen the property was written on comes first; a screen whose recorded controls
    // have no match, or that was already tried for this property, is skipped, so a
    // contract with no reachable trigger costs nothing instead of a replay per attempt.
    const offers = (n: { id: string; controls?: string[]; url: string }) =>
      !n.controls || n.controls.some((label) => checker.contractsFor(scopePathOf(n.url), label).some((c) => c.id === p.id));
    const triedHere = triedNodes.get(p.id) ?? new Set<string>();
    triedNodes.set(p.id, triedHere);
    const node = graph
      .nodesList()
      .filter((n) => !triedHere.has(n.id) && pathMatches(p.scopePath, scopePathOf(n.url)) && offers(n) && graph.pathTo(n.id))
      .sort((a, b) => Number(b.id === p.surfaceId) - Number(a.id === p.surfaceId))[0];
    if (!node) {
      tries.set(p.id, MAX_TRIES);
      opts.log(`Exercise ${p.id}: no screen offers a control that matches its trigger`);
      continue;
    }
    triedHere.add(node.id);
    await restart();
    let surface: Surface | null = null;
    for (const edge of graph.pathTo(node.id) ?? []) {
      if (!edge.action || !inTime()) break;
      await perform(edge.action, edge.from);
    }
    if (!inTime()) break;
    surface = await target.observe();
    const candidates = await target.actions(surface);
    const action = candidates.find((a) => checker.contractsFor(scopePathOf(node.url), a.label).some((c) => c.id === p.id));
    if (!action) {
      opts.log(`Exercise ${p.id}: no control on ${node.id} matches its trigger`);
      continue;
    }
    await perform(action, surface.id);
    opts.log(`Exercise ${p.id} (${p.kind}): ${action.label}`);
  }

  return { signals, contracts: tries.size, runs, steps: performed };
}

/** The same control one item further down its list (role + name, next index). */
export function siblingOf(action: Action): Action | null {
  const payload = action.payload as { locator?: { strategy?: string; index?: number } } | null;
  const locator = payload?.locator;
  if (!locator || locator.strategy !== "role") return null;
  return {
    ...action,
    id: `${action.id}~n`,
    payload: { ...(payload as object), locator: { ...locator, index: Number(locator.index ?? 0) + 1 } },
  };
}

/** A numeric fill with a different small value (2, or 1 when it was already 2). */
export function varied(action: Action): Action {
  const payload = action.payload as { value?: string; field?: { name?: string; role?: string; inputType?: string } } | null;
  const numeric = payload?.field && (payload.field.role === "spinbutton" || payload.field.inputType === "number");
  if (action.kind !== "fill" || !numeric) return action;
  const value = payload!.value === "2" ? "1" : "2";
  const name = payload!.field!.name ?? "";
  return { ...action, id: `${action.id}~${value}`, label: `Fill "${name}" with ${value}`, payload: { ...(payload as object), value } };
}

export type { Property, StepRecord };
