import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Action, Observation, Signal, Target } from "@gremlin/core";
import { RunStore } from "@gremlin/core";
import { emptyBudgetState, type Brain, type BrainTask } from "@gremlin/brain";
import { declareClaim, loadDeclared, removeClaim, scopeOfPage } from "./declared.js";
import { Oracle } from "./oracle.js";
import { PropertyChecker } from "./checker.js";
import { runFindingsPipeline } from "./pipeline.js";
import { StateGraph } from "./graph.js";
import { StepLog } from "./steps.js";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-declared-"));

describe("gremlin.properties.json", () => {
  it("reads claims, assigns ids, maps * to a page type and says what is wrong", () => {
    const dir = tmp();
    expect(loadDeclared(dir)).toEqual({ claims: [], errors: [] });
    fs.writeFileSync(
      path.join(dir, "gremlin.properties.json"),
      JSON.stringify({
        properties: [
          { page: "/docs/*", claim: "Escape closes the search panel", when: "Escape is pressed" },
          { id: "theme", page: "/", claim: "The theme survives a reload", when: "the theme switch is clicked", kind: "persists" },
          { page: "settings", claim: "no slash" },
          { page: "/x", claim: "bad kind", kind: "eventually" },
        ],
      }),
    );
    const { claims, errors } = loadDeclared(dir);
    expect(claims.map((c) => c.id)).toEqual(["D1", "theme"]);
    expect(errors).toHaveLength(2);
    expect(scopeOfPage("/docs/*")).toBe("/docs/:slug");
    expect(scopeOfPage("/#/work/*")).toBe("/work/:slug");
    expect(scopeOfPage("/faq#pricing")).toBe("/faq");
    expect(scopeOfPage("/shop/*/reviews/")).toBe("/shop/:slug/reviews");
    expect(scopeOfPage("/")).toBe("/");
    fs.writeFileSync(path.join(dir, "gremlin.properties.json"), "{ not json");
    expect(loadDeclared(dir).errors[0]).toMatch(/not valid JSON/);
  });

  it("adds, replaces and removes claims", () => {
    const dir = tmp();
    const a = declareClaim(dir, { page: "/cart", claim: "The badge equals the number of rows" });
    expect(a.claim.id).toBe("D1");
    declareClaim(dir, { page: "/cart", claim: "Remove takes away one row", when: "Remove is clicked" });
    declareClaim(dir, { id: "D1", page: "/cart", claim: "The badge equals the sum of quantities" });
    const { claims } = loadDeclared(dir);
    expect(claims.map((c) => [c.id, c.claim])).toEqual([["D1", "The badge equals the sum of quantities"], ["D2", "Remove takes away one row"]]);
    expect(() => declareClaim(dir, { page: "cart", claim: "x" })).toThrow(/must be a path/);
    expect(removeClaim(dir, "D2")).toBe(true);
    expect(removeClaim(dir, "D2")).toBe(false);
    expect(loadDeclared(dir).claims).toHaveLength(1);
  });
});

// A reading-list screen whose "Showing N" count is wrong: 3 shown, 2 rows.
const BOOKS = `- main:
  - text: "Showing 3 books"
  - table:
    - row "Dune Remove":
      - cell "Dune"
      - cell "Remove":
        - button "Remove"
    - row "Emma Remove":
      - cell "Emma"
      - cell "Remove":
        - button "Remove"`;

const COUNT_CLAIM = {
  probes: [
    { name: "books", select: [{ role: "row", textMatches: "Remove" }], many: true, read: { from: "name" } },
    { name: "shown", select: [{ role: "text", textMatches: "^Showing" }], read: { from: "text", parse: "int" } },
  ],
  properties: [
    { ref: "D1", claim: "The count equals the number of rows", kind: "invariant", post: { op: "eq", args: [{ read: "shown" }, { op: "count", args: [{ read: "books" }] }] } },
  ],
  notHere: [{ ref: "D2", reason: "the filter panel is closed on this screen" }],
};

/** A model that answers by task name. */
function brainAnswering(answers: Record<string, unknown[]>): Brain & { tasks: string[] } {
  const state = emptyBudgetState(100);
  const tasks: string[] = [];
  return {
    tasks,
    async run<T>(task: BrainTask<T>) {
      tasks.push(task.name);
      state.used++;
      state.shares[task.phase].used++;
      const value = task.schema.parse(answers[task.name]?.shift() ?? {}) as T;
      return { ok: true, value, cached: false, call: {} as never };
    },
    budget: () => state,
    ledger: () => [],
    disable() {},
  };
}

function oneScreenTarget(): Target {
  return {
    kind: "web",
    async open() {},
    async observe() { return {} as never; },
    async actions() { return []; },
    async reset() {},
    async close() {},
    async perform(_action: Action, stepId = "st"): Promise<Observation> {
      return {
        stepId, before: "s1", after: "s1", durationMs: 1, settleMs: 1, settleCapped: false, signals: [], evidence: [],
        state: { before: BOOKS, after: BOOKS, beforeUrl: "http://app.test/books", afterUrl: "http://app.test/books", target: "" },
      };
    },
  } as Target;
}

