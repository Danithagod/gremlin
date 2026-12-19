/** PRD 14.3. Score the assertion that actually passed, never model-generated prose. */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathMatches, type Finding } from "@gremlin/core";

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

// These conditions describe buggy-shop only. Keep them out of the tester and its prompts.
function matchesPlant(id: string, check: NonNullable<NonNullable<Finding["repro"]>["check"]>): boolean {
  const { action, route, trail, message } = check;
  const data = (check.data ?? {}) as Record<string, unknown>;
  const path = new URL(route || "/", "http://localhost").pathname;
  const endpoint = data.url ? new URL(String(data.url), "http://localhost").pathname : "";
  const actions = trail.join("\n");
  switch (id) {
    case "B01": return path === "/" && /view details/i.test(action) && /tags/.test(message);
    case "B02": return path === "/cart" && /quantity.*with 0$/i.test(action) && endpoint === "/api/cart" && data.status === 500;
    case "B03": return path === "/cart" && /^click "apply coupon"$/i.test(action);
    case "B04": return /view details/i.test(actions) && /close|escape/i.test(actions) && data.drifted === true;
    case "B05": return /apply price filter/i.test(action) && Number(data.interactionMs) > 500;
    case "B06": return path === "/" && data.viewport === "360x640";
    case "B07": return path === "/checkout" && /place order/i.test(action) && /email.*invalid|email.*not-an-email/i.test(actions);
    case "B08": return path === "/checkout" && /double-click.*place order/i.test(action) && /\/api\/orders/.test(String(data.request)) && Number(data.count) >= 2;
    case "B09": return path === "/confirmation" && data.expected !== data.landed;
    case "B10": return path === "/" && Number(data.brokenImages) > 0;
    case "B11": return data.id === "button-name" && /id="fav"/.test(String(data.sample));
    case "B12": return path === "/" && /search/i.test(action);
    case "B13": return path === "/" && /category/i.test(actions) && Number(data.indicators) > 0;
    case "B14": return endpoint === "/shipping" && data.status === 404 && /shipping/i.test(action);
    default: return false;
  }
}

export function scoreFindings(bugs: PlantedBug[], findings: Finding[]): { rows: EvalRow[]; unexpected: EvalReport["unexpected"] } {
  const matchedIds = new Set<string>();
  const rows: EvalRow[] = bugs.map((bug) => {
    const expected = bug.detector.split(",").map((d) => d.trim());
    const match = findings.find((f) => {
      if (matchedIds.has(f.id) || f.status !== "confirmed" || f.repro?.attempts !== 3 || f.repro.reproduced !== 3) return false;
      const check = f.repro.check;
      return check && expected.includes(check.detector) && matchesPlant(bug.id, check);
    });
    if (match) matchedIds.add(match.id);
    return { bug, found: Boolean(match), by: match?.id ?? null, findingStatus: match?.status ?? null };
  });
  const unexpected = findings
    .filter((f) => !matchedIds.has(f.id))
    .map((f) => ({ id: f.id, title: f.title, severity: f.severity, status: f.status }));

  return { rows, unexpected };
}

/**
 * Start a demo app on a free port and return a handle. `bugs` selects the planted sets:
 * "b" (detector set), "f" (functional set), "on" (both) or "off" (clean).
 */
export async function startShop(port = 4399, bugs: "on" | "off" | "b" | "f" | "d" = "b", app = "buggy-shop"): Promise<{ url: string; stop: () => void }> {
  const server = spawn(process.execPath, [path.join(process.cwd(), "apps", app, "server.mjs")], {
    env: { ...process.env, PORT: String(port), BUGS: bugs },
    stdio: ["ignore", "pipe", "ignore"],
    windowsHide: true,
  });
  // Only run against the child we actually launched. Never adopt an existing listener.
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Demo startup timed out")), 8000);
      server.once("error", (error) => { clearTimeout(timer); reject(error); });
      server.once("exit", () => { clearTimeout(timer); reject(new Error("Demo failed to start. Check the configured port.")); });
      server.stdout.once("data", () => { clearTimeout(timer); resolve(); });
    });
  } catch (error) {
    server.kill();
    throw error;
  }
  return { url: `http://127.0.0.1:${port}/`, stop: () => server.kill() };
}

/** A held-out functional bug (PRD v2 §17.2) and the eval-only rule that matches it. */
export interface FunctionalBug {
  id: string;
  description: string;
  route: string;
  match: { route: string; claim: string; kinds?: string[]; notKinds?: string[]; action?: string };
}

