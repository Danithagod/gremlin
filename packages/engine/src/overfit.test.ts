/**
 * Overfitting guard (PRD v2 §6.3 principle 5, §20). The tester must know nothing about the
 * demo apps: no product or person name, no multi-word label, no route from either app may
 * appear in the code under packages/. Comments and tests are not code that runs, so they
 * are stripped first. packages/engine/src/eval.ts is the one exception: it scores runs
 * against the demo apps' manifests.
 *
 * Single generic words ("Cart", "Total", "Search") are not checked: they belong to the web,
 * not to one app. The PRD's own destructive denylist (§9.4) is also allowed.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const APPS = ["buggy-shop", "buggy-ledger"];
const ALLOWED = new Set(["place order", "clear all", "cancel subscription", "log out", "sign out"]);

function read(p: string): string {
  return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "";
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** Terms that identify a demo app: its proper nouns, its multi-word visible text and its routes. */
export function demoTerms(): string[] {
  const terms = new Set<string>();
  const add = (t: string) => {
    const term = t.replace(/\s+/g, " ").trim();
    if (term.length >= 3 && !ALLOWED.has(term.toLowerCase())) terms.add(term);
  };
  for (const app of APPS) {
    const dir = path.join(root, "apps", app);
    const products = read(path.join(dir, "products.json"));
    if (products) for (const p of JSON.parse(products) as { name: string }[]) add(p.name);
    const server = read(path.join(dir, "server.mjs"));
    // Seeded people and records: quoted capitalised words inside array/function literals.
    for (const m of server.matchAll(/const PEOPLE = \[([^\]]+)\]/g)) for (const n of m[1]!.matchAll(/"([^"]+)"/g)) add(n[1]!);
    for (const m of server.matchAll(/expense\("([^"]+)"/g)) add(m[1]!);
    // Routes the app serves.
    for (const m of server.matchAll(/["'`](\/api\/[a-z/]+|\/(?:cart|checkout|confirmation|shipping))["'`]/g)) add(m[1]!);
    for (const m of server.matchAll(/new Set\(\[([^\]]+)\]\)/g)) {
      for (const r of m[1]!.matchAll(/"(\/[a-z]+)"/g)) add(r[1]!);
    }
    // Visible text: segments between tags with at least two words, no template holes.
    const ui = read(path.join(dir, "public", "index.html")) + read(path.join(dir, "public", "app.js"));
    for (const m of ui.matchAll(/>([^<>{}$`]+)</g)) {
      const text = m[1]!.trim();
      const words = text.split(/\s+/).filter((w) => /[A-Za-z]/.test(w));
      if (words.length >= 2 && words.length <= 6) add(text.replace(/[.:!]+$/, ""));
    }
    // Brand names shown in the header.
    for (const m of ui.matchAll(/class="brand"[^>]*>([^<]+)</g)) add(m[1]!);
  }
  return [...terms];
}

/** Remove // and /* *\/ comments, keeping strings and regex literals intact enough to search. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map((line) => line.replace(/(^|[^:"'`\\])\/\/.*$/, "$1"))
    .join("\n");
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

describe("no demo-app knowledge in packages/", () => {
  const terms = demoTerms();

  it("finds the demo apps' terms (the guard is not vacuous)", () => {
    expect(terms.length).toBeGreaterThan(20);
    expect(terms).toEqual(expect.arrayContaining(["Aurora Lamp", "Asha"]));
  });

  it("no source file under packages/ mentions them", () => {
    const files = walk(path.join(root, "packages")).filter(
      (f) =>
        /\.(ts|tsx|mjs|js)$/.test(f) &&
        !/\.test\.tsx?$/.test(f) &&
        !f.endsWith(path.join("engine", "src", "eval.ts")),
    );
    const hits: string[] = [];
    for (const file of files) {
      const code = stripComments(read(file));
      for (const term of terms) {
        const re = new RegExp(`(^|[^A-Za-z0-9])${escape(term)}($|[^A-Za-z0-9])`, "i");
        if (re.test(code)) hits.push(`${path.relative(root, file)}: "${term}"`);
      }
    }
    expect(hits).toEqual([]);
  });
});