describe("declared claims in a run", () => {
  it("are placed on a screen of their page, checked like other properties, and reported per claim", async () => {
    const brain = brainAnswering({ "declared-claims": [COUNT_CLAIM] });
    const signals: Signal[] = [];
    const logs: string[] = [];
    const oracle = new Oracle({
      brain,
      emit: () => {},
      log: (m) => { logs.push(m); },
      startedAt: Date.now(),
      onSignal: (s) => signals.push(s),
      controlsOf: () => ['Click "Remove"'],
      declared: [
        { id: "D1", page: "/books", claim: "The count equals the number of rows" },
        { id: "D2", page: "/books", claim: "Filtering by author shows only that author's books", when: "an author is chosen" },
        { id: "D3", page: "/settings", claim: "The saved name is shown" },
      ],
    });
    const target = oracle.wrap(oneScreenTarget());
    await target.perform({ id: "x", kind: "click", label: 'Click "Remove"', risk: "safe", payload: {} }, "st_1");
    await oracle.drain(Date.now() + 2000);

    expect(brain.tasks).toContain("declared-claims");
    const placed = oracle.checker.all().filter((p) => p.source === "declared");
    expect(placed.map((p) => [p.declaredId, p.scopePath])).toEqual([["D1", "/books"]]);
    expect(oracle.isDeclared(placed[0]!.id)).toBe(true);
    // The app disagrees (3 shown, 2 rows): a spec signal carries the declared property.
    expect(signals.map((s) => (s.data as { property?: { source?: string } }).property?.source)).toEqual(["declared"]);
    // D2 waits for another screen; D3's page was never reached.
    expect(oracle.pendingDeclared().map((c) => c.id)).toEqual(["D2", "D3"]);
    const outcomes = Object.fromEntries(oracle.declaredOutcomes().map((o) => [o.id, o]));
    expect(outcomes.D1).toMatchObject({ status: "violated", checked: 1 });
    expect(outcomes.D2).toMatchObject({ status: "not-placed" });
    expect(outcomes.D2!.note).toMatch(/filter panel is closed/);
    expect(outcomes.D3!.note).toBe("no screen of /settings was reached");
  });

  it("are never retired as wrong: the disagreement becomes a finding", async () => {
    const dir = tmp();
    const store = RunStore.newRun(path.join(dir, ".gremlin"));
    const checker = new PropertyChecker(() => {});
    const post = { op: "eq", args: [{ read: "shown" }, { op: "count", args: [{ read: "books" }] }] } as const;
    const probes = COUNT_CLAIM.probes as never;
    checker.add({ drafts: [{ claim: "The count equals the number of rows", kind: "invariant", post: post as never }], probes, unbound: [], url: "http://app.test/books", surfaceId: "s1", source: "declared", declaredId: "D1" });
    checker.add({ drafts: [{ claim: "Model: the count is the row count", kind: "invariant", post: post as never }], probes, unbound: [], url: "http://app.test/books", surfaceId: "s1", source: "spec-surface" });
    const signals: Signal[] = [];
    for (const v of checker.onStep({ stepId: "st_1", surfaceId: "s1", afterSurfaceId: "s1", actionLabel: 'Click "Remove"', before: BOOKS, after: BOOKS, beforeUrl: "http://app.test/books", afterUrl: "http://app.test/books" })) {
      const s = checker.toSignal(v);
      s.data = { ...(s.data as object), property: v.property };
      signals.push(s);
    }
    expect(signals).toHaveLength(2);
    const wrong = { verdict: "wrong-property", reason: "The count includes hidden rows", title: "n/a", severity: "low", expected: "", actual: "" };
    const brain = brainAnswering({ adjudicate: [wrong, wrong] });
    const graph = new StateGraph();
    graph.addNode({ id: "s1", fingerprint: "f", summary: "", payload: {} }, 0, "http://app.test/books");
    const steps = new StepLog();
    steps.add({ stepId: "st_1", surfaceId: "s1", afterSurfaceId: "s1", action: { id: "x", kind: "click", label: 'Click "Remove"', risk: "safe", payload: {} }, durationMs: 1, settleMs: 1, interactionMs: null, signals: [] });
    const findings = await runFindingsPipeline({
      store, brain, graph, steps, startUrl: "http://app.test/books", signals, checker,
      verify: async () => ({ attempts: 0, reproduced: 0 }), emit: () => {}, log: () => {},
    });
    expect(findings.map((f) => f.title)).toEqual(["Declared claim does not hold: The count equals the number of rows"]);
    expect(findings[0]!.actual).toMatch(/Either the app or the claim is out of date/);
    const byId = Object.fromEntries(checker.all().map((p) => [p.source, p.status]));
    expect(byId).toEqual({ declared: "active", "spec-surface": "retired" });
  });
});
