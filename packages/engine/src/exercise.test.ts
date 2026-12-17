import { describe, expect, it } from "vitest";
import type { Action, Observation, Pred, Target } from "@gremlin/core";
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

  it("replays the trail to a contract's trigger from a varied state", async () => {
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
    expect(performed).toEqual(["reset", "add", "add~n", "rm", "reset", "add", "add~n", "rm", "reset", "add", "add~n", "rm"]);
    expect(result).toMatchObject({ contracts: 1, runs: 3 });
  });

  it("visits the page of a declared claim that is not placed yet, or opens a plain path", async () => {
    const graph = new StateGraph();
    graph.addNode({ id: "s1", fingerprint: "a", summary: "", payload: {} }, 0, "http://app.test/");
    graph.addNode({ id: "s3", fingerprint: "c", summary: "", payload: {} }, 1, "http://app.test/settings");
    const toSettings = act("go-settings", "click", 'Click "Settings"');
    graph.addEdge({ from: "s1", to: "s3", actionId: "go-settings", actionLabel: 'Click "Settings"', stepId: "st_1", action: toSettings });
    const pending = [
      { id: "D1", page: "/settings", claim: "The saved name is shown" },
      { id: "D2", page: "/about", claim: "The version is shown" },
    ];
    const offered: string[][] = [];
    const oracle = {
      checker: new PropertyChecker(() => {}),
      drain: async () => {},
      pendingDeclared: () => pending,
      placeHere: async (labels: string[]) => {
        offered.push(labels);
        pending.shift();
      },
    } as unknown as Oracle;
    const performed: string[] = [];
    const target = {
      kind: "web",
      reset: async () => { performed.push("reset"); },
      perform: async (a: Action, stepId?: string): Promise<Observation> => {
        performed.push(a.label);
        return { stepId: stepId!, before: "s1", after: "s3", durationMs: 1, settleMs: 1, settleCapped: false, signals: [], evidence: [] };
      },
      observe: async () => ({ id: "s3", fingerprint: "c", summary: "" }),
      actions: async () => [act("save", "click", 'Click "Save"')],
    } as unknown as Target;
    await runExercise({
      target, graph, steps: new StepLog(), oracle, deadlineAt: Date.now() + 5000, shouldStop: () => false,
      emit() {}, log() {}, beginTrail() {}, recordStep() {},
    });
    // D1: replay the path to /settings; D2: no screen of /about known, so open it directly.
    expect(performed).toEqual(["reset", 'Click "Settings"', "reset", "Open /about"]);
    expect(offered).toEqual([['Click "Save"'], ['Click "Save"']]);
  });

  it("goes to the property's own screen and gives up when no screen offers its trigger", async () => {
    const graph = new StateGraph();
    const nav = (id: string, label: string) => act(id, "click", label, { locator: { strategy: "role", role: "link", name: label, index: 0 } });
    graph.addNode({ id: "s1", fingerprint: "a", summary: "", payload: {} }, 0, "http://app.test/");
    graph.addNode({ id: "s2", fingerprint: "b", summary: "", payload: {} }, 1, "http://app.test/docs/intro");
    graph.addNode({ id: "s5", fingerprint: "c", summary: "", payload: {} }, 1, "http://app.test/docs/theming");
    graph.addEdge({ from: "s1", to: "s2", actionId: "go-intro", actionLabel: 'Click "Intro"', stepId: "st_1", action: nav("go-intro", 'Click "Intro"') });
    graph.addEdge({ from: "s1", to: "s5", actionId: "go-theming", actionLabel: 'Click "Theming"', stepId: "st_2", action: nav("go-theming", 'Click "Theming"') });
    graph.node("s2")!.controls = ['Click "Search"'];
    graph.node("s5")!.controls = ['Click "switch"', 'Click "Search"'];
    const steps = new StepLog();

    const checker = new PropertyChecker(() => {});
    const post: Pred = { op: "eq", args: [{ const: 1 }, { const: 1 }] };
    checker.add({
      drafts: [
        { claim: "The switch flips the theme", kind: "contract", trigger: { actionLabel: "/^switch$/" }, post },
        { claim: "Nothing offers this", kind: "contract", trigger: { actionLabel: 'Click "Nowhere"' }, post },
      ],
      probes: [], unbound: [], url: "http://app.test/docs/theming", scopePath: "/docs/:slug", surfaceId: "s5", source: "spec-surface",
    });
    const oracle = { checker, drain: async () => {} } as unknown as Oracle;
    const sw = act("sw", "click", 'Click "switch"');
    const performed: string[] = [];
    const logs: string[] = [];
    const target = {
      kind: "web",
      reset: async () => { performed.push("reset"); },
      perform: async (a: Action, stepId?: string): Promise<Observation> => {
        performed.push(a.id);
        return { stepId: stepId!, before: "s1", after: "s1", durationMs: 1, settleMs: 1, settleCapped: false, signals: [], evidence: [] };
      },
      observe: async () => ({ id: "s5", fingerprint: "c", summary: "" }),
      actions: async () => [sw],
    } as unknown as Target;

    await runExercise({
      target, graph, steps, oracle, deadlineAt: Date.now() + 5000, shouldStop: () => false,
      emit() {}, log: (m: string) => { logs.push(m); }, beginTrail() {}, recordStep() {},
    });
    // The switch contract goes to /docs/theming (its own screen), never to /docs/intro.
    expect(performed).not.toContain("go-intro");
    expect(performed.slice(0, 3)).toEqual(["reset", "go-theming", "sw"]);
    // The contract that nothing offers costs no replay at all.
    expect(logs.filter((m) => m.includes("P-002"))).toEqual(["Exercise P-002: no screen offers a control that matches its trigger"]);
  });
});
