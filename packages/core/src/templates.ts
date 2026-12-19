/**
 * URL templates learned from the links an app shows (PRD 9.2, v2 §10A). When three or
 * more sibling paths differ only in their last segment (/product/a, /product/b,
 * /product/c), they are instances of one screen, /product/:slug. Root-level paths
 * (/cart, /about) are never grouped. Pure; no knowledge of any app.
 */

import { placeholderPath, routePathname } from "./fingerprint.js";
import { pathMatches } from "./spec.js";

const MIN_SIBLINGS = 3;

export class PathTemplates {
  private siblings = new Map<string, Set<string>>();
  private templates: string[] = [];

  /** Record a URL or path seen in a link or the address bar. */
  observe(urlOrPath: string, base = "http://x.invalid"): void {
    let pathname: string;
    try {
      pathname = routePathname(new URL(urlOrPath, base));
    } catch {
      return;
    }
    const segs = placeholderPath(pathname).split("/").filter(Boolean);
    if (segs.length < 2) return;
    const last = segs.pop()!;
    if (last.startsWith(":")) return;
    const prefix = `/${segs.join("/")}`;
    const set = this.siblings.get(prefix) ?? new Set<string>();
    set.add(last);
    this.siblings.set(prefix, set);
    const template = `${prefix}/:slug`;
    if (set.size >= MIN_SIBLINGS && !this.templates.includes(template)) this.templates.push(template);
  }

  /** The template a path belongs to, or its placeholder path when none applies. */
  templateOf(urlOrPath: string, base = "http://x.invalid"): string {
    let pathname: string;
    try {
      pathname = routePathname(new URL(urlOrPath, base));
    } catch {
      pathname = urlOrPath;
    }
    const p = placeholderPath(pathname).replace(/\/+$/, "") || "/";
    return this.templates.find((t) => pathMatches(t, p)) ?? p;
  }

  /** Is this path an instance of a learned template (as opposed to a one-off page)? */
  isTemplated(urlOrPath: string): boolean {
    return this.templateOf(urlOrPath).includes(":slug");
  }

  list(): string[] {
    return [...this.templates];
  }
}

/** Link targets in an ARIA snapshot ("- /url: /product/x" lines). */
export function snapshotUrls(snapshot: string): string[] {
  return [...snapshot.matchAll(/^\s*- \/url: (.+)$/gm)].map((m) => m[1]!.trim());
}
