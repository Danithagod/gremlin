/**
 * Declared properties (docs/decisions.md, 17 Dec 2026): claims the developer or their coding
 * agent writes in gremlin.properties.json, in plain sentences, for what only the builder knows
 * ("the theme survives a reload", "Escape closes the search panel"). The model turns each
 * claim into a checkable property on a screen of its page; code checks it like any other.
 * Unlike the model's own properties, a declared claim is never retired as "wrong": when the
 * app disagrees with it, that is reported.
 */

import fs from "node:fs";
import path from "node:path";

export const PROPERTIES_FILE = "gremlin.properties.json";

export type DeclaredKind = "invariant" | "contract" | "persists";

export interface DeclaredClaim {
  /** "D1", "D2": assigned in file order when missing */
  id: string;
  /** Path of the page, "*" for any one segment: "/docs/theming", "/docs/*", "/" */
  page: string;
  /** One plain sentence that must hold */
  claim: string;
  /** For claims about an action: what is done ("the theme switch is clicked", "Escape is pressed") */
  when?: string;
  kind?: DeclaredKind;
}

export interface DeclaredFile {
  claims: DeclaredClaim[];
  /** Entries that could not be read, with the reason */
  errors: string[];
}

const KINDS: DeclaredKind[] = ["invariant", "contract", "persists"];

/** "/docs/*" → "/docs/:slug", trailing slash and query removed. */
export function scopeOfPage(page: string): string {
  // A hash route ("/#/work/*") is the route it names, as scopePathOf reads one.
  const route = /^(.*?)#!?(\/[^?]*)/.exec(page.trim());
  const p = (route ? route[1]!.replace(/\/+$/, "") + route[2]! : page.trim()).split(/[?#]/)[0]!.replace(/\/+$/, "");
  return (p || "/").replace(/(^|\/)\*(?=\/|$)/g, "$1:slug");
}

function clean(raw: unknown, index: number, taken: Set<string>): DeclaredClaim | string {
  if (!raw || typeof raw !== "object") return `entry ${index + 1}: not an object`;
  const r = raw as Record<string, unknown>;
  const claim = typeof r.claim === "string" ? r.claim.trim() : "";
  const page = typeof r.page === "string" ? r.page.trim() : "";
  if (!claim) return `entry ${index + 1}: "claim" is missing`;
  if (!page.startsWith("/")) return `entry ${index + 1}: "page" must be a path starting with "/" (got ${JSON.stringify(r.page ?? null)})`;
  if (claim.length > 400) return `entry ${index + 1}: "claim" is longer than 400 characters`;
  const when = typeof r.when === "string" && r.when.trim() ? r.when.trim().slice(0, 200) : undefined;
  const kind = KINDS.includes(r.kind as DeclaredKind) ? (r.kind as DeclaredKind) : undefined;
  if (r.kind !== undefined && !kind) return `entry ${index + 1}: "kind" must be one of ${KINDS.join(", ")}`;
  let id = typeof r.id === "string" && /^[A-Za-z0-9_-]{1,24}$/.test(r.id) ? r.id : "";
  if (!id || taken.has(id)) {
    let n = index + 1;
    while (taken.has(`D${n}`)) n++;
    id = `D${n}`;
  }
  taken.add(id);
  return { id, page, claim, ...(when ? { when } : {}), ...(kind ? { kind } : {}) };
}

/** Read the project's declared claims. A missing file is no claims; a broken one says why. */
export function loadDeclared(projectRoot: string): DeclaredFile {
  const file = path.join(projectRoot, PROPERTIES_FILE);
  if (!fs.existsSync(file)) return { claims: [], errors: [] };
  let data: unknown;
  try {
    data = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    return { claims: [], errors: [`${PROPERTIES_FILE} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`] };
  }
  const list = Array.isArray(data) ? data : (data as { properties?: unknown } | null)?.properties;
  if (!Array.isArray(list)) return { claims: [], errors: [`${PROPERTIES_FILE} must hold {"properties": [...]}`] };
  const taken = new Set<string>();
  const claims: DeclaredClaim[] = [];
  const errors: string[] = [];
  list.slice(0, 100).forEach((raw, i) => {
    const c = clean(raw, i, taken);
    if (typeof c === "string") errors.push(c);
    else claims.push(c);
  });
  if (list.length > 100) errors.push(`only the first 100 of ${list.length} claims are read`);
  return { claims, errors };
}

/** Add a claim (or replace the one with the same id) and save the file. */
export function declareClaim(projectRoot: string, input: Omit<DeclaredClaim, "id"> & { id?: string }): { claim: DeclaredClaim; file: DeclaredFile } {
  const current = loadDeclared(projectRoot);
  if (current.errors.some((e) => e.includes("not valid JSON") || e.includes("must hold"))) {
    throw new Error(`${PROPERTIES_FILE} cannot be read: ${current.errors[0]}. Fix it by hand first.`);
  }
  const others = current.claims.filter((c) => c.id !== input.id);
  const taken = new Set(others.map((c) => c.id));
  const made = clean(input, others.length, taken);
  if (typeof made === "string") throw new Error(made.replace(/^entry \d+: /, ""));
  const claims = input.id && current.claims.some((c) => c.id === input.id)
    ? current.claims.map((c) => (c.id === input.id ? made : c))
    : [...current.claims, made];
  fs.writeFileSync(path.join(projectRoot, PROPERTIES_FILE), JSON.stringify({ properties: claims }, null, 2) + "\n");
  return { claim: made, file: loadDeclared(projectRoot) };
}

/** Remove a claim by id; returns whether it was there. */
export function removeClaim(projectRoot: string, id: string): boolean {
  const current = loadDeclared(projectRoot);
  const claims = current.claims.filter((c) => c.id !== id);
  if (claims.length === current.claims.length) return false;
  fs.writeFileSync(path.join(projectRoot, PROPERTIES_FILE), JSON.stringify({ properties: claims }, null, 2) + "\n");
  return true;
}

/** What became of a claim in one run (declared.json in the run folder). */
export interface DeclaredOutcome extends DeclaredClaim {
  /**
   * held: checked and true every time; violated: false at least once (see the finding);
   * unchecked: placed on a screen but its action or state never came up;
   * not-placed: no screen of its page matched it (page never reached, or the claim could
   * not be read on any screen reached)
   */
  status: "held" | "violated" | "unchecked" | "not-placed";
  propertyIds: string[];
  checked: number;
  note?: string;
}
