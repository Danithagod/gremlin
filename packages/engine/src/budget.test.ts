import { expect, it } from "vitest";
import type { ModelCall } from "@gremlin/core";
import { measurePace, stepBudgets, stepGate } from "./budget.js";

const call = (latencyMs: number, task = "mission-step", ok = true): ModelCall => ({
  id: "c", task, servedModel: null, promptTokens: null, completionTokens: null, latencyMs, tokensPerSec: null, cached: latencyMs === 0, ok,
});

it("measures the pace from exploring: per step, and with a model answer, rounded up so close runs agree", () => {
  // 54 s for 40 steps is 1.35 s a step: 1.5 s. The median answer (the plan call left out) is 1.8 s: 3.5 s.
  const pace = measurePace(54_000, 40, [call(1800), call(900), call(2600), call(40_000, "plan-app"), call(5000, "x", false)]);
  expect(pace).toEqual({ stepMs: 1500, modelStepMs: 3500 });
  expect(measurePace(54_500, 40, [call(1700), call(1000), call(2500)])).toEqual(pace);
  // No answers yet: two seconds assumed. A step is never taken as faster than 300 ms.
  expect(measurePace(1000, 50, [])).toEqual({ stepMs: 500, modelStepMs: 2500 });
});

it("gives each phase steps from its share of the time left, generously, and counts them from the phase's start", () => {
  const budgets = stepBudgets(120_000, { stepMs: 1500, modelStepMs: 3500 }, [
    { name: "coverage", share: 0.09, model: false },
    { name: "scenarios", share: 0.15, model: true },
    { name: "chaos", share: 0.12, model: false },
  ]);
  // coverage: 30 s of 120 at 1.5 s = 20 steps, x1.25 = 25; scenarios 50 s at 3.5 s = 14.3, x1.25 = 18 -> 20.
  expect(budgets).toEqual({ coverage: 25, scenarios: 20, chaos: 35 });
  expect(stepBudgets(1_000, { stepMs: 1500, modelStepMs: 3500 }, [{ name: "chaos", share: 0.12, model: false }])).toEqual({ chaos: 5 });
  let count = 40;
  const spent = stepGate(() => count, 5);
  count += 4;
  expect(spent()).toBe(false);
  count += 1;
  expect(spent()).toBe(true);
  expect(stepGate(() => count, undefined)()).toBe(false);
});
