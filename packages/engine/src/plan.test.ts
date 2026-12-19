import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Action, Finding, Observation, Target } from "@gremlin/core";
import { emptyBudgetState, type Brain, type BrainTask } from "@gremlin/brain";
import { StateGraph } from "./graph.js";
import { StepLog } from "./steps.js";
import { loadDeclared } from "./declared.js";
import {
  PLAN_FILE, WHOLE_APP, answerQuestions, isYes, loadPlan, makePlan, normalisePlan, orderFeatures, featureOf,
  replan, resolvePlanResult, reviewPlan, runCoverage, savePlan, sameScenario, scenarioOrder, screenCoverage, teamNotes, type Plan,
} from "./plan.js";

const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-plan-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function brainAnswering(answers: Record<string, unknown[]>): Brain & { tasks: string[] } {
  const state = emptyBudgetState(100);
  const tasks: string[] = [];
  return {
    tasks,
    async run<T>(task: BrainTask<T>) {
      tasks.push(task.name);
      const answer = answers[task.name]?.shift();
      if (answer === undefined) return { ok: false, value: task.fallback(), cached: false, call: { error: "model off" } as never };
      return { ok: true, value: task.schema.parse(answer) as T, cached: false, call: {} as never };
    },
    budget: () => state,
    ledger: () => [],
    disable() {},
  };
}

const MODEL_PLAN = {
  app: "A small shop that sells household goods.",
  features: [
    { id: "Checkout", name: "Checkout", pages: ["/checkout", "/confirmation"], dependsOn: ["cart"], scenarios: [{ title: "Order", goal: "Place an order", success: "A confirmation shows", kind: "HAPPY", risk: "high" }] },
    { id: "catalog", name: "Catalog", pages: ["http://127.0.0.1:4000/", "/products/:id"], dependsOn: ["nope"], scenarios: [] },
    { id: "cart", name: "Cart", pages: ["/cart"], dependsOn: ["catalog"], scenarios: [{ title: "Zero", goal: "Set a quantity to 0", success: "The item is removed", kind: "edge", risk: "medium" }] },
  ],
  questions: [
    { id: "coupon", question: "Should a coupon lower the total?", why: "Decides if Apply coupon is broken", default: "yes", claim: { page: "/cart", claim: "Applying a valid coupon lowers the total" } },
    { id: "limit", question: "Is there a maximum quantity?", default: "no" },
  ],
};

