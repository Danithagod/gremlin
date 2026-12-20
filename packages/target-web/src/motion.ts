/**
 * Pages that change on their own (decision, 19 Dec 2026). A rotating hero, a ticker or a toast
 * changes the screen while Gremlin does nothing. Port (19 Dec) read as eight screens at one
 * address, its intro loader as a stuck scenario, and Back on its home page as broken.
 *
 * Gremlin learns which named parts of a page change between two looks at the same address with
 * nothing done in between (the model's thinking time between steps is such a gap). Those names
 * are left out when telling the page's screens apart. When most of the page changed, it was
 * still loading: nothing is learned.
 */

import { normalizeName } from "@gremlin/core";

/** How a name is compared: normalised (digits as #) and cut to the length DOM facts keep. */
export function nameKey(name: string): string {
  return normalizeName(name).slice(0, 80);
}

/** The named entries of an aria snapshot (`- heading "Work" [level=2]`), counted by name. */
export function namesOf(snapshot: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const line of snapshot.split("\n")) {
    const m = /^\s*-\s+[a-z]+\s+"((?:[^"\\]|\\.)*)"/.exec(line);
    if (!m) continue;
    const key = nameKey(m[1]!.replace(/\\(.)/g, "$1"));
    if (key) out.set(key, (out.get(key) ?? 0) + 1);
  }
  return out;
}

/** Names counted by nameKey, for learnCounts. */
export function countNames(names: string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const name of names) {
    const key = nameKey(name);
    if (key) out.set(key, (out.get(key) ?? 0) + 1);
  }
  return out;
}

export class SelfChange {
  private volatile = new Map<string, Set<string>>();

  /**
   * Two looks at one address with nothing done in between. Returns the names newly learned as
   * changing on their own (empty when nothing changed, or when most of the page did).
   */
  learn(route: string, before: string, after: string): string[] {
    return this.learnCounts(route, namesOf(before), namesOf(after));
  }

  /** The same, from names already counted (the elements a screen is told apart by). */
  learnCounts(route: string, a: Map<string, number>, b: Map<string, number>): string[] {
    const all = new Set([...a.keys(), ...b.keys()]);
    const changed = [...all].filter((k) => (a.get(k) ?? 0) !== (b.get(k) ?? 0));
    if (!changed.length) return [];
    // Most of the page changed: it was still loading (a loader giving way to content).
    if (changed.length > Math.max(4, Math.floor(all.size * 0.4))) return [];
    const known = this.volatile.get(route) ?? new Set<string>();
    const fresh = changed.filter((k) => !known.has(k));
    for (const k of fresh) known.add(k);
    this.volatile.set(route, known);
    return fresh;
  }

  /** Whether this name, on this route, changes on its own. */
  changes(route: string, name: string): boolean {
    return this.volatile.get(route)?.has(nameKey(name)) ?? false;
  }

  has(route: string): boolean {
    return (this.volatile.get(route)?.size ?? 0) > 0;
  }

  /** Some page changed on its own. */
  any(): boolean {
    return [...this.volatile.values()].some((names) => names.size > 0);
  }
}

/**
 * What a page in motion can show for a moment: almost no text, sideways overflow, clipped or
 * overlapping controls, a loading indicator. Read again before such a signal is raised.
 * Runs in Chromium; keep it self-contained.
 */
export function readTransient(): { textLength: number; overflowX: boolean; indicators: number } {
  // A status region is a loading indicator only when it looks like one: not aria-busy="false",
  // no page heading inside, and a progress bar, a spinner graphic, loading words or no text.
  // Voice-router's payment-return card is role=status with a heading: not loading (20 Dec).
  const candidates = Array.from(document.querySelectorAll('[role="status"], [aria-busy="true"], .spinner, .loading'));
  const indicators = candidates.filter((el) => {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    if (!(r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none")) return false;
    if (el.matches('[aria-busy="true"], .spinner, .loading')) return true;
    if (el.getAttribute("aria-busy") === "false" || el.querySelector("h1, h2, [role='heading']")) return false;
    const text = ((el as HTMLElement).innerText || el.textContent || "").replace(/\s+/g, " ").trim();
    return !!el.querySelector('[role="progressbar"], .spinner, svg') || text.length === 0 || /load|wait|progress|fetch|sync|…|\.\.\./i.test(text);
  }).length;
  return {
    textLength: ((document.body && (document.body.innerText || document.body.textContent)) || "").replace(/\s+/g, " ").trim().length,
    overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth + 2,
    indicators,
  };
}
