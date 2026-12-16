import { describe, expect, it } from "vitest";
import type { Action } from "@gremlin/core";
import { Frontier, SAMPLED_COPIES } from "./frontier.js";

/** The nth copy of a repeated "View details" button (same role and name, own index). */
function row(index: number): Action {
  return {
    id: `a_row_${index}`,
    kind: "click",
    label: 'Click "View details"',
    risk: "safe",
    payload: { locator: { kind: "role", role: "button", name: "View details", index } },
  } as unknown as Action;
}

function other(name: string): Action {
  return { id: `a_${name}`, kind: "click", label: `Click "${name}"`, risk: "safe", payload: { locator: { kind: "role", role: "link", name, index: 0 } } } as unknown as Action;
}

function popOrder(frontier: Frontier, n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const item = frontier.pop();
    if (!item) break;
    frontier.markTried(item.action);
    out.push(item.action.id);
  }
  return out;
}

describe("Frontier sampling of repeated controls", () => {
  it("samples a list spread out (first, last, middle) instead of its first rows", () => {
    const frontier = new Frontier();
    for (let i = 0; i < 13; i++) frontier.push({ surfaceId: "s1", action: row(i), depth: 0, priority: 100, enqueuedAt: i });
    expect(popOrder(frontier, 3)).toEqual(["a_row_0", "a_row_12", "a_row_6"]);
  });

  it("decays only after SAMPLED_COPIES distinct copies, however often one copy is replayed", () => {
    const frontier = new Frontier();
    for (let i = 0; i < 2; i++) frontier.markTried(row(0));
    frontier.markTried(row(1));
    frontier.push({ surfaceId: "s1", action: row(8), depth: 0, priority: 100, enqueuedAt: 0 });
    frontier.push({ surfaceId: "s1", action: other("About"), depth: 0, priority: 100, enqueuedAt: 1 });
    // Two distinct copies tried (one of them twice): the third copy is still full priority.
    expect(SAMPLED_COPIES).toBe(3);
    expect(frontier.pop()!.action.id).toBe("a_row_8");
    frontier.markTried(row(8));
    frontier.push({ surfaceId: "s1", action: row(4), depth: 0, priority: 100, enqueuedAt: 2 });
    // Three distinct copies tried: a fourth loses to a control never tried.
    expect(frontier.pop()!.action.id).toBe("a_About");
  });
});