describe("the plan file", () => {
  it("normalises pages and ids, drops unknown dependencies, and orders features after what they need", () => {
    const plan = normalisePlan(MODEL_PLAN);
    expect(plan.features.map((f) => f.id)).toEqual(["checkout", "catalog", "cart"]);
    expect(plan.features[1]!.pages).toEqual(["/", "/products/*"]);
    expect(plan.features[1]!.dependsOn).toEqual([]);
    expect(plan.features[0]!.scenarios[0]).toMatchObject({ id: "checkout/1", kind: "happy" });
    expect(orderFeatures(plan.features).map((f) => f.id)).toEqual(["catalog", "cart", "checkout"]);
    expect(featureOf(plan, "http://127.0.0.1:4000/products/12")?.id).toBe("catalog");
    expect(featureOf(plan, "http://127.0.0.1:4000/about")).toBeUndefined();
  });

  it("tells the screens of a hash-routed app apart", () => {
    // Port (19 Dec): every screen read as "/", so every feature counted the same controls.
    const plan = normalisePlan({ app: "A portfolio", features: [
      { id: "home", name: "Home", pages: ["/"], scenarios: [] },
      { id: "work", name: "Work", pages: ["/#/work", "http://127.0.0.1:5180/#/work/project-one"], scenarios: [] },
    ], questions: [] });
    expect(plan.features[1]!.pages).toEqual(["/work", "/work/project-one"]);
    expect(featureOf(plan, "http://127.0.0.1:5180/#/work/project-one")?.id).toBe("work");
    expect(featureOf(plan, "http://127.0.0.1:5180/")?.id).toBe("home");
    expect(featureOf(plan, "http://127.0.0.1:5180/#/feed")).toBeUndefined();
  });

  it("breaks a dependency cycle in file order instead of looping", () => {
    const plan = normalisePlan({ app: "", features: [{ id: "a", name: "A", pages: [], dependsOn: ["b"] }, { id: "b", name: "B", pages: [], dependsOn: ["a"] }] });
    expect(orderFeatures(plan.features).map((f) => f.id)).toEqual(["b", "a"]);
  });

  it("turns a yes to a question with a claim into a declared claim, and keeps answers when planning again", () => {
    const root = tmp();
    savePlan(root, normalisePlan(MODEL_PLAN));
    const r = answerQuestions(root, [{ id: "coupon", answer: "Yes, 10% off with SAVE10" }, { id: "limit", answer: "no" }, { id: "ghost", answer: "?" }]);
    expect(r.unknown).toEqual(["ghost"]);
    expect(r.declared).toHaveLength(1);
    expect(loadDeclared(root).claims[0]).toMatchObject({ page: "/cart", claim: "Applying a valid coupon lowers the total" });
    // Answering again replaces the same declared claim, it does not add a second one.
    answerQuestions(root, [{ id: "coupon", answer: "yes" }]);
    expect(loadDeclared(root).claims).toHaveLength(1);
    const again = replan(root)!;
    expect(again.features).toEqual([]);
    expect(again.questions.map((q) => q.id)).toEqual(["coupon", "limit"]);
    expect(isYes("No")).toBe(false);
    expect(isYes("yeah it should")).toBe(true);
  });

  it("saves the team's check: answers, flows left out, flows added, and what is meant to be that way", () => {
    const root = tmp();
    savePlan(root, normalisePlan({ ...MODEL_PLAN, profile: { measured: { routing: "hash", screens: 5, movingParts: true, media: ["canvas"], signIn: false }, audience: "art lovers", character: "a gallery", intentional: ["Faint captions"], intended: [] } }));
    const first = loadPlan(root).plan!;
    const left = first.features[0]!.scenarios[0]!.id;
    const feature = first.features[1]!.id;
    const r = reviewPlan(root, {
      answers: [{ id: "coupon", answer: "yes" }],
      skip: [left],
      added: [{ feature, title: "Apply a coupon, then remove it" }, { feature: "nowhere", title: "Lost" }],
      intended: ["Faint captions", "The cursor trail"],
      character: "An art gallery you scroll through",
    });
    expect(r.declared).toHaveLength(1);
    const plan = loadPlan(root).plan!;
    expect(plan.features[0]!.scenarios[0]!.skip).toBe(true);
    const added = plan.features[1]!.scenarios.at(-1)!;
    expect(added).toMatchObject({ title: "Apply a coupon, then remove it", byTeam: true, kind: "happy", risk: "high" });
    expect(added.id).toMatch(new RegExp(`^${feature}/\\d+$`));
    expect(plan.features.flatMap((f) => f.scenarios).some((s) => s.title === "Lost")).toBe(false);
    expect(plan.profile).toMatchObject({ intended: ["Faint captions", "The cursor trail"], character: "An art gallery you scroll through", audience: "art lovers", reviewed: true });
    expect(plan.profile!.measured).toMatchObject({ routing: "hash", screens: 5, movingParts: true, media: ["canvas"] });
    // Ticking a flow back on runs it again; adding the same flow twice keeps one.
    reviewPlan(root, { skip: [], added: [{ feature, title: "Apply a coupon, then remove it" }] });
    const again = loadPlan(root).plan!;
    expect(again.features[0]!.scenarios[0]!.skip).toBeUndefined();
    expect(again.features[1]!.scenarios.filter((s) => s.byTeam)).toHaveLength(1);
    expect(teamNotes(again)).toContain("Intended: The cursor trail");
    expect(teamNotes(again)).toMatch(/Answer: yes/);
    expect(teamNotes(normalisePlan({ features: [] }))).toBe("");
  });
});

