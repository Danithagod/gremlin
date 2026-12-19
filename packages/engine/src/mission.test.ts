import { expect, it } from "vitest";
import type { Surface, Target } from "@gremlin/core";
import { emptyBudgetState, type Brain, type BrainTask } from "@gremlin/brain";
import { runMission } from "./mission.js";
import { StateGraph } from "./graph.js";
import { StepLog } from "./steps.js";

it("stops the scenarios once with the real reason when their share of model calls is spent", async () => {
  // marketing-os, 19 Dec: the first scenario used the whole share, then 20 more were each
  // logged as "abandoned — The model was unavailable".
  const surface = { id: "s1", summary: "- main", payload: {} } as unknown as Surface;
  const target = {
    kind: "web",
    async reset() {},
    async observe() { return surface; },
    async actions() { return [{ id: "a1", kind: "click", label: 'Click "Save"', risk: "safe", payload: {} }]; },
  } as unknown as Target;
  const brain: Brain = {
    async run<T>(task: BrainTask<T>) {
      return { ok: false, value: task.fallback(), cached: false, call: { error: "budget spent" } as never };
    },
    budget: () => emptyBudgetState(10),
    ledger: () => [],
    disable() {},
  };
  const logs: string[] = [];
  const res = await runMission({
    target, brain, graph: new StateGraph(), steps: new StepLog(), startSurfaceId: "s1",
    maxMissions: 5, maxStepsPerMission: 20,
    missions: [1, 2, 3, 4].map((n) => ({ goal: `Journey ${n}`, success: "saved" })),
    shouldStop: () => false, emit() {}, log: (m) => logs.push(m), elapsed: () => 0, beginTrail() {}, recordStep() {},
  });
  expect(res.outcomes.map((o) => o.ended)).toEqual(["aborted"]);
  expect(logs).toEqual([
    "Mission 1: abandoned — the scenarios' share of model calls is spent",
    "Scenarios: 3 left unrun, the scenarios' share of model calls is spent",
  ]);
});

it("looks again before taking stuck for an answer on a screen that is still loading", async () => {
  // Port, 19 Dec: planned under the intro loader, only Escape and reload were offered.
  const loading = { id: "s1", summary: "- main: loading", payload: {} } as unknown as Surface;
  const home = { id: "s2", summary: "- main: home", payload: {} } as unknown as Surface;
  const esc = { id: "esc", kind: "press", label: "Press Escape", risk: "safe", payload: {} };
  const work = { id: "work", kind: "click", label: 'Click "SEE THE WORK"', risk: "safe", payload: {} };
  const run = async (finishes: boolean) => {
    let looks = 0;
    const target = {
      kind: "web",
      async reset() { looks = 0; },
      async observe() { return looks++ === 0 || !finishes ? loading : home; },
      async actions(s: Surface) { return s.id === "s2" ? [esc, work] : [esc]; },
    } as unknown as Target;
    const answers = ["stuck", "done"];
    const brain: Brain = {
      async run<T>() { return { ok: true, value: { actionId: answers.shift() ?? "done", reason: "nothing to click" } as T, cached: false, call: {} as never }; },
      budget: () => emptyBudgetState(10),
      ledger: () => [],
      disable() {},
    };
    const logs: string[] = [];
    const signals: string[] = [];
    const res = await runMission({
      target, brain, graph: new StateGraph(), steps: new StepLog(), startSurfaceId: "s1",
      maxMissions: 1, maxStepsPerMission: 5, recheckMs: 0,
      missions: [{ goal: "Open the work", success: "the work list shows" }],
      shouldStop: () => false, emit: (e) => { if (e.type === "signal.raised") signals.push("signal"); }, log: (m) => logs.push(m),
      elapsed: () => 0, beginTrail() {}, recordStep() {},
    });
    return { ended: res.outcomes[0]!.ended, logs, signals };
  };
  const loaded = await run(true);
  expect(loaded.ended).toBe("done");
  expect(loaded.signals).toEqual([]);
  expect(loaded.logs[0]).toBe("Mission 1: the screen was still loading; looked again before giving up");
  // A screen that offers nothing more after the wait is still a stuck journey.
  const stuck = await run(false);
  expect(stuck.ended).toBe("stuck");
  expect(stuck.signals).toEqual(["signal"]);
});
