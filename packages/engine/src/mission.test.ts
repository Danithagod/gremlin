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
