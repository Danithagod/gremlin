import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ComponentSample, ComponentStyle, Target } from "@gremlin/core";
import { emptyBudgetState, type Brain, type BrainTask } from "@gremlin/brain";
import { DesignLog } from "./design-review.js";
import {
  DesignSystemLearner, acceptSystem, acceptVariant, deltaE, designMarkdown, isNear, loadAccepted, styleDiffs,
} from "./design-system.js";
import { loadDesignReference } from "./design-reference.js";

const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-ds-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const PRIMARY: ComponentStyle = { bg: "#2563eb", fg: "#ffffff", border: "none", font: "inter", size: 14, weight: 600, radius: 8, height: 40, padX: 16 };
const SECONDARY: ComponentStyle = { ...PRIMARY, bg: "#ffffff", fg: "#111827", border: "1px #d1d5db" };
const button = (style: ComponentStyle, text: string): ComponentSample => ({ kind: "button", style, text, selector: "button", box: { x: 10, y: 10, w: 120, h: style.height } });

/** A target that samples what it is given and writes a stand-in crop for each new style. */
const target = {
  kind: "web",
  designComponents: async () => ({ url: "", viewport: { width: 1280, height: 800 }, components: [] }),
  designCrop: async (_boxes: unknown, _label: string, out: string) => (fs.mkdirSync(path.dirname(out), { recursive: true }), fs.writeFileSync(out, "png"), true),
} as unknown as Target;
/** One that takes no crops at all. */
const blind = { kind: "web", designComponents: target.designComponents } as unknown as Target;

function brainSaying(verdicts: string[]): Brain & { seen: BrainTask<unknown>[] } {
  const state = emptyBudgetState(100);
  const seen: BrainTask<unknown>[] = [];
  return {
    seen,
    async run<T>(task: BrainTask<T>) {
      seen.push(task as BrainTask<unknown>);
      const v = verdicts.shift();
      if (!v) return { ok: false, value: task.fallback(), cached: false, call: {} as never };
      return { ok: true, value: task.schema.parse({ verdict: v, title: "Primary button colour drifts", reason: "Same role, near-miss colour", fix: "Use #2563eb" }) as T, cached: false, call: {} as never };
    },
    budget: () => state,
    ledger: () => [],
    disable() {},
  };
}

describe("comparing component styles", () => {
  it("measures colour difference the way people see it", () => {
    expect(deltaE("#2563eb", "#2563eb")).toBe(0);
    expect(deltaE("#2563eb", "#2564eb")).toBeLessThan(1);
    expect(deltaE("#2563eb", "#3b82f6")).toBeGreaterThan(5);
    expect(deltaE("#ffffff", "#000000")).toBeGreaterThan(90);
    expect(deltaE("#2563eb", "none")).toBe(Infinity);
  });

  it("calls one or two small differences a near-duplicate, and a different role not", () => {
    expect(styleDiffs(PRIMARY, PRIMARY)).toEqual([]);
    expect(styleDiffs({ ...PRIMARY, bg: "#2564eb" }, PRIMARY)).toEqual([]); // under ΔE 1: the same colour
    expect(isNear(styleDiffs({ ...PRIMARY, bg: "#1d4ed8" }, PRIMARY))).toBe(true);
    expect(isNear(styleDiffs({ ...PRIMARY, radius: 6, height: 38 }, PRIMARY))).toBe(true);
    expect(isNear(styleDiffs({ ...PRIMARY, font: "arial" }, PRIMARY))).toBe(true);
    expect(isNear(styleDiffs(SECONDARY, PRIMARY))).toBe(false); // background, text and border: a different role
    expect(isNear(styleDiffs({ ...PRIMARY, height: 56 }, PRIMARY))).toBe(false); // 16 px is a different size, not a slip
    expect(isNear(styleDiffs({ ...PRIMARY, height: 42 }, PRIMARY))).toBe(false); // 2 px of height is content, not a difference
    expect(isNear(styleDiffs({ ...PRIMARY, size: 18 }, PRIMARY))).toBe(false); // 4 px of type is another step of the scale
    expect(isNear(styleDiffs({ ...PRIMARY, size: 15, weight: 700 }, PRIMARY))).toBe(false); // size and weight together: a text style
  });
});

