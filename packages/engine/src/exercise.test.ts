import { describe, expect, it } from "vitest";
import type { Action, Observation, Target } from "@gremlin/core";
import { PropertyChecker } from "./checker.js";
import { runExercise, siblingOf, varied } from "./exercise.js";
import { StateGraph } from "./graph.js";
import { StepLog } from "./steps.js";
import type { Oracle } from "./oracle.js";

const act = (id: string, kind: Action["kind"], label: string, payload: Record<string, unknown> = {}): Action =>
  ({ id, kind, label, risk: "safe", payload });

const add = act("add", "click", 'Click "Save for later"', { locator: { strategy: "role", role: "button", name: "Save for later", index: 0 } });
const remove = act("rm", "click", 'Click "Discard"', { locator: { strategy: "role", role: "button", name: "Discard", index: 0 } });
const qty = act("q", "fill", 'Fill "Copies" with 0', { value: "0", field: { name: "Copies", role: "spinbutton", inputType: "number" } });

describe("contract exercise", () => {
  it("varies numeric fills and finds the next item of a list", () => {
    expect(varied(qty)).toMatchObject({ label: 'Fill "Copies" with 2', payload: { value: "2" } });
    expect(varied(add)).toBe(add);
    expect((siblingOf(add)!.payload as { locator: { index: number } }).locator.index).toBe(1);
    expect(siblingOf(act("x", "click", "x", { locator: { strategy: "css", css: "b" } }))).toBeNull();
  });

  it("replays the trail to a contract's trigger, then again from a varied state", async () => {
    const graph = new StateGraph();
    graph.addNode({ id: "s1", fingerprint: "a", summary: "", payload: {} }, 0, "http://app.test/");
    graph.addNode({ id: "s2", fingerprint: "b", summary: "", payload: {} }, 1, "http://app.test/saved");
    const steps = new StepLog();
    const base = { durationMs: 1, settleMs: 1, interactionMs: null, signals: [] };
    steps.add({ ...base, stepId: "st_1", surfaceId: "s1", afterSurfaceId: "s1", action: add, writes: [{ method: "POST", url: "/api/saved", status: 201 }] });
    steps.add({ ...base, stepId: "st_2", surfaceId: "s2", afterSurfaceId: "s2", action: remove });

    const checker = new PropertyChecker(() => {});
    checker.add({
      drafts: [{ claim: "Discard removes one row", kind: "contract", trigger: { actionLabel: 'Click "Discard"' }, post: { op: "eq", args: [{ const: 1 }, { const: 1 }] } }],
      probes: [], unbound: [], url: "http://app.test/saved", surfaceId: "s2", source: "spec-surface",
    });
    const oracle = { checker, drain: async () => {} } as unknown as Oracle;

    const performed: string[] = [];
    const target = {
      kind: "web",
      reset: async () => { performed.push("reset"); },
      perform: async (a: Action, stepId?: string): Promise<Observation> => {
        performed.push(a.id);
        return { stepId: stepId!, before: "s1", after: "s1", durationMs: 1, settleMs: 1, settleCapped: false, signals: [], evidence: [] };
      },
      observe: async () => ({ id: "s2", fingerprint: "b", summary: "" }),
      actions: async () => [],
    } as unknown as Target;

    const result = await runExercise({
      target, graph, steps, oracle, deadlineAt: Date.now() + 5000, shouldStop: () => false,
      emit() {}, log() {}, beginTrail() {}, recordStep() {},
    });
    // Without a checking target the contract never gets a result, so it is tried 3 times.
    expect(performed).toEqual(["reset", "add", "rm", "reset", "add", "add~n", "rm", "reset", "add", "add~n", "rm"]);
    expect(result).toMatchObject({ contracts: 1, runs: 3 });
  });
});
