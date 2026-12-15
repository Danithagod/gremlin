/** Signal clustering and deduplication (PRD 12.1, 12.3). Pure functions. */

import { createHash } from "node:crypto";
import type { Signal } from "@gremlin/core";

export interface SignalCluster {
  key: string;
  signals: Signal[];
  stepIds: string[];
  /** Sum of weights, capped at 1 per signal but summed for ordering */
  weight: number;
  primaryDetector: string;
}

/** Normalize a message so "500 at /api/cart/3" and "500 at /api/cart/7" merge. */
export function normalizeMessage(message: string): string {
  return message
    .toLowerCase()
    .replace(/https?:\/\/[^\s"']+/g, (u) => {
      try {
        const url = new URL(u);
        return `${url.origin}${url.pathname.replace(/\d+/g, ":n")}`;
      } catch {
        return u;
      }
    })
    .replace(/\d+/g, ":n")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

export function clusterKey(signal: Signal): string {
  return `${signal.detector}|${normalizeMessage(signal.message)}`;
}

/**
 * Group signals that share a step, or share a detector and a normalized message across
 * steps. Signals from the same step merge into one cluster because they usually describe
 * one event; otherwise identical detector+message merges across screens.
 */
export function clusterSignals(signals: Signal[]): SignalCluster[] {
  const byKey = new Map<string, SignalCluster>();
  const stepToKey = new Map<string, string>();

  for (const signal of signals) {
    const ownKey = clusterKey(signal);
    const stepKey = signal.stepId ? `step:${signal.stepId}` : "";
    const key = (stepKey && stepToKey.get(stepKey)) || ownKey;
    if (stepKey && !stepToKey.has(stepKey)) stepToKey.set(stepKey, key);

    const existing = byKey.get(key);
    if (existing) {
      existing.signals.push(signal);
      if (!existing.stepIds.includes(signal.stepId)) existing.stepIds.push(signal.stepId);
      existing.weight += signal.weight;
      if (signal.weight > (byKey.get(key)!.signals.find((s) => s.detector === existing.primaryDetector)?.weight ?? 0)) {
        existing.primaryDetector = signal.detector;
      }
    } else {
      byKey.set(key, {
        key,
        signals: [signal],
        stepIds: signal.stepId ? [signal.stepId] : [],
        weight: signal.weight,
        primaryDetector: signal.detector,
      });
    }
  }

  return [...byKey.values()].sort((a, b) => b.weight - a.weight);
}

/** Merge candidate findings that describe the same problem. */
export function dedupeKeyFor(category: string, title: string, detector: string): string {
  return createHash("sha1").update(`${category}|${detector}|${normalizeMessage(title)}`).digest("hex").slice(0, 12);
}
