/** The explore frontier: a priority queue of (surface, action) pairs (PRD 9.6). */

import type { Action } from "@gremlin/core";

export interface FrontierItem {
  surfaceId: string;
  action: Action;
  depth: number;
  /** Higher runs first */
  priority: number;
  enqueuedAt: number;
}

/** Same control irrespective of its position in a repeated list: kind + role + name. */
export function controlKey(action: Action): string {
  const locator = (action.payload as { locator?: { role?: string; name?: string; css?: string } } | null)?.locator;
  // Counts in names ("Cart, 3 items", "Saved (4)") change with state; the control is the same.
  return `${action.kind}|${locator?.role ?? ""}|${(locator?.name ?? action.label).toLowerCase().replace(/\d+/g, "#")}`;
}

/** Position of a control among identical copies (the nth "View details"), if it has one. */
function rowIndex(action: Action): number | undefined {
  const index = (action.payload as { locator?: { index?: number } } | null)?.locator?.index;
  return typeof index === "number" ? index : undefined;
}

/** Distinct copies of one repeated control explored at full priority before novelty decays. */
export const SAMPLED_COPIES = 3;

/** Actions taken on one screen before other screens compete on equal terms. */
export const STAY_ACTIONS = 8;

export class Frontier {
  /** Optional key that groups equivalent controls (e.g. links into one URL template). */
  constructor(private keyOf: (action: Action) => string = controlKey) {}
  private items: FrontierItem[] = [];
  private queued = new Set<string>();
  /** Actions popped per surface: the stay-on-this-screen bonus ends after STAY_ACTIONS */
  private poppedOn = new Map<string, number>();
  /** Action ids performed anywhere in the run, and how often each control key was tried */
  private triedIds = new Set<string>();
  /** Per control key: the distinct action ids tried, and their row positions */
  private triedKeys = new Map<string, Set<string>>();
  private triedRows = new Map<string, number[]>();

  /**
   * Record a performed action. Global novelty (a crawler rule, not an app rule): an action
   * already performed on another screen, or a control repeated down a list whose first
   * SAMPLED_COPIES distinct copies were tried, is worth less than something never tried.
   * Clicking the same copy again (a replay, another filter state) does not count twice.
   */
  markTried(action: Action): void {
    this.triedIds.add(action.id);
    const key = this.keyOf(action);
    const ids = this.triedKeys.get(key) ?? new Set<string>();
    if (!ids.has(action.id)) {
      const row = rowIndex(action);
      if (row !== undefined) this.triedRows.set(key, [...(this.triedRows.get(key) ?? []), row]);
    }
    ids.add(action.id);
    this.triedKeys.set(key, ids);
  }

  /** Whether a control like this one (same key) has been performed anywhere in the run. */
  tried(action: Action): boolean {
    return (this.triedKeys.get(this.keyOf(action))?.size ?? 0) > 0;
  }

  private noveltyPenalty(action: Action): number {
    const key = this.keyOf(action);
    const n = this.triedKeys.get(key)?.size ?? 0;
    let p = n >= SAMPLED_COPIES ? 25 * Math.min(n - SAMPLED_COPIES + 1, 4) : 0;
    if (this.triedIds.has(action.id)) return p + 40;
    // Spread the sample down a list (first, last, middle, ...) instead of its first rows:
    // a copy far from every tried row is a little more novel than its neighbours.
    const row = rowIndex(action);
    const tried = this.triedRows.get(key);
    if (row !== undefined && tried?.length) {
      const gap = Math.min(...tried.map((t) => Math.abs(t - row)));
      p -= Math.min(10, gap) + gap / 1000; // the fraction breaks ties toward the farthest row
    }
    return p;
  }

  /** Add an item, or update the action and priority of the same (surface, action) if queued. */
  upsert(item: FrontierItem): void {
    const key = `${item.surfaceId}|${item.action.id}`;
    if (!this.queued.has(key)) return this.push(item);
    const existing = this.items.find((i) => i.surfaceId === item.surfaceId && i.action.id === item.action.id);
    if (existing) {
      existing.action = item.action;
      existing.priority = item.priority;
    }
  }

  push(item: FrontierItem): void {
    const key = `${item.surfaceId}|${item.action.id}`;
    if (this.queued.has(key)) return; // never queue the same (surface, action) twice
    this.queued.add(key);
    this.items.push(item);
  }

  /**
   * Pop the highest-priority item. When `currentSurfaceId` is given, actions on the
   * screen we are already on win, so explore finishes a screen before paying for a
   * reset-and-replay trip to another one.
   */
  pop(currentSurfaceId?: string, bonus?: (item: FrontierItem) => number): FrontierItem | undefined {
    if (!this.items.length) return undefined;
    // Finishing the current screen saves a reset-and-replay trip, but on a rich screen it
    // starves every other page type: the bonus covers only the first STAY_ACTIONS actions.
    const stay = (id: string) => (this.poppedOn.get(id) ?? 0) < STAY_ACTIONS;
    const score = (item: FrontierItem) =>
      item.priority - this.noveltyPenalty(item.action) + (bonus?.(item) ?? 0) +
      (currentSurfaceId && item.surfaceId === currentSurfaceId && stay(item.surfaceId) ? 1000 : 0);
    let best = 0;
    let bestScore = score(this.items[0]!);
    for (let i = 1; i < this.items.length; i++) {
      const s = score(this.items[i]!);
      if (s > bestScore) {
        best = i;
        bestScore = s;
      }
    }
    const [item] = this.items.splice(best, 1);
    this.poppedOn.set(item!.surfaceId, (this.poppedOn.get(item!.surfaceId) ?? 0) + 1);
    this.queued.delete(`${item!.surfaceId}|${item!.action.id}`);
    return item;
  }

  /** Forget everything queued for a surface we can no longer reach. */
  dropSurface(surfaceId: string): number {
    const before = this.items.length;
    this.items = this.items.filter((i) => i.surfaceId !== surfaceId);
    for (const key of [...this.queued]) {
      if (key.startsWith(`${surfaceId}|`)) this.queued.delete(key);
    }
    return before - this.items.length;
  }

  size(): number {
    return this.items.length;
  }

  isEmpty(): boolean {
    return this.items.length === 0;
  }

  all(): FrontierItem[] {
    return [...this.items];
  }
}

export interface PriorityInput {
  surfaceVisitCount: number;
  depth: number;
  maxDepth: number;
  brainBoost?: number;
  risk: Action["risk"];
  kind: Action["kind"];
  label?: string;
  /** The control submits a form */
  submit?: boolean;
  /** The control sits in site navigation, a header or a footer */
  inNav?: boolean;
}

/**
 * Priority favours untried actions on least-visited surfaces, with a depth penalty.
 * Reloads and unknown-risk actions rank last so the gremlin explores real controls first.
 */
export function priorityFor(input: PriorityInput): number {
  let score = 100;
  score -= input.surfaceVisitCount * 12;
  score -= input.depth * 6;
  score += input.brainBoost ?? 0;
  if (input.risk === "unknown") score -= 25;
  if (input.risk === "external") score -= 40;
  if (input.kind === "navigate") score -= 30;
  if (input.depth >= input.maxDepth) score -= 200;
  // Form submits move a flow forward and reach states a blind crawl rarely finds.
  // Decided from the DOM, never from the label, so no app's wording is built in.
  if (input.submit) score += 18;
  // Site navigation is on every screen; the screen's own controls come first.
  if (input.inNav) score -= 15;
  return score;
}
