import fs from "node:fs";
import path from "node:path";
import { redactDeep, type Finding, type Verdict } from "@gremlin/core";

interface Review extends Verdict {
  runId: string;
  origin?: string;
  detectors?: string[];
  brainJudgment?: { title: string };
}

export function reviews(base: string, origin?: string): Review[] {
  const file = path.join(base, "evals", "verdicts.jsonl");
  const latest = new Map<string, Review>();
  if (fs.existsSync(file)) for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const v = JSON.parse(line) as Review;
      if (origin && v.origin !== origin) continue;
      const key = v.runId + "/" + v.findingId;
      latest.delete(key);
      latest.set(key, v);
    } catch { /* an interrupted final line cannot be used */ }
  }
  return redactDeep([...latest.values()]);
}

export function precision(rows: { decision: string; detectors?: string[] }[]) {
  const binary = rows.filter(r => r.decision === "bug" || r.decision === "not-a-bug");
  const score = (items: typeof binary) => items.length ? items.filter(r => r.decision === "bug").length / items.length : null;
  const detectors = new Set(binary.flatMap(r => r.detectors ?? []));
  return {
    reviewed: binary.length, precision: score(binary),
    byDetector: Object.fromEntries([...detectors].map(d => [d, score(binary.filter(r => r.detectors?.includes(d)))])),
  };
}

export function findingPrecision(findings: Finding[]) {
  return precision(findings.flatMap(f => f.verdict ? [{ decision: f.verdict.decision, detectors: f.detectors }] : []));
}

export function ignoreRules(base: string): { keys: string[]; messages: string[] } {
  const file = path.join(base, "ignore.json");
  const list = (v: unknown): string[] => Array.isArray(v) ? v.filter(s => typeof s === "string" && s.length) : [];
  if (fs.existsSync(file)) {
    try {
      const rules = JSON.parse(fs.readFileSync(file, "utf8"));
      return { keys: list(rules.keys), messages: list(rules.messages) };
    } catch {
      // A hand-edited or partially written ignore file must not break a run.
      return { keys: [], messages: [] };
    }
  }
  return { keys: [], messages: [] };
}

/** Merge patterns into `.gremlin/ignore.json` (PRD 14.2.2). Stable and idempotent. */
export function addIgnoreRules(base: string, additions: { keys?: string[]; messages?: string[] }): { keys: string[]; messages: string[] } {
  const current = ignoreRules(base);
  const merge = (a: string[], b: string[] = []) => [...new Set([...a, ...b].map((s) => s.trim()).filter(Boolean))].sort();
  const rules = { keys: merge(current.keys, additions.keys), messages: merge(current.messages, additions.messages) };
  fs.mkdirSync(base, { recursive: true });
  fs.writeFileSync(path.join(base, "ignore.json"), `${JSON.stringify(rules, null, 2)}\n`);
  return rules;
}
