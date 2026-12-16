import fs, { rmSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { expect, it } from "vitest";
import { addIgnoreRules, ignoreRules, precision, reviews } from "./review.js";

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-review-"));

it("merges ignore rules idempotently, sorted and corruption-proof", () => {
  const base = dir();
  try {
    addIgnoreRules(base, { keys: ["dead/button"], messages: ['Clicking "Apply coupon" did nothing'] });
    addIgnoreRules(base, { keys: ["dead/button", "net/500"], messages: [] });
    const rules = ignoreRules(base);
    expect(rules.keys).toEqual(["dead/button", "net/500"]);
    expect(rules.messages).toEqual(['Clicking "Apply coupon" did nothing']);
    // A hand-broken ignore file must not take a run down with it.
    fs.writeFileSync(path.join(base, "ignore.json"), "{not json");
    expect(ignoreRules(base)).toEqual({ keys: [], messages: [] });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

it("scopes review history to one origin and keeps the latest verdict per finding", () => {
  const base = dir();
  try {
    const file = path.join(base, "evals", "verdicts.jsonl");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const row = (o: Partial<Record<string, unknown>>) => `${JSON.stringify({ findingId: "GR-001", at: "2026-12-16T00:00:00Z", ...o })}`;
    fs.writeFileSync(
      file,
      [
        row({ runId: "r1", origin: "http://a", decision: "not-a-bug", detectors: ["control.dead"] }),
        row({ runId: "r1", origin: "http://a", decision: "bug", detectors: ["control.dead"] }), // newer, same finding
        row({ runId: "r2", origin: "http://b", decision: "not-a-bug", detectors: ["net.5xx"] }), // other app
        row({ runId: "r1", origin: "http://a", findingId: "GR-002", decision: "not-a-bug", detectors: ["console.error"] }),
        "{broken line",
      ].join("\n") + "\n",
    );
    const mine = reviews(base, "http://a");
    expect(mine).toHaveLength(2);
    expect(mine.find((v) => v.findingId === "GR-001")?.decision).toBe("bug");
    expect(mine.every((v) => v.detectors?.includes("control.dead") || v.detectors?.includes("console.error"))).toBe(true);
    expect(reviews(base, "http://b").map((v) => v.findingId)).toEqual(["GR-001"]);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

it("scores precision overall and per detector from binary verdicts only", () => {
  const rows = [
    { decision: "bug", detectors: ["control.dead"] },
    { decision: "bug", detectors: ["control.dead"] },
    { decision: "not-a-bug", detectors: ["control.dead", "console.error"] },
    { decision: "duplicate", detectors: ["net.5xx"] }, // not binary: excluded
  ];
  const score = precision(rows);
  expect(score.reviewed).toBe(3);
  expect(score.precision).toBeCloseTo(2 / 3);
  expect(score.byDetector["control.dead"]).toBeCloseTo(2 / 3);
  expect(score.byDetector["console.error"]).toBe(0);
  expect(score.byDetector["net.5xx"]).toBeUndefined(); // only non-binary verdicts: no score
  expect(precision([]).precision).toBeNull();
});
