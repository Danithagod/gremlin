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

export class Frontier {
  private items: FrontierItem[] = [];
  private queued = new Set<string>();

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
  pop(currentSurfaceId?: string): FrontierItem | undefined {
    if (!this.items.length) return undefined;
    const score = (item: FrontierItem) => item.priority + (currentSurfaceId && item.surfaceId === currentSurfaceId ? 1000 : 0);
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
  // Controls that move a flow forward reach states a blind crawl rarely finds
  // (checkout, a confirmation page). Without the model this is the only hint we have.
  if (input.label && /checkout|place order|submit|add to cart|apply|send message/i.test(input.label)) score += 18;
  return score;
}
