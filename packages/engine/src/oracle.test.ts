import { describe, expect, it } from "vitest";
import type { Action, Observation, Signal, Target } from "@gremlin/core";
import { emptyBudgetState, type Brain, type BrainTask } from "@gremlin/brain";
import { Oracle, controlLabels } from "./oracle.js";

const screen = (rows: [string, number][], shown = rows.length) => `- main:
  - text: "Showing ${shown} books"
  - table:
${rows.map(([t, p]) => `    - row "${t} ${p} Remove":
      - cell "${t}"
      - cell "${p}"
      - cell "Remove":
        - button "Remove"`).join("\n")}`;

const SPEC = {
  probes: [
    { name: "books", select: [{ role: "row", textMatches: "Remove" }], many: true, columns: { title: { from: "name", select: [{ role: "cell", nth: 0 }] } } },
    { name: "shown", select: [{ role: "text", textMatches: "^Showing" }], read: { from: "text", parse: "int" } },
    { name: "missing", select: [{ role: "slider", name: "Volume" }], read: { from: "value" } },
  ],
  properties: [
    { claim: "The count equals the number of rows", kind: "invariant", post: { op: "eq", args: [{ read: "shown" }, { op: "count", args: [{ read: "books" }] }] } },
    { claim: "Volume is never negative", kind: "invariant", post: { op: "ge", args: [{ read: "missing" }, { const: 0 }] } },
    { claim: "A removed book stays removed after a reload", kind: "persists", trigger: { actionLabel: 'Click "Remove"' },
      post: { op: "eq", args: [{ op: "count", args: [{ read: "books" }] }, { op: "-", args: [{ op: "count", args: [{ old: "books" }] }, { const: 1 }] }] } },
  ],
};

function fakeBrain(answers: unknown[]): Brain & { tasks: string[] } {
  const state = emptyBudgetState(100);
  const tasks: string[] = [];
  return {
    tasks,
    async run<T>(task: BrainTask<T>) {
      tasks.push(task.name);
      state.used++;
      state.shares[task.phase].used++;
      const value = task.schema.parse(answers.shift() ?? {}) as T;
      return { ok: true, value, cached: false, call: {} as never };
    },
    budget: () => state,
    ledger: () => [],
    disable() {},
  };
}

/** A target that plays back a scripted list of (before, after) screens. */
function fakeTarget(states: { before: string; after: string; url?: string }[]): Target & { performed: string[] } {
  let i = 0;
  const performed: string[] = [];
  return {
    kind: "web",
    performed,
    async open() {},
    async observe() { return {} as never; },
    async actions() { return []; },
    async reset() {},
    async close() {},
    async perform(action: Action, stepId = "st"): Promise<Observation> {
      performed.push(action.label);
      const s = states[Math.min(i++, states.length - 1)]!;
      return {
        stepId, before: "s1", after: "s1", durationMs: 1, settleMs: 1, settleCapped: false, signals: [], evidence: [],
        state: { before: s.before, after: s.after, beforeUrl: s.url ?? "http://app.test/books", afterUrl: s.url ?? "http://app.test/books", target: "Dune 412 Remove" },
      };
    },
  } as Target & { performed: string[] };
}

const click = (label: string): Action => ({ id: label, kind: "click", label, risk: "safe", payload: {} });

describe("Oracle", () => {
  it("lists a screen's controls in recorder form", () => {
    expect(controlLabels(screen([["Dune", 412]]))).toEqual(['Click "Remove"', "Reload the page"]);
  });

  it("specifies new screens, retires unbound properties, checks persists after a reload and raises spec signals", async () => {
    const two = screen([["Dune", 412], ["Emma", 474]]);
    const one = screen([["Emma", 474]]);
    // Repair attempt for the unbound probe returns the same answer, so it stays unbound.
    const brain = fakeBrain([SPEC, SPEC]);
    const signals: Signal[] = [];
    const events: Record<string, unknown>[] = [];
    const oracle = new Oracle({ brain, emit: (e) => events.push(e), log: () => {}, startedAt: Date.now(), onSignal: (s) => signals.push(s) });
    const target = fakeTarget([
      { before: two, after: two }, // first look: the spec is written from this screen
      { before: two, after: one }, // Remove works on screen...
      { before: one, after: two }, // ...but the reload brings the book back
    ]);
    const checked = oracle.wrap(target);
    await checked.perform(click('Click "Sort"'), "st_001");
    await oracle.drain(Date.now() + 2000);
    expect(brain.tasks).toEqual(["spec-surface", "spec-surface"]);
    expect(oracle.checker.summary()).toMatchObject({ proposed: 3, active: 2, retiredUnbound: 1 });

    await checked.perform(click('Click "Remove"'), "st_002");
    expect(target.performed).toEqual(['Click "Sort"', 'Click "Remove"', "Reload the page"]);
    expect(signals.map((s) => s.detector)).toEqual(["spec.persists"]);
    expect(signals[0]!.stepId).toBe("st_002");
    expect((signals[0]!.data as { property: { kind: string } }).property.kind).toBe("persists");

    // A second Remove does not schedule another reload for the same property.
    await checked.perform(click('Click "Remove"'), "st_003");
    expect(target.performed.filter((l) => l === "Reload the page")).toHaveLength(1);
  });

  it("does nothing with the model off", async () => {
    const brain = fakeBrain([]);
    brain.budget().off = true;
    const oracle = new Oracle({ brain, emit: () => {}, log: () => {}, startedAt: Date.now(), onSignal: () => {} });
    await oracle.wrap(fakeTarget([{ before: "", after: "" }])).perform(click("x"), "st_1");
    expect(brain.tasks).toEqual([]);
  });
});
