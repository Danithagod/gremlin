/**
 * Soak mode (PRD 9.8): repeat loops found in the state graph and look for drift in heap,
 * DOM size, listener count and interaction latency. Pure analysis helpers are exported so
 * they can be unit tested.
 */

import { randomUUID } from "node:crypto";
import type { Signal, Surface, Target } from "@gremlin/core";
import type { StateGraph } from "./graph.js";
import type { StepLog } from "./steps.js";

export interface Loop {
  id: string;
  surfaceId: string;
  edges: { from: string; actionId: string; actionLabel: string; to: string }[];
  actions: unknown[]; // full actions, kept for replay and repro generation
  length: number;
}

/** Least-squares fit of y over x, returning slope, intercept and R². */
export function fitLine(values: number[]): { slope: number; intercept: number; r2: number } {
  const n = values.length;
  if (n < 3) return { slope: 0, intercept: values[0] ?? 0, r2: 0 };
  const xs = values.map((_, i) => i);
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = values.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i]! - meanX) * (values[i]! - meanY);
    den += (xs[i]! - meanX) ** 2;
  }
  const slope = den === 0 ? 0 : num / den;
  const intercept = meanY - slope * meanX;
  let ssTot = 0;
  let ssRes = 0;
  for (let i = 0; i < n; i++) {
    const predicted = intercept + slope * xs[i]!;
    ssTot += (values[i]! - meanY) ** 2;
    ssRes += (values[i]! - predicted) ** 2;
  }
  const r2 = ssTot === 0 ? 0 : 1 - ssRes / ssTot;
  return { slope, intercept, r2 };
}

export interface DriftVerdict {
  metric: string;
  grewPercent: number;
  slope: number;
  r2: number;
  drifted: boolean;
}

/**
 * A metric drifted when it trends upward, the fit is good, and total growth clears the
 * threshold. Thresholds: 20% for heap and DOM nodes, 20% for listeners, 50% for latency.
 */
export function detectDrift(metric: string, values: number[], thresholdPercent: number): DriftVerdict {
  const first = values[0] ?? 0;
  const last = values[values.length - 1] ?? 0;
  const grewPercent = first === 0 ? (last > 0 ? 100 : 0) : ((last - first) / first) * 100;
  const { slope, r2 } = fitLine(values);
  const drifted = slope > 0 && r2 > 0.8 && grewPercent >= thresholdPercent;
  return { metric, grewPercent: Number(grewPercent.toFixed(1)), slope: Number(slope.toFixed(4)), r2: Number(r2.toFixed(2)), drifted };
}

export interface SoakOptions {
  graph: StateGraph;
  steps: StepLog;
  target: Target;
  startSurfaceId: string;
  repetitions: number;
  maxLoops: number;
  emit(event: Record<string, unknown> & { type: string }): void;
  log(message: string): void;
  /** Milliseconds since run start, for signal timestamps */
  elapsed(): number;
}

export interface SoakResult {
  loops: number;
  signals: Signal[];
  samples: { loopId: string; iteration: number; metrics: Record<string, number> }[];
  /** The loops that were actually run, for repro generation */
  loopList: Loop[];
}

/** Find cycles of length 2..4 that return to their starting surface. */
export function findLoops(graph: StateGraph, maxLoops: number): Loop[] {
  const loops: Loop[] = [];
  const seen = new Set<string>();
  const nodes = graph.nodesList();

  const walk = (startId: string, current: string, path: { from: string; actionId: string; actionLabel: string; to: string }[], actions: unknown[]) => {
    if (path.length > 4) return;
    for (const edge of graph.edgesFrom(current)) {
      if (!edge.action) continue;
      if (edge.to === startId && path.length >= 1) {
        const full = [...path, { from: edge.from, actionId: edge.actionId, actionLabel: edge.actionLabel, to: edge.to }];
        const acts = [...actions, edge.action];
        if (full.length < 2) continue;
        const key = full.map((e) => `${e.from}>${e.actionId}`).join("|");
        if (!seen.has(key)) {
          seen.add(key);
          loops.push({ id: `loop${loops.length + 1}`, surfaceId: startId, edges: full, actions: acts, length: full.length });
        }
        continue;
      }
      if (fullVisited(path, edge.to)) continue;
      walk(startId, edge.to, [...path, { from: edge.from, actionId: edge.actionId, actionLabel: edge.actionLabel, to: edge.to }], [...actions, edge.action]);
    }
  };

  const fullVisited = (path: { to: string }[], next: string) => path.some((e) => e.to === next);

  for (const node of nodes) {
    walk(node.id, node.id, [], []);
    if (loops.length >= maxLoops * 4) break;
  }
  // Prefer loops that open and close something (dialogs, menus): that is where leaks
  // live, and the PRD's examples are exactly "open and close a dialog".
  const score = (loop: Loop): number => {
    const labels = loop.edges.map((e) => e.actionLabel).join(" ");
    let s = 0;
    if (/close|escape|dismiss|cancel/i.test(labels)) s += 100;
    if (/view details|open|show|add to cart|filter|sort/i.test(labels)) s += 40;
    if (labels.includes("Reload") || labels.includes("external")) s -= 100;
    return s;
  };
  loops.sort((a, b) => score(b) - score(a));
  return loops.slice(0, maxLoops);
}

