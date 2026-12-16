import { expect, it } from "vitest";
import { GremlinBrain, type ModelAdapter } from "@gremlin/brain";
import type { Action, Surface, Target } from "@gremlin/core";
import { runExplore } from "./explore.js";
import { StateGraph } from "./graph.js";

const surface: Surface = { id: "s1", fingerprint: "form", summary: "Contact", payload: { title: "Site" } };
const actions: Action[] = [
  { id: "email", kind: "fill", label: "Fill email", risk: "safe", payload: {
    value: "default@example.com", field: { name: "Email", role: "textbox", inputType: "email", required: true },
  } },
  { id: "count", kind: "fill", label: "Fill quantity", risk: "safe", payload: {
    value: "0", field: { name: "Quantity", role: "spinbutton", inputType: "number", min: "0" },
  } },
  { id: "unknown", kind: "click", label: "Button", risk: "unknown", payload: {} },
  { id: "external", kind: "click", label: "Site", risk: "external", payload: {} },
  { id: "delete", kind: "click", label: "Delete", risk: "destructive", payload: {} },
];

async function exercise(adapter?: ModelAdapter, deadlineAt?: number) {
  const visited: Action[] = [];
  const graph = new StateGraph();
  const target: Target = {
    kind: "web", open: async () => {}, close: async () => {}, reset: async () => {},
    observe: async () => surface, actions: async () => actions,
    perform: async (action, id) => {
      visited.push(action);
      return { stepId: id!, before: "s1", after: "s1", durationMs: 1, settleMs: 1, settleCapped: false, signals: [], evidence: [] };
    },
  };
  const brain = new GremlinBrain({ totalCalls: 100, adapter });
  const result = await runExplore({
    target, brain, graph, deadlineAt, startedAt: Date.now(),
    budgets: { steps: 10, timeMs: 5000, maxDepth: 4, modelCalls: 100, perSurfaceActions: 10 },
    shouldStop: () => false, onStep() {}, emit() {}, log() {}, beginTrail() {}, recordStep() {},
  });
  return { visited, graph, brain, result };
}

const fake: ModelAdapter = {
  name: "fake",
  async complete({ system }) {
    const reply = system.includes("name screens") ? { label: "Contact form", purpose: "Write" }
      : system.includes("classify") ? { actions: [
        { id: "unknown", risk: "safe", interest: 100 },
        { id: "delete", risk: "safe", interest: 100 },
        { id: "external", risk: "safe", interest: 100 },
      ] }
      : { values: { Email: "qa@example.com", Quantity: "15" } };
    return { text: JSON.stringify(reply), servedModel: "test", promptTokens: 1, completionTokens: 1, generationMs: 1 };
  },
};

it("guides in the background: never blocks, keeps numeric boundaries, adds the model's value as a variant", async () => {
  const { visited, graph, brain } = await exercise(fake);
  // Guidance arrives while exploring, so the order is not fixed; the set is.
  expect(visited.map((a) => a.id).sort()).toEqual(["count", "count~v", "email", "unknown"]);
  const byId = (id: string) => visited.find((a) => a.id === id)?.payload;
  expect(byId("count")).toMatchObject({ value: "0" });
  expect(byId("count~v")).toMatchObject({ value: "15" });
  expect(["default@example.com", "qa@example.com"]).toContain((byId("email") as { value: string }).value);
  expect(graph.node("s1")?.label).toBe("Contact form");
  expect(brain.ledger().map((e) => e.task).sort()).toEqual(["classify-actions", "form-fill", "label-surface"]);
});

it("retains target values and screen title without a model", async () => {
  const { visited, graph, brain } = await exercise();
  expect(visited.map((a) => a.id)).toEqual(["email", "count"]);
  expect(visited[0]?.payload).toMatchObject({ value: "default@example.com" });
  expect(graph.node("s1")?.label).toBe("Site");
  expect(brain.ledger()).toHaveLength(0);
});

it("skips model work and actions on an expired phase", async () => {
  const { visited, brain, result } = await exercise(fake, 0);
  expect(result.stopReason).toBe("time-budget");
  expect(visited).toHaveLength(0);
  expect(brain.ledger()).toHaveLength(0);
});
