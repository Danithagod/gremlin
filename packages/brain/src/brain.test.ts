import { mkdtempSync, readdirSync, readFileSync, rmSync, rmdirSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { checkBrainConnection, createBrain, GremlinBrain, labelSurfaceTask, missionStepTask, triageTask, type ModelAdapter } from "./index.js";

const task = labelSurfaceTask("heading Products", "Fallback");
const response = (text = '{"label":"Products","purpose":"Browse"}') => ({
  text, servedModel: "test", promptTokens: 2, completionTokens: 3, generationMs: 5,
});
const adapter = (complete: ModelAdapter["complete"]): ModelAdapter => ({ name: "test", complete });

describe("model call budget", () => {
  it("reserves attempts up front and never exceeds four simultaneous requests", async () => {
    let active = 0;
    let maximum = 0;
    const brain = new GremlinBrain({ totalCalls: 20, adapter: adapter(async () => {
      maximum = Math.max(maximum, ++active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active--;
      return response();
    }) });
    const answers = await Promise.all(Array.from({ length: 24 }, () => brain.run(task)));
    expect(maximum).toBe(4);
    expect(answers.filter((r) => r.ok)).toHaveLength(5);
    expect(brain.budget().used).toBe(5);
    expect(brain.budget().shares.explore.used).toBe(5);
  });

  it("rejects retries that would overspend the last call", async () => {
    let tries = 0;
    const brain = new GremlinBrain({ totalCalls: 1, adapter: adapter(async () => {
      tries++;
      return response("bad");
    }) });
    expect((await brain.run({ ...task, phase: "report" })).value.label).toBe("Fallback");
    expect(tries).toBe(1);
    expect(brain.budget().remaining).toBe(0);
  });

  it("repairs a malformed answer only once, recording each attempt", async () => {
    const brain = new GremlinBrain({ totalCalls: 20, adapter: adapter(async ({ user }) =>
      user.includes("previous answer") ? response() : response("{}")) });
    expect((await brain.run(task)).ok).toBe(true);
    expect(brain.ledger().map((entry) => entry.ok)).toEqual([false, true]);
    expect(brain.budget().used).toBe(2);
  });

  it("leaves cache hits free and ignores cached values when disabled", async () => {
    const cacheDir = mkdtempSync(path.join(tmpdir(), "gremlin-brain-test-"));
    try {
      const marker = ["fw", "sample"].join("_");
      const brain = new GremlinBrain({ totalCalls: 5, cacheDir, adapter: adapter(async () =>
        response(JSON.stringify({ label: "Catalog", purpose: marker }))) });
      await brain.run(task);
      const cached = await brain.run(task);
      expect(cached.cached).toBe(true);
      expect(brain.budget().used).toBe(1);
      expect(readFileSync(path.join(cacheDir, readdirSync(cacheDir)[0]!), "utf8").includes(marker)).toBe(false);
      const off = new GremlinBrain({ totalCalls: 5, cacheDir });
      expect((await off.run(task)).value.label).toBe("Fallback");
      expect(off.ledger()).toHaveLength(0);
    } finally {
      for (const file of readdirSync(cacheDir)) rmSync(path.join(cacheDir, file));
      rmdirSync(cacheDir);
    }
  });

  it("turns off on rate limits without exposing response text", async () => {
    const brain = new GremlinBrain({ totalCalls: 20, adapter: adapter(async () => {
      throw new Error("HTTP 429 provider-specific details");
    }) });
    await brain.run(task);
    await brain.run(task);
    expect(brain.ledger().map((r) => r.error)).toEqual(["HTTP 429"]);
    expect(brain.budget().off).toBe(true);
  });

  it("obeys an explicit off setting even when an adapter is supplied", async () => {
    const brain = createBrain({ env: { GREMLIN_BRAIN: "off" }, totalCalls: 20, adapter: adapter(async () => response()) });
    expect((await brain.run(task)).value.label).toBe("Fallback");
    expect(brain.budget().used).toBe(0);
  });

  it("does not spend on expired tasks or past a run deadline", async () => {
    const brain = new GremlinBrain({ totalCalls: 20, adapter: adapter(async () => response()) });
    await brain.run({ ...task, deadlineAt: 0 });
    brain.setDeadline(0);
    await brain.run(task);
    expect(brain.budget().used).toBe(0);
    expect((await checkBrainConnection({ GREMLIN_BRAIN: "off" })).ok).toBe(false);
  });

  it("cancels in-flight calls on stop without retrying queued tasks", async () => {
    const brain = new GremlinBrain({ totalCalls: 50, adapter: adapter(({ signal }) =>
      new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true }))) });
    const pending = Promise.all(Array.from({ length: 6 }, () => brain.run(task)));
    await Promise.resolve();
    brain.disable("stop requested");
    expect((await pending).every((answer) => !answer.ok)).toBe(true);
    expect(brain.budget().used).toBe(4);
    expect(brain.ledger()).toHaveLength(4);
  });
});

it("uses only matching review examples and preserves concrete low-weight issues when offline", () => {
  const examples = [{ detector: "a11y.violation", title: "Icon", decision: "bug" },
    { detector: "unrelated", title: "Other", decision: "bug" }];
  const triage = (detector: string, message = "Missing label") => triageTask({
    signals: [{ detector, weight: 0.3, message }], stepTrail: [], pageSummary: "", examples,
  });
  const check = triage("a11y.violation");
  expect(check.user).toContain("Icon");
  expect(check.user).not.toContain("unrelated");
  expect(check.fallback()).toMatchObject({ isBug: true, category: "accessibility" });
  expect(triage("layout.broken-image").fallback().isBug).toBe(true);
  expect(triage("control.dead", "Apply price filter").fallback().isBug).toBe(false);
  expect(triage("control.dead", "Apply coupon").fallback().isBug).toBe(true);
});

it("avoids repeating form fields with an observed screen suffix in the history", () => {
  const result = missionStepTask({ goal: "", success: "", surfaceSummary: "", history: ["Fill name -> s4"],
    actions: [
      { id: "1", kind: "fill", label: "Fill name", risk: "safe" },
      { id: "2", kind: "fill", label: "Fill address", risk: "safe" },
    ],
  }).fallback();
  expect(result.actionId).toBe("2");
});
