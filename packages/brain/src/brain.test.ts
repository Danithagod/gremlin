import { mkdtempSync, readdirSync, readFileSync, rmSync, rmdirSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { checkBrainConnection, createBrain, GremlinBrain, labelSurfaceTask, missionStepTask, proposeMissionsTask, triageTask, type ModelAdapter } from "./index.js";
import { categorySchema, severitySchema } from "./tasks.js";

const task = labelSurfaceTask("heading Products", "Fallback");
const response = (text = '{"label":"Products","purpose":"Browse"}') => ({
  text, servedModel: "test", promptTokens: 2, completionTokens: 3, generationMs: 5,
});
const adapter = (complete: ModelAdapter["complete"]): ModelAdapter => ({ name: "test", complete });

describe("model call budget", () => {
  it("reserves attempts up front and never exceeds eight simultaneous requests", async () => {
    let active = 0;
    let maximum = 0;
    // 150 calls give the explore share 10 (7%, PRD 11.3).
    const brain = new GremlinBrain({ totalCalls: 150, adapter: adapter(async () => {
      maximum = Math.max(maximum, ++active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active--;
      return response();
    }) });
    const answers = await Promise.all(Array.from({ length: 24 }, () => brain.run(task)));
    expect(maximum).toBe(8);
    expect(answers.filter((r) => r.ok)).toHaveLength(10);
    expect(brain.budget().used).toBe(10);
    expect(brain.budget().shares.explore.used).toBe(10);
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
    const brain = new GremlinBrain({ totalCalls: 50, adapter: adapter(async ({ user }) =>
      user.includes("previous answer") ? response() : response("{}")) });
    expect((await brain.run(task)).ok).toBe(true);
    expect(brain.ledger().map((entry) => entry.ok)).toEqual([false, true]);
    expect(brain.budget().used).toBe(2);
  });

  it("leaves cache hits free and ignores cached values when disabled", async () => {
    const cacheDir = mkdtempSync(path.join(tmpdir(), "gremlin-brain-test-"));
    try {
      const marker = ["fw", "sample"].join("_");
      const brain = new GremlinBrain({ totalCalls: 20, cacheDir, adapter: adapter(async () =>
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
    const brain = new GremlinBrain({ totalCalls: 100, adapter: adapter(({ signal }) =>
      new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true }))) });
    const pending = Promise.all(Array.from({ length: 6 }, () => brain.run(task)));
    await Promise.resolve();
    brain.disable("stop requested");
    expect((await pending).every((answer) => !answer.ok)).toBe(true);
    expect(brain.budget().used).toBe(6);
    expect(brain.ledger()).toHaveLength(6);
  });

  it("retries a truncated answer once with double the cap and the same prompt", async () => {
    const seen: { maxTokens: number; repaired: boolean; reasoningEffort?: string }[] = [];
    const brain = new GremlinBrain({ totalCalls: 100, adapter: adapter(async ({ maxTokens, user, reasoningEffort }) => {
      seen.push({ maxTokens, repaired: user.includes("previous answer"), ...(reasoningEffort ? { reasoningEffort } : {}) });
      return seen.length === 1
        ? { ...response('{"label":"Prod'), finishReason: "length", reasoningChars: 4000 }
        : { ...response(), finishReason: "stop" };
    }) });
    const answer = await brain.run({ ...task, maxTokens: 600 });
    expect(answer.ok).toBe(true);
    expect(seen).toEqual([{ maxTokens: 600, repaired: false }, { maxTokens: 1200, repaired: false, reasoningEffort: "none" }]);
    expect(brain.ledger()[0]!.error).toMatch(/truncated at 600 tokens/);
  });
});

it("maps enum values outside the schema to the nearest known one", () => {
  expect(categorySchema.parse("functionality")).toBe("functional");
  expect(categorySchema.parse("UI")).toBe("layout");
  expect(categorySchema.parse("data integrity")).toBe("functional");
  expect(categorySchema.parse("something odd")).toBe("error");
  expect(categorySchema.parse("dead-control")).toBe("dead-control");
  expect(severitySchema.parse("major")).toBe("high");
  expect(severitySchema.parse("blocker")).toBe("critical");
  expect(severitySchema.parse("minor")).toBe("low");
  expect(() => categorySchema.parse(3)).toThrow();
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
  expect(triage("control.dead", "Apply the filter").fallback().isBug).toBe(false);
  expect(triage("control.dead", "Save settings").fallback().isBug).toBe(true);
});

it("has no hardcoded journey: without the model, missions are skipped and a journey is abandoned", () => {
  expect(proposeMissionsTask({ map: "s1: (no outgoing actions)", startSurfaceId: "s1" }).fallback().missions).toEqual([]);
  const step = missionStepTask({ goal: "", success: "", surfaceSummary: "", history: [],
    actions: [{ id: "1", kind: "click", label: "Click \"Next\"", risk: "safe" }],
  }).fallback();
  expect(step.actionId).toBe("abort");
});

describe("reasoning-only answers", () => {
  it("recovers the last JSON object from reasoning text", async () => {
    const { trailingJson } = await import("./adapters/direct.js");
    expect(trailingJson('Draft {"a":1} ... final answer: {"b":{"c":"x}"},"d":[1]}\n')).toBe('{"b":{"c":"x}"},"d":[1]}');
    expect(trailingJson("no json here")).toBe("");
    expect(trailingJson("broken {\"a\": }")).toBe("");
  });
});

describe("snapshot diff for judge-step", () => {
  it("lists removed and added lines as a multiset difference", async () => {
    const { snapshotDiff } = await import("./oracle-tasks.js");
    const d = snapshotDiff("a\n- cell \"1\"\n- cell \"1\"\nb", "a\n- cell \"1\"\n- cell \"2\"\nb");
    expect(d).toEqual({ removed: ['- cell "1"'], added: ['- cell "2"'] });
  });
});

describe("answer cache across ports", () => {
  it("reuses an answer for the same app on another local port, with this run's address in it", async () => {
    const cacheDir = mkdtempSync(path.join(tmpdir(), "gremlin-brain-port-"));
    try {
      let calls = 0;
      const answer = (origin: string) => `{"label":"Shop","purpose":"Browse ${origin}/cart"}`;
      const make = () =>
        new GremlinBrain({ totalCalls: 20, cacheDir, adapter: adapter(async ({ user }) => {
          calls++;
          return response(answer(/http:\/\/127\.0\.0\.1:\d+/.exec(user)![0]));
        }) });
      const first = await make().run(labelSurfaceTask("link Cart /url: http://127.0.0.1:4399/cart", "Fallback"));
      const second = await make().run(labelSurfaceTask("link Cart /url: http://127.0.0.1:4319/cart", "Fallback"));
      expect(first.cached).toBe(false);
      expect(second.cached).toBe(true);
      expect(calls).toBe(1);
      expect(second.value.purpose).toBe("Browse http://127.0.0.1:4319/cart");
    } finally {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  it("sends screenshots, and retries without them when the request is refused", async () => {
    const seen: number[] = [];
    const brain = new GremlinBrain({ totalCalls: 50, adapter: adapter(async ({ images }) => {
      seen.push(images?.length ?? 0);
      if (images?.length) throw new Error("HTTP 400");
      return response();
    }) });
    const res = await brain.run({ ...task, images: [{ mime: "image/png", base64: "AAAA" }] });
    expect(seen).toEqual([1, 0]);
    expect(res.ok).toBe(true);
    expect(res.call.vision).toBe(false);
  });

  it("does not ask again without the screenshot when the task needs it, and says so", async () => {
    const seen: number[] = [];
    const warnings: string[] = [];
    const brain = new GremlinBrain({ totalCalls: 20, log: (_l, m) => warnings.push(m), adapter: adapter(async ({ images }) => {
      seen.push(images?.length ?? 0);
      throw new Error("HTTP 400");
    }) });
    const res = await brain.run({ ...task, imagesRequired: true, images: [{ mime: "image/png", base64: "AAAA" }] });
    expect(seen).toEqual([1]);
    expect(res.ok).toBe(false);
    expect(warnings.join(" ")).toMatch(/refused the screenshot/);
  });

  it("never claims a screenshot was sent through a connection that cannot send one", async () => {
    const warnings: string[] = [];
    let got: number | undefined;
    const brain = new GremlinBrain({ totalCalls: 20, log: (_l, m) => warnings.push(m), adapter: { name: "opencode", vision: false, complete: async ({ images }) => {
      got = images?.length;
      return response();
    } } });
    const shot = [{ mime: "image/png" as const, base64: "AAAA" }];
    const res = await brain.run({ ...task, images: shot });
    expect(got).toBeUndefined();
    expect(res.call.vision).toBe(false);
    expect(warnings).toHaveLength(1);
    expect((await brain.run({ ...task, imagesRequired: true, images: shot })).ok).toBe(false);
  });

  it("keys the cache on the pictures only for tasks whose answer depends on them", async () => {
    const cacheDir = mkdtempSync(path.join(tmpdir(), "gremlin-brain-test-"));
    try {
      let calls = 0;
      const brain = new GremlinBrain({ totalCalls: 100, cacheDir, adapter: adapter(async () => (calls++, response())) });
      const shot = (b: string) => [{ mime: "image/png" as const, base64: b }];
      await brain.run({ ...task, images: shot("AAAA") });
      expect((await brain.run({ ...task, images: shot("BBBB") })).cached).toBe(true);
      await brain.run({ ...task, imagesInKey: true, images: shot("AAAA") });
      expect((await brain.run({ ...task, imagesInKey: true, images: shot("AAAA") })).cached).toBe(true);
      expect((await brain.run({ ...task, imagesInKey: true, images: shot("BBBB") })).cached).toBe(false);
      expect(calls).toBe(3);
    } finally {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });
});