export async function runSoak(opts: SoakOptions): Promise<SoakResult> {
  const { graph, target, emit } = opts;
  const loops = findLoops(graph, opts.maxLoops);
  const signals: Signal[] = [];
  const samples: SoakResult["samples"] = [];
  const targetWithMetrics = target as unknown as { sampleMetrics?: () => Promise<Record<string, number>> };

  opts.log(`Soak: found ${loops.length} loop(s) to repeat ${opts.repetitions} times`);

  for (const loop of loops) {
    const path = graph.pathTo(loop.surfaceId);
    if (!path) continue;
    await target.reset();
    for (const edge of path) {
      if (edge.action) await target.perform(edge.action);
    }
    let current: Surface = await target.observe();
    if (current.id !== loop.surfaceId) {
      opts.log(`Soak: could not reach ${loop.surfaceId} for ${loop.id}; skipping`);
      continue;
    }

    const series: Record<string, number[]> = { heapMB: [], domNodes: [], listeners: [], latencyMs: [] };
    for (let i = 0; i < opts.repetitions; i++) {
      const t0 = Date.now();
      for (const action of loop.actions) {
        await target.perform(action as never);
      }
      const latency = Date.now() - t0;
      const metrics = targetWithMetrics.sampleMetrics ? await targetWithMetrics.sampleMetrics() : { heapMB: 0, domNodes: 0, listeners: 0, layoutCount: 0 };
      const sample = { ...metrics, latencyMs: latency };
      samples.push({ loopId: loop.id, iteration: i + 1, metrics: sample });
      for (const [k, v] of Object.entries(sample)) (series[k] ??= []).push(v);
      emit({ type: "metric.sampled", loopId: loop.id, iteration: i + 1, metrics: sample });
    }

    // layoutCount is a cumulative browser counter (every layout since load), so it always
    // grows and says nothing about degradation. Only the four real series are tested.
    const thresholds: Record<string, number> = { heapMB: 20, domNodes: 20, listeners: 20, latencyMs: 50 };
    const detectors: Record<string, string> = {
      heapMB: "soak.heap",
      domNodes: "soak.dom",
      listeners: "soak.listeners",
      latencyMs: "soak.latency",
    };
    for (const [metric, values] of Object.entries(series)) {
      if (!values.length || !(metric in thresholds)) continue;
      const verdict = detectDrift(metric, values, thresholds[metric] ?? 20);
      if (!verdict.drifted) continue;
      const signal: Signal = {
        id: `sig_${randomUUID().slice(0, 8)}`,
        detector: detectors[metric] ?? `soak.${metric}`,
        category: "degradation",
        weight: 0.7,
        message: `${metric} grew ${verdict.grewPercent}% over ${values.length} repetitions of a ${loop.length}-step loop`,
        data: { loop: loop.id, ...verdict, surfaceId: loop.surfaceId },
        stepId: `soak_${loop.id}`,
        at: opts.elapsed(),
      };
      signals.push(signal);
      emit({ type: "signal.raised", signal });
      opts.log(`Soak: ${signal.message}`);
    }
  }

  return { loops: loops.length, signals, samples, loopList: loops };
}