export interface FunctionalRow {
  bug: FunctionalBug;
  found: boolean;
  by: string | null;
}

export function loadFunctional(app = "buggy-shop"): FunctionalBug[] {
  const file = path.join("apps", app, "functional.json");
  return (JSON.parse(fs.readFileSync(file, "utf8")) as { bugs: FunctionalBug[] }).bugs;
}

/**
 * Functional recall (PRD v2 §14.3): a confirmed property finding matches a bug when the
 * failing step's route, the property's claim, its kind and its trigger fit the bug's rule.
 */
export function scoreFunctional(bugs: FunctionalBug[], findings: Finding[]): { rows: FunctionalRow[]; confirmed: number } {
  const property = findings.filter(
    (f) => f.status === "confirmed" && f.repro?.attempts === 3 && f.repro.reproduced === 3 && f.repro.check?.detector.startsWith("spec."),
  );
  const used = new Set<string>();
  const rows = bugs.map((bug) => {
    const m = bug.match;
    const hit = property.find((f) => {
      if (used.has(f.id)) return false;
      const check = f.repro!.check!;
      const data = (check.data ?? {}) as { claim?: string; kind?: string; url?: string };
      const route = new URL(String(data.url ?? check.route ?? "/"), "http://localhost").pathname;
      const kind = String(data.kind ?? "");
      const stepRoute = new URL(check.route || "/", "http://localhost").pathname;
      if (![route, stepRoute].some((r) => r === m.route || pathMatches(m.route, r) || pathMatches(r, m.route))) return false;
      if (!new RegExp(m.claim, "i").test(String(data.claim ?? ""))) return false;
      if (m.kinds && !m.kinds.includes(kind)) return false;
      if (m.notKinds?.includes(kind)) return false;
      if (m.action && !new RegExp(m.action, "i").test(check.action)) return false;
      return true;
    });
    if (hit) used.add(hit.id);
    return { bug, found: Boolean(hit), by: hit?.id ?? null };
  });
  return { rows, confirmed: property.length };
}

