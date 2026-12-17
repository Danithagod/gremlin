/** Signal clustering and deduplication (PRD 12.1, 12.3). Pure functions. */

import { createHash } from "node:crypto";
import { isScreenLevel, type Signal } from "@gremlin/core";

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
  // One property is one claim: its violations form one cluster, never merged with others.
  const propertyId = (signal.data as { propertyId?: string } | null)?.propertyId;
  if (signal.detector.startsWith("spec.") && propertyId) return `${signal.detector}|${propertyId}`;
  // One accessibility rule on one element is one cluster, whichever checker reported it
  // (axe and the name check cut the HTML differently) and whatever state it was in
  // (aria-checked="true" on one page, "false" on the next).
  const a11y = signal.detector === "a11y.violation" ? (signal.data as { id?: string; sample?: string } | null) : null;
  if (a11y?.id && a11y.sample) return `${signal.detector}|${a11y.id}|${elementIdentity(a11y.sample)}`;
  return `${signal.detector}|${normalizeMessage(signal.message)}`;
}

/**
 * A stable identity for an element from the start of its HTML: tag, role and the first
 * three class names (state attributes and truncated tails left out), or its text when it
 * has no class.
 */
export function elementIdentity(html: string): string {
  const tag = /^<([a-z][\w-]*)/i.exec(html)?.[1]?.toLowerCase() ?? "";
  const role = /\srole="([^"]*)"/i.exec(html)?.[1] ?? "";
  const classes = (/\sclass="([^"]*)/i.exec(html)?.[1] ?? "")
    .split(/\s+/)
    .filter((c) => c && !c.includes("..."))
    .slice(0, 3)
    .join(" ");
  const text = classes ? "" : (/>([^<]{1,60})</.exec(html)?.[1] ?? "").trim().toLowerCase();
  return `${tag}|${role}|${classes}|${text}`;
}

/**
 * Group signals by detector and a normalized message across steps (the same exception
 * thrown from five screens is one cluster). Two clusters that each occurred on only the
 * same single step are then merged, so one event with two symptoms stays one finding
 * without stealing a symptom that also occurs on other steps (e.g. a broken image that
 * shows up on every screen). Screen-level findings (isScreenLevel) never merge.
 */
export function clusterSignals(signals: Signal[]): SignalCluster[] {
  const byKey = new Map<string, SignalCluster>();

  for (const signal of signals) {
    const key = clusterKey(signal);
    const existing = byKey.get(key);
    if (existing) {
      existing.signals.push(signal);
      if (signal.stepId && !existing.stepIds.includes(signal.stepId)) existing.stepIds.push(signal.stepId);
      existing.weight += signal.weight;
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

  // Merge clusters that occurred on exactly the same set of steps (one event with
  // several detectors, e.g. perf.slow-interaction + perf.long-task on the same clicks).
  const bySteps = new Map<string, SignalCluster>();
  for (const cluster of [...byKey.values()]) {
    // An agent's flag is its own claim with its own check: never merged with detector signals.
    if (!cluster.stepIds.length || cluster.primaryDetector.startsWith("spec.") || cluster.primaryDetector === "agent.flagged" || isScreenLevel(cluster.primaryDetector)) continue;
    const key = [...cluster.stepIds].sort().join("|");
    const host = bySteps.get(key);
    if (!host) {
      bySteps.set(key, cluster);
      continue;
    }
    host.signals.push(...cluster.signals);
    host.weight += cluster.weight;
    byKey.delete(cluster.key);
  }

  return [...byKey.values()].sort((a, b) => b.weight - a.weight);
}

/** Merge candidate findings that describe the same problem. */
export function dedupeKeyFor(category: string, title: string, detector: string): string {
  return createHash("sha1").update(`${category}|${detector}|${normalizeMessage(title)}`).digest("hex").slice(0, 12);
}