describe("making the plan", () => {
  const graph = () => {
    const g = new StateGraph();
    g.addNode({ id: "s1", fingerprint: "a", summary: "Products", payload: {} }, 0, "http://127.0.0.1:4000/");
    g.addNode({ id: "s2", fingerprint: "b", summary: "Your cart", payload: {} }, 1, "http://127.0.0.1:4000/cart");
    return g;
  };

  it("writes the model's plan to the project and follows the file on the next run without asking", async () => {
    const root = tmp();
    const brain = brainAnswering({ "plan-app": [MODEL_PLAN] });
    const first = await makePlan({ projectRoot: root, brain, graph: graph(), useFile: true, log() {} });
    expect(first.reused).toBe(false);
    expect(loadPlan(root).plan?.features).toHaveLength(3);
    const second = await makePlan({ projectRoot: root, brain, graph: graph(), useFile: true, log() {} });
    expect(second.reused).toBe(true);
    expect(brain.tasks).toEqual(["plan-app"]);
  });

  it("writes a site profile from what code measured and what the model read, keeping what the team confirmed", async () => {
    const root = tmp();
    const g = new StateGraph();
    g.addNode({ id: "s1", fingerprint: "a", summary: "Home", payload: {} }, 0, "http://127.0.0.1:4000/#/");
    g.addNode({ id: "s2", fingerprint: "b", summary: "Work", payload: {} }, 1, "http://127.0.0.1:4000/#/work");
    const answer = { ...MODEL_PLAN, profile: { audience: "Studios hiring", character: "A portfolio meant to feel like a film", intentional: ["Text that fades in slowly"] } };
    const made = await makePlan({ projectRoot: root, brain: brainAnswering({ "plan-app": [answer] }), graph: g, useFile: true, facts: { movingParts: true, media: ["canvas"], stepMs: 1250 }, log() {} });
    expect(made.plan!.profile).toMatchObject({
      measured: { routing: "hash", screens: 2, movingParts: true, media: ["canvas"], signIn: false, stepMs: 1250 },
      audience: "Studios hiring", intentional: ["Text that fades in slowly"], intended: [],
    });
    reviewPlan(root, { intended: ["Text that fades in slowly"] });
    const again = await makePlan({ projectRoot: root, brain: brainAnswering({ "plan-app": [answer] }), graph: g, useFile: true, replan: true, log() {} });
    expect(again.plan!.profile!.intended).toEqual(["Text that fades in slowly"]);
  });

  it("does not follow or overwrite a plan made for another app in the same folder", async () => {
    const root = tmp();
    const brain = brainAnswering({ "plan-app": [MODEL_PLAN, MODEL_PLAN] });
    await makePlan({ projectRoot: root, brain, graph: graph(), useFile: true, url: "http://127.0.0.1:4000/", log() {} });
    expect(loadPlan(root).plan?.origin).toBe("http://127.0.0.1:4000");
    const docs = await makePlan({ projectRoot: root, brain, graph: graph(), useFile: true, url: "http://localhost:5174/", log() {} });
    expect(docs.reused).toBe(false);
    expect(docs.plan?.origin).toBe("http://localhost:5174");
    expect(loadPlan(root).plan?.origin).toBe("http://127.0.0.1:4000");
  });

  it("plans again, keeping answers, when most screens seen now are outside every planned feature", async () => {
    const root = tmp();
    const blank = { app: "A page that did not render", features: [{ id: "root", name: "Root page", pages: ["/"] }], questions: [{ id: "q", question: "Is login required?", default: "no" }] };
    const brain = brainAnswering({ "plan-app": [blank, MODEL_PLAN] });
    await makePlan({ projectRoot: root, brain, graph: graph(), useFile: true, url: "http://127.0.0.1:4000/", log() {} });
    answerQuestions(root, [{ id: "q", answer: "yes" }]);
    const grown = graph();
    grown.addNode({ id: "s3", fingerprint: "c", summary: "Checkout", payload: {} }, 2, "http://127.0.0.1:4000/checkout");
    grown.addNode({ id: "s4", fingerprint: "d", summary: "Account", payload: {} }, 2, "http://127.0.0.1:4000/account");
    const again = await makePlan({ projectRoot: root, brain, graph: grown, useFile: true, url: "http://127.0.0.1:4000/", log() {} });
    expect(again.reused).toBe(false);
    expect(again.plan?.features).toHaveLength(3);
    expect(again.plan?.questions.find((q) => q.id === "q")?.answer).toBe("yes");
    // Too few screens to judge (two, both planned now): the new plan is followed.
    expect((await makePlan({ projectRoot: root, brain, graph: graph(), useFile: true, url: "http://127.0.0.1:4000/", log() {} })).reused).toBe(true);
  });

  it("neither reads nor writes the project's file when told not to (the eval)", async () => {
    const root = tmp();
    savePlan(root, normalisePlan(MODEL_PLAN));
    const before = fs.readFileSync(path.join(root, PLAN_FILE), "utf8");
    const brain = brainAnswering({ "plan-app": [{ ...MODEL_PLAN, app: "Something else" }] });
    const r = await makePlan({ projectRoot: root, brain, graph: graph(), useFile: false, log() {} });
    expect(r.plan?.app).toBe("Something else");
    expect(fs.readFileSync(path.join(root, PLAN_FILE), "utf8")).toBe(before);
  });

  it("has no plan when the model names no features", async () => {
    const r = await makePlan({ projectRoot: tmp(), brain: brainAnswering({}), graph: graph(), useFile: true, log() {} });
    expect(r.plan).toBeNull();
  });
});