export function formatFunctional(app: string, rows: FunctionalRow[], confirmed: number): string {
  const found = rows.filter((r) => r.found).length;
  const lines = ["", `Functional recall (${app}): ${found} of ${rows.length} held-out bugs confirmed by a property (${confirmed} confirmed property findings in all)`];
  for (const r of rows) lines.push(`  ${r.found ? "found " : "MISSED"}  ${r.bug.id}  ${r.bug.description.slice(0, 80)}${r.by ? ` (${r.by})` : ""}`);
  return lines.join("\n");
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

/**
 * A planted design drift (design-bugs.json): one component kind on one page, close to the style
 * the rest of the shop uses. Scored against the learned system's drift list (decisions 18 Dec).
 */
export interface DesignBug {
  id: string;
  page: string;
  kind: string;
  props: string[];
  description: string;
}

type DriftEntry = { kind: string; status: string; page: string; pages: string[]; text: string; diffs: string[]; issueId?: string };

const DIFF_PREFIX: Record<string, string> = { bg: "background", fg: "text colour", border: "border", font: "font", size: "font size", weight: "weight", radius: "radius", height: "height", padX: "horizontal padding" };

export interface DesignEvalRow {
  bug: DesignBug;
  /** Flagged as a near-duplicate by measurement (with or without the model) */
  measured: boolean;
  /** Judged drift by the model, so it became a design issue */
  judged: boolean;
  by?: string;
}

export function loadDesignBugs(file = "apps/buggy-shop/design-bugs.json"): DesignBug[] {
  return JSON.parse(fs.readFileSync(file, "utf8")) as DesignBug[];
}

/**
 * Recall: planted drifts the learner listed (measured) and the model judged drift (judged).
 * Precision: of the drift the learner listed or judged, how much was planted.
 */
export function scoreDesign(bugs: DesignBug[], drift: DriftEntry[]): { rows: DesignEvalRow[]; unexpected: DriftEntry[] } {
  const matches = (b: DesignBug, d: DriftEntry) =>
    d.kind === b.kind && (d.pages ?? [d.page]).includes(b.page) && b.props.some((p) => d.diffs.some((t) => t.startsWith(DIFF_PREFIX[p] ?? p)));
  const rows = bugs.map((bug) => {
    const hits = drift.filter((d) => matches(bug, d));
    const judged = hits.find((d) => d.status === "drift");
    return { bug, measured: hits.length > 0, judged: Boolean(judged), by: judged?.issueId ?? (hits[0] ? `${hits[0].kind} "${hits[0].text}"` : undefined) };
  });
  const unexpected = drift.filter((d) => d.status !== "variant" && !bugs.some((b) => matches(b, d)));
  return { rows, unexpected };
}

export function formatDesignEval(rows: DesignEvalRow[], unexpected: DriftEntry[], modelOn: boolean): string {
  const measured = rows.filter((r) => r.measured).length;
  const judged = rows.filter((r) => r.judged).length;
  const lines = ["", `Design drift: ${measured} of ${rows.length} planted drifts measured${modelOn ? `, ${judged} judged drift by the model` : " (model off: none judged)"}`];
  for (const r of rows) lines.push(`  ${r.judged ? "judged " : r.measured ? "listed " : "MISSED "}  ${r.bug.id}  ${r.bug.kind.padEnd(7)} ${r.bug.page.padEnd(10)} ${r.bug.description.slice(0, 64)}${r.by ? ` (${r.by})` : ""}`);
  const falseDrift = unexpected.filter((d) => d.status === "drift");
  lines.push(`Near-duplicates that were not planted: ${unexpected.length}${modelOn ? ` (${falseDrift.length} judged drift)` : ""}`);
  for (const d of unexpected) lines.push(`  ${d.status.padEnd(7)} ${d.kind.padEnd(7)} ${d.pages.join(", ").padEnd(18)} "${d.text.slice(0, 30)}" ${d.diffs.join("; ").slice(0, 80)}`);
  return lines.join("\n");
}

/** One scored set in one eval run: the planted bugs it had and the ones credited (decision, 19 Dec 2026). */
export interface RepeatSet {
  /** "detector (b)", "functional", "design drift (d)", or "false alarms" on the clean app (total 0) */
  name: string;
  total: number;
  hits: string[];
}

export interface RepeatRun {
  sets: RepeatSet[];
  durationMs: number;
  modelCalls: number;
  folder: string;
}

export interface RepeatSummary {
  name: string;
  total: number;
  scores: number[];
  worst: number;
  median: number;
  best: number;
  /** Times each planted bug was credited, out of the number of runs */
  perId: { id: string; hits: number }[];
}

/**
 * Worst, median and best over repeated eval runs, and how often each bug was credited: one
 * run's recall can be luck; the spread says what to expect. On the clean app the score is the
 * number of false alarms, so "worst" is the highest.
 */
export function summarizeRepeats(runs: RepeatRun[], ids: Record<string, string[]> = {}): RepeatSummary[] {
  const names = [...new Set(runs.flatMap((r) => r.sets.map((s) => s.name)))];
  return names.map((name) => {
    const sets = runs.map((r) => r.sets.find((s) => s.name === name)).filter((s): s is RepeatSet => Boolean(s));
    const scores = sets.map((s) => s.hits.length);
    const sorted = [...scores].sort((a, b) => a - b);
    const mid = sorted.length / 2;
    const median = sorted.length % 2 ? sorted[Math.floor(mid)]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
    const total = sets[0]?.total ?? 0;
    const lowerIsBetter = total === 0;
    const all = [...new Set([...(ids[name] ?? []), ...sets.flatMap((s) => s.hits)])];
    return {
      name,
      total,
      scores,
      worst: lowerIsBetter ? sorted[sorted.length - 1]! : sorted[0]!,
      median,
      best: lowerIsBetter ? sorted[0]! : sorted[sorted.length - 1]!,
      perId: all.map((id) => ({ id, hits: sets.filter((s) => s.hits.includes(id)).length })),
    };
  });
}

export function formatRepeats(runs: RepeatRun[], summary: RepeatSummary[]): string {
  const n = runs.length;
  const out = [`\nRepeated eval: ${n} runs`];
  runs.forEach((r, i) => {
    const sets = r.sets.map((s) => (s.total ? `${s.name} ${s.hits.length}/${s.total}` : `${s.name} ${s.hits.length}`)).join(", ");
    out.push(`  run ${i + 1}: ${sets}; ${(r.durationMs / 60000).toFixed(1)} min, ${r.modelCalls} model calls  ${r.folder}`);
  });
  for (const s of summary) {
    const of = s.total ? `/${s.total}` : "";
    out.push(`\n${s.name}: worst ${s.worst}${of}, median ${s.median}${of}, best ${s.best}${of}`);
    if (s.total) {
      const missed = s.perId.filter((p) => p.hits < n);
      out.push(missed.length ? `  credited in fewer than ${n} runs: ${missed.map((p) => `${p.id} ${p.hits}/${n}`).join(", ")}` : `  every bug credited in all ${n} runs`);
    }
  }
  return out.join("\n");
}