describe("learning across screens", () => {
  it("finds the primary button drawn slightly differently on one page, and keeps the secondary button as a variant", async () => {
    const learner = new DesignSystemLearner(target, { storeRoot: tmp(), baseDir: tmp(), accepted: null });
    await learner.add("http://app.test/", [button(PRIMARY, "Add to cart"), button(SECONDARY, "Details")]);
    await learner.add("http://app.test/cart", [button(PRIMARY, "Checkout"), button(SECONDARY, "Remove")]);
    await learner.add("http://app.test/checkout", [button({ ...PRIMARY, bg: "#2a5fd9", radius: 6 }, "Place order")]);
    const { candidates } = learner.analyse();
    expect(candidates).toHaveLength(1);
    expect(candidates[0]!.entry.pages).toEqual(["/checkout"]);
    expect(candidates[0]!.established.pages).toEqual(["/", "/cart"]);
    expect(candidates[0]!.diffs.map((d) => d.prop).sort()).toEqual(["bg", "radius"]);
  });

  it("asks the model once per candidate and turns drift into a design issue with both pages", async () => {
    const root = tmp();
    const learner = new DesignSystemLearner(target, { storeRoot: root, baseDir: tmp(), accepted: null });
    await learner.add("http://app.test/", [button(PRIMARY, "Add to cart")]);
    await learner.add("http://app.test/cart", [button(PRIMARY, "Checkout")]);
    await learner.add("http://app.test/checkout", [button({ ...PRIMARY, bg: "#2a5fd9" }, "Place order")]);
    const log = new DesignLog(root);
    const brain = brainSaying(["drift"]);
    const issues = await learner.judge(brain, log, { deadlineAt: Date.now() + 5000 });
    expect(brain.seen.map((t) => t.name)).toEqual(["component-drift"]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ basis: "measured", url: "http://app.test/checkout", fix: "Use #2563eb" });
    expect(issues[0]!.facts[0]!.kind).toBe("component-drift");
    expect(issues[0]!.compare?.label).toContain("/, /cart");
    const system = learner.write();
    expect(system.variants.map((v) => v.name)).toEqual(["button-1"]);
    expect(system.drift[0]).toMatchObject({ status: "drift", issueId: issues[0]!.id });
    expect(fs.readFileSync(path.join(root, "DESIGN.md"), "utf8")).toContain("Don't: the button \"Place order\" on /checkout");
  });

  it("keeps a candidate the model calls an intended variant as part of the system, and lists it without the model", async () => {
    const make = async () => {
      const learner = new DesignSystemLearner(target, { storeRoot: tmp(), baseDir: tmp(), accepted: null });
      await learner.add("http://app.test/", [button(PRIMARY, "Save")]);
      await learner.add("http://app.test/a", [button(PRIMARY, "Save")]);
      await learner.add("http://app.test/danger", [button({ ...PRIMARY, bg: "#dc2626" }, "Delete")]);
      return learner;
    };
    // #dc2626 is far from #2563eb: not a near-duplicate at all.
    expect((await make()).analyse().candidates).toHaveLength(0);
    const small = new DesignSystemLearner(target, { storeRoot: tmp(), baseDir: tmp(), accepted: null });
    await small.add("http://app.test/", [button(PRIMARY, "Save")]);
    await small.add("http://app.test/a", [button(PRIMARY, "Save")]);
    await small.add("http://app.test/compact", [button({ ...PRIMARY, height: 36, padX: 12 }, "Filter")]);
    await small.judge(brainSaying(["variant"]), new DesignLog(tmp()), { deadlineAt: Date.now() + 5000 });
    const sys = small.write();
    expect(sys.drift).toEqual([]);
    expect(sys.variants.map((v) => v.style.height).sort()).toEqual([36, 40]);
    // With the model off the candidate stays a candidate: listed, never an issue.
    const off = new DesignSystemLearner(target, { storeRoot: tmp(), baseDir: tmp(), accepted: null });
    await off.add("http://app.test/", [button(PRIMARY, "Save")]);
    await off.add("http://app.test/a", [button(PRIMARY, "Save")]);
    await off.add("http://app.test/compact", [button({ ...PRIMARY, height: 36 }, "Filter")]);
    expect(await off.judge(brainSaying([]), new DesignLog(tmp()), { deadlineAt: Date.now() + 5000 })).toEqual([]);
    expect(off.write().drift[0]!.status).toBe("unsure");
  });

  it("does not ask about a near-duplicate without a picture of both", async () => {
    const learner = new DesignSystemLearner(blind, { storeRoot: tmp(), baseDir: tmp(), accepted: null });
    await learner.add("http://app.test/", [button(PRIMARY, "Save")]);
    await learner.add("http://app.test/a", [button(PRIMARY, "Save")]);
    await learner.add("http://app.test/b", [button({ ...PRIMARY, height: 37 }, "Go")]);
    const brain = brainSaying(["drift"]);
    expect(await learner.judge(brain, new DesignLog(tmp()), { deadlineAt: Date.now() + 5000 })).toEqual([]);
    expect(brain.seen).toEqual([]);
    expect(learner.write().drift[0]).toMatchObject({ status: "candidate", reason: expect.stringContaining("Not judged") });
  });

  it("crops a style on its next page when the page it first appeared on had no room left", async () => {
    const learner = new DesignSystemLearner(target, { storeRoot: tmp(), baseDir: tmp(), accepted: null });
    // Nine new styles on one screen: only eight get a crop there.
    const nine = Array.from({ length: 9 }, (_, i) => button({ ...PRIMARY, radius: i * 3 }, `B${i}`));
    await learner.add("http://app.test/", nine);
    const ninth = () => learner.write().variants.find((v) => v.style.radius === 24);
    expect(ninth()?.crop).toBeUndefined();
    await learner.add("http://app.test/other", [nine[8]!]);
    expect(ninth()?.crop).toMatch(/components\/V9\.png$/);
  });
});