describe("scenario order", () => {
  it("runs the riskiest, deepest main path first, then its feature's riskiest edge, then one scenario per feature in turn, riskier rounds first", () => {
    const sc = (title: string, kind: string, risk: string) => ({ title, goal: title, success: "ok", kind, risk });
    const plan = normalisePlan({
      app: "",
      features: [
        { id: "catalog", name: "Catalog", pages: ["/"], scenarios: [sc("Browse", "happy", "low"), sc("Empty search", "edge", "medium")] },
        { id: "cart", name: "Cart", pages: ["/cart"], dependsOn: ["catalog"], scenarios: [sc("Add one", "happy", "medium"), sc("Zero quantity", "edge", "high")] },
        { id: "checkout", name: "Checkout", pages: ["/checkout"], dependsOn: ["cart"], scenarios: [sc("Buy", "happy", "high"), sc("Bad email", "hostile", "high"), sc("Back after paying", "edge", "medium")] },
        { id: "confirmation", name: "Confirmation", pages: ["/confirmation"], dependsOn: ["checkout"], scenarios: [sc("Keep shopping", "happy", "low")] },
        { id: "contact", name: "Contact", pages: ["/contact"], scenarios: [sc("Send", "happy", "high"), sc("Long text", "hostile", "low")] },
      ],
    });
    expect(scenarioOrder(plan.features).map((s) => s.title)).toEqual([
      "Buy", // the deepest main path, a journey through catalog and cart too
      "Bad email", "Zero quantity", "Empty search", "Send", // round one: every feature once, deeper first
      "Back after paying", "Add one", // round two
      "Keep shopping", "Browse", "Long text", // low risk, in turn
    ]);
  });

  it("puts a scenario that repeats one of its feature's last, so another feature gets the turn", () => {
    const sc = (title: string, kind: string, risk: string) => ({ title, goal: title, success: "ok", kind, risk });
    const plan = normalisePlan({
      app: "",
      features: [
        { id: "cart", name: "Cart", pages: ["/cart"], scenarios: [sc("View cart after adding a product", "happy", "high"), sc("Add same item twice and inspect cart", "edge", "high"), sc("Add the same product twice", "edge", "high"), sc("Reload cart after adding an item", "edge", "high")] },
        { id: "checkout", name: "Checkout", pages: ["/checkout"], dependsOn: ["cart"], scenarios: [sc("Place an order", "happy", "medium"), sc("Invalid email at checkout", "hostile", "high")] },
      ],
    });
    expect(scenarioOrder(plan.features).map((s) => s.title)).toEqual([
      "View cart after adding a product",
      "Invalid email at checkout", // round one, deeper feature first
      "Add same item twice and inspect cart", // the first main path did not use cart's turn
      "Place an order", "Reload cart after adding an item", // round two
      "Add the same product twice", // a repeat of the second cart scenario
    ]);
    expect(sameScenario({ title: "Add same item twice and inspect cart" }, { title: "Add the same product twice" })).toBe(true);
    expect(sameScenario({ title: "View cart after adding a product" }, { title: "Reload cart after adding an item" })).toBe(false);
  });

  it("leaves out unticked scenarios and runs the team's own flows right after the first main path", () => {
    const sc = (title: string, kind: string, risk: string, extra = {}) => ({ title, goal: title, success: "ok", kind, risk, ...extra });
    const plan = normalisePlan({
      app: "",
      features: [
        { id: "catalog", name: "Catalog", pages: ["/"], scenarios: [sc("Browse", "happy", "low"), sc("Empty search", "edge", "medium", { skip: true })] },
        { id: "cart", name: "Cart", pages: ["/cart"], dependsOn: ["catalog"], scenarios: [sc("Add one", "happy", "high"), sc("Apply a coupon", "happy", "high", { byTeam: true })] },
      ],
    });
    expect(scenarioOrder(plan.features).map((s) => s.title)).toEqual(["Add one", "Apply a coupon", "Browse"]);
  });
});

