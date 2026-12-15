/**
 * `gremlin eval` (PRD 14.3): run against buggy-shop and score the findings against the
 * planted-bug manifest. Each planted bug names the detector expected to catch it, which
 * makes matching unambiguous.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Finding } from "@gremlin/core";

export interface PlantedBug {
  id: string;
  description: string;
  route: string;
  detector: string;
  milestone?: string;
}

export interface EvalRow {
  bug: PlantedBug;
  found: boolean;
  by: string | null;
  findingStatus: string | null;
}

export interface EvalReport {
  recall: number;
  found: number;
  total: number;
  rows: EvalRow[];
  unexpected: { id: string; title: string; severity: string; status: string }[];
  durationMs: number;
  modelCalls: number;
  steps: number;
}

export function scoreFindings(bugs: PlantedBug[], findings: Finding[]): { rows: EvalRow[]; unexpected: EvalReport["unexpected"] } {
  const rows: EvalRow[] = bugs.map((bug) => {
    const expected = bug.detector.split(",").map((d) => d.trim().toLowerCase());
    // A finding matches when it is confirmed and its title/dedupe/actual mentions the
    // detector that was supposed to catch this bug.
    const match = findings.find((f) => {
      if (f.status !== "confirmed") return false;
      const haystack = `${f.title} ${f.actual} ${f.dedupeKey} ${(f.detectors ?? []).join(" ")}`.toLowerCase();
      return expected.some((d) => haystack.includes(d));
    });
    return { bug, found: Boolean(match), by: match?.id ?? null, findingStatus: match?.status ?? null };
  });

  const matchedIds = new Set(rows.map((r) => r.by).filter(Boolean) as string[]);
  const unexpected = findings
    .filter((f) => !matchedIds.has(f.id))
    .map((f) => ({ id: f.id, title: f.title, severity: f.severity, status: f.status }));

  return { rows, unexpected };
}

/** Start buggy-shop on a free port and return a handle. */
export async function startShop(port = 4399): Promise<{ url: string; stop: () => void }> {
  const server = spawn(process.execPath, [path.join(process.cwd(), "apps", "buggy-shop", "server.mjs")], {
    env: { ...process.env, PORT: String(port), BUGS: "on" },
    stdio: "ignore",
    windowsHide: true,
  });
  // Wait for it to answer.
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/products`);
      if (res.ok) break;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return { url: `http://127.0.0.1:${port}/`, stop: () => server.kill() };
}

export function loadBugs(file = "apps/buggy-shop/bugs.json"): PlantedBug[] {
  return JSON.parse(fs.readFileSync(file, "utf8")) as PlantedBug[];
}

export function formatEval(report: EvalReport): string {
  const lines: string[] = [];
  lines.push("");
  lines.push(`Recall: ${report.found} of ${report.total} planted bugs confirmed (${Math.round(report.recall * 100)}%)`);
  lines.push(`Run: ${(report.durationMs / 60000).toFixed(1)} min, ${report.steps} steps, ${report.modelCalls} model calls`);
  lines.push("");
  lines.push("Planted bugs:");
  for (const row of report.rows) {
    const mark = row.found ? "found " : "MISSED";
    lines.push(`  ${mark}  ${row.bug.id}  ${row.bug.detector.padEnd(26)} ${row.bug.description.slice(0, 58)}${row.by ? ` (${row.by})` : ""}`);
  }
  if (report.unexpected.length) {
    lines.push("");
    lines.push("Findings that do not match a planted bug:");
    for (const u of report.unexpected) lines.push(`  ${u.id}  ${u.status.padEnd(14)} ${u.title.slice(0, 70)}`);
  }
  return lines.join("\n");
}