describe("accepting the system", () => {
  it("writes gremlin.design.json and DESIGN.md, then reports drift from the accepted variants from the first screen", async () => {
    const project = tmp();
    const run = tmp();
    const learner = new DesignSystemLearner(target, { storeRoot: run, baseDir: tmp(), accepted: null });
    await learner.add("http://app.test/", [button(PRIMARY, "Buy")]);
    await learner.add("http://app.test/b", [button(PRIMARY, "Buy")]);
    const system = learner.write();
    expect(acceptSystem(project, system, ".gremlin/runs/x/").files).toEqual(["gremlin.design.json", "DESIGN.md"]);
    expect(fs.readFileSync(path.join(project, "DESIGN.md"), "utf8")).toContain("Accepted from what Gremlin learned");
    const accepted = loadAccepted(project)!;
    expect(accepted.components).toHaveLength(1);
    // The accepted tokens become the design reference for the page-by-page review.
    expect(loadDesignReference(project)?.colors).toContain("#2563eb");

    const next = new DesignSystemLearner(target, { storeRoot: tmp(), baseDir: tmp(), accepted });
    await next.add("http://app.test/new", [button({ ...PRIMARY, size: 13 }, "Buy")]);
    const { candidates } = next.analyse();
    expect(candidates).toHaveLength(1);
    expect(candidates[0]!.established.accepted).toBe(true);
  });

  it("adds an accepted drift issue to the system as an intended variant", async () => {
    const project = tmp();
    const learner = new DesignSystemLearner(target, { storeRoot: tmp(), baseDir: tmp(), accepted: null });
    await learner.add("http://app.test/", [button(PRIMARY, "Buy")]);
    await learner.add("http://app.test/b", [button(PRIMARY, "Buy")]);
    await learner.add("http://app.test/c", [button({ ...PRIMARY, weight: 700 }, "Buy now")]);
    await learner.judge(brainSaying(["drift"]), new DesignLog(tmp()), { deadlineAt: Date.now() + 5000 });
    const system = learner.write();
    expect(acceptVariant(project, system, system.drift[0]!.issueId!)).toBe(true);
    expect(loadAccepted(project)!.components.map((c) => c.style.weight)).toEqual([700]);
    expect(acceptVariant(project, system, "DS-999")).toBe(false);
    expect(designMarkdown(system, { cropBase: "" })).toContain("### Buttons");
  });
});