describe("coverage", () => {
  const act = (id: string, label: string, risk: Action["risk"] = "safe", kind: Action["kind"] = "click"): Action => ({ id, kind, label, risk, payload: {} });

  it("tries each untried safe control on the feature's screens once, staying on the screen while it does not change", async () => {
    const g = new StateGraph();
    g.addNode({ id: "s1", fingerprint: "a", summary: "", payload: {} }, 0, "http://app.test/");
    g.addNode({ id: "s2", fingerprint: "b", summary: "", payload: {} }, 1, "http://app.test/cart");
    const toCart = act("go-cart", 'Click "Cart"');
    g.addEdge({ from: "s1", to: "s2", actionId: "go-cart", actionLabel: 'Click "Cart"', stepId: "st_1", action: toCart });
    const onCart = [act("coupon", 'Click "Apply coupon"'), act("clear", 'Click "Empty cart"', "destructive"), act("qty", 'Fill "Qty"', "safe", "fill"), act("checkout", 'Click "Checkout"')];
    let at = "s1";
    const performed: string[] = [];
    const target = {
      kind: "web",
      reset: async () => { at = "s1"; performed.push("reset"); },
      perform: async (a: Action, stepId?: string): Promise<Observation> => {
        performed.push(a.id);
        const before = at;
        if (a.id === "go-cart") at = "s2";
        if (a.id === "checkout") at = "s3";
        return { stepId: stepId!, before, after: at, durationMs: 1, settleMs: 1, settleCapped: false, signals: [], evidence: [] };
      },
      observe: async () => ({ id: at, fingerprint: at, summary: "", payload: { url: at === "s3" ? "http://app.test/checkout" : "http://app.test/cart" } }),
      actions: async () => (at === "s2" ? onCart : []),
    } as unknown as Target;
    const cart = normalisePlan({ app: "", features: [{ id: "cart", name: "Cart", pages: ["/cart"] }] }).features[0]!;
    const res = await runCoverage({
      target, graph: g, feature: cart, allowDestructive: false, tried: new Map(), deadlineAt: Date.now() + 5000,
      shouldStop: () => false, emit() {}, log() {}, beginTrail() {}, recordStep() {},
    });
    // Apply coupon leaves the screen as it was, so Checkout follows without going back first.
    expect(performed).toEqual(["reset", "go-cart", "coupon", "checkout"]);
    expect(res.steps).toBe(2);
    expect(g.edgesFrom("s2").map((e) => e.actionId)).toEqual(["coupon", "checkout"]);
    expect(g.node("s3")).toBeTruthy();
  });

  it("goes back to a screen by its URL when that gives the same screen, and replays the path when it does not", async () => {
    for (const urlWorks of [true, false]) {
      const g = new StateGraph();
      g.addNode({ id: "s1", fingerprint: "a", summary: "", payload: {} }, 0, "http://app.test/");
      g.addNode({ id: "s2", fingerprint: "b", summary: "", payload: {} }, 1, "http://app.test/cart");
      const toCart = act("go-cart", 'Click "Cart"');
      g.addEdge({ from: "s1", to: "s2", actionId: "go-cart", actionLabel: 'Click "Cart"', stepId: "st_1", action: toCart });
      let at = "s1";
      const performed: string[] = [];
      const trails: number[] = [];
      const target = {
        kind: "web",
        reset: async () => { at = "s1"; performed.push("reset"); },
        perform: async (a: Action, stepId?: string): Promise<Observation> => {
          performed.push(a.id);
          const before = at;
          if (a.id === "go-cart") at = "s2";
          if (a.id === "help" || a.id === "faq") at = "s3";
          // Opening /cart by URL gives the cart, or (urlWorks false) an empty cart that is another screen.
          if (a.kind === "navigate") at = urlWorks ? "s2" : "s4";
          return { stepId: stepId!, before, after: at, durationMs: 1, settleMs: 1, settleCapped: false, signals: [], evidence: [] };
        },
        observe: async () => ({ id: at, fingerprint: at, summary: "", payload: { url: "http://app.test/x" } }),
        actions: async () => (at === "s2" ? [act("help", 'Click "Help"'), act("faq", 'Click "FAQ"')] : []),
      } as unknown as Target;
      const cart = normalisePlan({ app: "", features: [{ id: "cart", name: "Cart", pages: ["/cart"] }] }).features[0]!;
      await runCoverage({
        target, graph: g, feature: cart, allowDestructive: false, tried: new Map(), deadlineAt: Date.now() + 5000,
        shouldStop: () => false, emit() {}, log() {}, beginTrail() { trails.push(performed.length); }, recordStep() {},
      });
      expect(performed).toEqual(urlWorks
        ? ["reset", "go-cart", "help", "cv-open-s2", "faq"]
        : ["reset", "go-cart", "help", "cv-open-s2", "reset", "go-cart", "faq"]);
      // Each way back starts a fresh trail, so a finding made after it replays from there.
      expect(trails.length).toBe(urlWorks ? 2 : 3);
    }
  });

  it("reaches a screen whose state neither its URL nor the shortest path rebuilds by the trail that reached it", async () => {
    const g = new StateGraph();
    g.addNode({ id: "s1", fingerprint: "a", summary: "", payload: {} }, 0, "http://app.test/");
    g.addNode({ id: "s2", fingerprint: "b", summary: "", payload: {} }, 1, "http://app.test/cart");
    g.addEdge({ from: "s1", to: "s2", actionId: "go-cart", actionLabel: 'Click "Cart"', stepId: "st_1", action: act("go-cart", 'Click "Cart"') });
    let at = "s1";
    let items = 0;
    const performed: string[] = [];
    const target = {
      kind: "web",
      reset: async () => { at = "s1"; items = 0; performed.push("reset"); },
      perform: async (a: Action, stepId?: string): Promise<Observation> => {
        performed.push(a.id);
        const before = at;
        if (a.id === "add") items++;
        // The cart with an item is s2; an empty cart is another screen.
        if (a.id === "go-cart" || a.kind === "navigate") at = items ? "s2" : "s9";
        if (a.id === "coupon") at = "s2";
        return { stepId: stepId!, before, after: at, durationMs: 1, settleMs: 1, settleCapped: false, signals: [], evidence: [] };
      },
      observe: async () => ({ id: at, fingerprint: at, summary: "", payload: { url: "http://app.test/cart" } }),
      actions: async () => (at === "s2" ? [act("coupon", 'Click "Apply coupon"')] : []),
    } as unknown as Target;
    const cart = normalisePlan({ app: "", features: [{ id: "cart", name: "Cart", pages: ["/cart"] }] }).features[0]!;
    await runCoverage({
      target, graph: g, feature: cart, allowDestructive: false, tried: new Map(), deadlineAt: Date.now() + 5000,
      shouldStop: () => false, emit() {}, log() {}, beginTrail() {}, recordStep() {},
      recordedTrail: (id) => (id === "s2" ? [{ action: act("add", 'Click "Add to cart"'), from: "s1" }, { action: act("go-cart", 'Click "Cart"'), from: "s1" }] : null),
    });
    expect(performed).toEqual(["reset", "go-cart", "reset", "add", "go-cart", "coupon"]);
  });

  it("tries a screen's own controls before site chrome and destructive ones, and a counter label as the control it already tried", async () => {
    const g = new StateGraph();
    g.addNode({ id: "s1", fingerprint: "a", summary: "", payload: {} }, 0, "http://app.test/");
    g.addNode({ id: "s2", fingerprint: "b", summary: "", payload: {} }, 1, "http://app.test/cart");
    g.node("s1")!.controls = ['Click "Shop name"', 'Click "Cart 0"'];
    g.node("s2")!.controls = ['Click "Shop name"', 'Click "Cart 1"', 'Click "Apply coupon"'];
    const toCart = act("go-cart", 'Click "Cart 0"');
    g.addEdge({ from: "s1", to: "s2", actionId: "go-cart", actionLabel: 'Click "Cart 0"', stepId: "st_1", action: toCart });
    // In page order: the header first, as a page lists them.
    const onCart = [act("remove", 'Click "Remove"', "destructive"), act("logo", 'Click "Shop name"'), act("cart1", 'Click "Cart 1"'), act("coupon", 'Click "Apply coupon"')];
    let at = "s1";
    const performed: string[] = [];
    const target = {
      kind: "web",
      reset: async () => { at = "s1"; performed.push("reset"); },
      perform: async (a: Action, stepId?: string): Promise<Observation> => {
        performed.push(a.id);
        const before = at;
        if (a.id === "go-cart") at = "s2";
        return { stepId: stepId!, before, after: at, durationMs: 1, settleMs: 1, settleCapped: false, signals: [], evidence: [] };
      },
      observe: async () => ({ id: at, fingerprint: at, summary: "", payload: { url: at === "s1" ? "http://app.test/" : "http://app.test/cart" } }),
      actions: async () => (at === "s2" ? onCart : []),
    } as unknown as Target;
    await runCoverage({
      target, graph: g, feature: WHOLE_APP, allowDestructive: true, tried: new Map(), deadlineAt: Date.now() + 5000,
      shouldStop: () => false, emit() {}, log() {}, beginTrail() {}, recordStep() {}, onlyScreens: new Set(["s2"]),
    });
    // A destructive control, when allowed, comes last: it can take away what the others need.
    expect(performed.filter((p) => ["remove", "logo", "cart1", "coupon"].includes(p))).toEqual(["coupon", "logo", "cart1", "remove"]);
  });

  it("counts same-labelled controls as distinct when different actions were tried", () => {
    const g = new StateGraph();
    const n = g.addNode({ id: "s1", fingerprint: "a", summary: "", payload: {} }, 0, "http://app.test/");
    n.controls = ['Click "View details"', 'Click "View details"', 'Click "View details"', 'Click "About"'];
    g.addEdge({ from: "s1", to: "s2", actionId: "vd-0", actionLabel: 'Click "View details"', stepId: "a" });
    g.addEdge({ from: "s1", to: "s3", actionId: "vd-0", actionLabel: 'Click "View details"', stepId: "b" });
    g.addEdge({ from: "s1", to: "s4", actionId: "vd-1", actionLabel: 'Click "View details"', stepId: "c" });
    expect(screenCoverage(g, n)).toEqual({ id: "s1", seen: 4, tried: 2 });
  });
});

