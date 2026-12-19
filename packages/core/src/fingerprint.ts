/**
 * Screen fingerprinting (PRD 9.2).
 *
 * A fingerprint decides whether two observations are the same surface. It is computed from
 * three parts: a normalized URL, a structural skeleton of the accessibility snapshot, and
 * flags for open dialogs/menus. Pure functions so they can be unit tested and tuned.
 */

import { createHash } from "node:crypto";

/** Query parameters that change per visit and say nothing about which screen this is. */
export const DEFAULT_VOLATILE_PARAMS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "gclid",
  "fbclid",
  "msclkid",
  "ref",
  "referrer",
  "ts",
  "timestamp",
  "t",
  "_",
  "cache",
  "nocache",
  "session",
  "sid",
];

/** A flattened snapshot entry: a heading or an interactive element. */
export interface SkeletonEntry {
  role: string;
  name: string;
}

export interface FingerprintInput {
  url: string;
  entries: SkeletonEntry[];
  flags: string[]; // e.g. ["dialog"], ["menu"]
  volatileParams?: string[];
  /**
   * A learned URL template (/product/:slug) this page is an instance of. Instances share a
   * fingerprint when their structure matches: names (product titles, variant labels)
   * are left out of the skeleton, so thirty product pages are one screen, not thirty.
   */
  pathTemplate?: string;
}

/**
 * The app's route: on a hash-routed app the hash is the path (`/#/work/one` is /work/one,
 * under the page's own folder); an anchor (`#faq`) is not a route. Port (19 Dec) is hash
 * routed, and every screen read as "/", so properties and features could not tell them apart.
 */
export function routePathname(url: URL): string {
  const hash = /^#!?(\/[^?]*)/.exec(url.hash)?.[1];
  if (!hash) return url.pathname;
  return url.pathname.replace(/\/index\.html?$/i, "/").replace(/\/+$/, "") + hash;
}

/** Replace path segments that look like database IDs with a placeholder. */
export function placeholderPath(pathname: string): string {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const LONG_HEX = /^[0-9a-f]{12,}$/i;
  const LONG_B62 = /^[A-Za-z0-9]{16,}$/;
  return pathname
    .split("/")
    .map((seg) => {
      if (!seg) return seg;
      if (/^\d+$/.test(seg)) return ":id";
      if (UUID.test(seg) || LONG_HEX.test(seg) || LONG_B62.test(seg)) return ":id";
      return seg;
    })
    .join("/");
}

export interface NormalizedUrl {
  origin: string;
  path: string;
  query: string;
}

export function normalizeUrl(rawUrl: string, volatileParams: string[] = DEFAULT_VOLATILE_PARAMS): NormalizedUrl {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { origin: "", path: placeholderPath(rawUrl), query: "" };
  }
  const params = [...url.searchParams.keys()]
    .filter((k) => !volatileParams.includes(k))
    .sort()
    .map((k) => `${k}=${url.searchParams.getAll(k).slice().sort().join(",")}`);
  return {
    origin: url.origin,
    path: placeholderPath(routePathname(url)),
    query: params.join("&"),
  };
}

/** Normalize a name for comparison: lowercase, digits wildcards, whitespace collapsed. */
export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ")
    .trim();
}

/** Size buckets for collapsed runs of repeated siblings (PRD 9.2). */
export function bucket(n: number): string {
  if (n <= 1) return "1";
  if (n <= 5) return "2-5";
  if (n <= 20) return "6-20";
  return "20+";
}

export interface CollapsedEntry extends SkeletonEntry {
  count: number;
}

/** Roles that repeat as rows of a collection; consecutive runs of them collapse. */
const LISTY_ROLES = new Set(["listitem", "option", "menuitem", "treeitem", "row", "cell", "tab", "dataitem", "article"]);

/**
 * Collapse consecutive entries that are part of a repeated pattern into one entry plus a
 * count, so a 60-row product list does not create 60 distinct surfaces. Two rules:
 * consecutive list-like roles always collapse, and any consecutive entries whose
 * normalized names are equal collapse (buttons generated per row, etc.).
 */
export function collapseEntries(entries: SkeletonEntry[]): CollapsedEntry[] {
  const out: CollapsedEntry[] = [];
  for (const e of entries) {
    const role = e.role.toLowerCase();
    const norm = normalizeName(e.name);
    const prev = out[out.length - 1];
    const sameRole = prev && prev.role === role;
    const collapses = sameRole && (LISTY_ROLES.has(role) || normalizeName(prev.name) === norm);
    if (collapses) {
      prev.count += 1;
      if (!prev.name && e.name) prev.name = e.name;
    } else {
      out.push({ role, name: e.name, count: 1 });
    }
  }
  return out;
}

/** Human-readable skeleton, the pre-hash form. Useful in tests and in triage prompts. */
export function skeletonText(entries: SkeletonEntry[], flags: string[]): string {
  const collapsed = collapseEntries(entries);
  const lines = collapsed.map((e) =>
    e.count === 1 ? `${e.role} ${normalizeName(e.name)}`.trim() : `${e.role} ${normalizeName(e.name)} x${bucket(e.count)}`.trim(),
  );
  if (flags.length) lines.push(`flags: ${flags.sort().join(",")}`);
  return lines.join("\n");
}

export function fingerprint(input: FingerprintInput): string {
  const u = normalizeUrl(input.url, input.volatileParams);
  const entries = input.pathTemplate ? input.entries.map((e) => ({ role: e.role, name: "" })) : input.entries;
  const text = [u.origin, input.pathTemplate ?? u.path, u.query ? `?${u.query}` : "", skeletonText(entries, input.flags)].join("|");
  return createHash("sha1").update(text).digest("hex").slice(0, 12);
}

/**
 * Cap a snapshot's text size by collapsing runs of visually repeated lines (PRD 9.1).
 * `maxChars` bounds the result; repeated adjacent lines become "line xN".
 */
export function capSnapshot(text: string, maxChars = 6000): string {
  const lines = text.split("\n");
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const indent = line.match(/^\s*/)?.[0] ?? "";
    const content = line.slice(indent.length);
    let run = 1;
    while (i + run < lines.length && lines[i + run] === line) run++;
    if (run > 1) out.push(`${indent}${content} x${bucket(run)}`);
    else out.push(line);
    i += run;
  }
  let result = out.join("\n");
  if (result.length > maxChars) {
    result = `${result.slice(0, maxChars)}\n… (snapshot truncated)`;
  }
  return result;
}