describe("results by feature", () => {
  it("marks the feature with a confirmed finding broken and a dependent feature whose scenario got stuck blocked by it", () => {
    const plan: Plan = normalisePlan(MODEL_PLAN);
    const g = new StateGraph();
    g.addNode({ id: "s1", fingerprint: "a", summary: "", payload: {} }, 0, "http://app.test/");
    g.addNode({ id: "s2", fingerprint: "b", summary: "", payload: {} }, 1, "http://app.test/cart");
    g.addNode({ id: "s3", fingerprint: "c", summary: "", payload: {} }, 2, "http://app.test/checkout");
    const steps = new StepLog();
    const base = { durationMs: 1, settleMs: 1, interactionMs: null, signals: [], action: { id: "x", kind: "click" as const, label: "x", risk: "safe" as const, payload: {} } };
    steps.add({ ...base, stepId: "st_cart", surfaceId: "s2", afterSurfaceId: "s2" });
    steps.add({ ...base, stepId: "st_co", surfaceId: "s3", afterSurfaceId: "s3" });
    const finding = (id: string, stepId: string, status: Finding["status"]) =>
      ({ id, stepIds: [stepId], status, title: id }) as unknown as Finding;
    const findings = [finding("GR-001", "st_cart", "confirmed"), finding("GR-002", "st_co", "flaky")];
    const result = resolvePlanResult({
      plan, reused: false, graph: g, steps, findings,
      scenarios: new Map([["checkout/1", { ended: "stuck" as const, steps: 4 }], ["cart/1", { ended: "done" as const, steps: 3 }]]),
    });
    const byId = Object.fromEntries(result.features.map((f) => [f.id, f]));
    expect(byId.cart).toMatchObject({ status: "broken", findings: ["GR-001"] });
    expect(byId.checkout).toMatchObject({ status: "blocked", blockedBy: ["cart"], findings: ["GR-002"] });
    expect(byId.catalog!.status).toBe("ok");
    expect(findings[1]!.mayBeCausedBy).toEqual(["GR-001"]);
    expect(findings[0]!.feature).toBe("cart");
  });

  it("reports the whole app as one feature when there was no plan", () => {
    const g = new StateGraph();
    g.addNode({ id: "s1", fingerprint: "a", summary: "", payload: {} }, 0, "http://app.test/");
    const r = resolvePlanResult({ plan: null, reused: false, graph: g, steps: new StepLog(), findings: [], scenarios: new Map() });
    expect(r.planned).toBe(false);
    expect(r.features.map((f) => f.id)).toEqual([WHOLE_APP.id]);
  });
});
