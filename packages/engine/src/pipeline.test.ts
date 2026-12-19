import { expect, it } from "vitest";
import type { Action } from "@gremlin/core";
import { StateGraph } from "./graph.js";
import { StepLog } from "./steps.js";
import { reproChain } from "./pipeline.js";

const act = (id: string, kind: Action["kind"], label: string): Action => ({ id, kind, label, risk: "safe", payload: {} });
const record = (steps: StepLog, stepId: string, surfaceId: string, afterSurfaceId: string, action: Action) =>
  steps.add({ stepId, surfaceId, afterSurfaceId, action, durationMs: 1, settleMs: 1, interactionMs: null, signals: [] });

it("keeps same-surface fills that the shortest graph path omits", () => {
  const graph = new StateGraph();
  graph.addNode({ id: "s1", fingerprint: "f1", summary: "", payload: {} }, 0, "http://app/");
  const steps = new StepLog();
  const fill = act("max", "fill", 'Fill "Max price" with 0');
  const click = act("apply", "click", 'Click "Apply price filter"');
  record(steps, "st_1", "s1", "s1", fill);
  record(steps, "st_2", "s1", "s1", click);
  const chain = reproChain(steps.get("st_2")!, graph, steps);
  expect(chain.map((s) => s.action.id)).toEqual(["max", "apply"]);
});

it("still shortens long navigation trails while preserving state-building inputs", () => {
  const graph = new StateGraph();
  graph.addNode({ id: "s1", fingerprint: "f1", summary: "", payload: {} }, 0, "http://app/");
  graph.addNode({ id: "s2", fingerprint: "f2", summary: "", payload: {} }, 1, "http://app/products");
  const toProducts = act("nav", "click", 'Click "Products"');
  graph.addEdge({ from: "s1", actionId: "nav", actionLabel: toProducts.label, to: "s2", stepId: "st_0", action: toProducts });
  const steps = new StepLog();
  record(steps, "st_0", "s1", "s2", toProducts);
  const detour = act("about", "click", 'Click "About"');
  record(steps, "st_1", "s2", "s2", detour);
  const fill = act("q", "fill", 'Fill "Search" with shoe');
  record(steps, "st_2", "s2", "s2", fill);
  const click = act("go", "click", 'Click "Search"');
  record(steps, "st_3", "s2", "s2", click);
  const chain = reproChain(steps.get("st_3")!, graph, steps);
  expect(chain.map((s) => s.action.id)).toEqual(["nav", "q", "go"]);
});

it("does not replay a search that changed the screen before the offending click", () => {
  // Buggy-shop, 19 Dec: "Fill Search with lamp" filtered the catalog (s1 → s7); later the run
  // was back on the full catalog and clicked the 13th "View details". Replaying the search
  // first left one card, so the replay never reached the product.
  const graph = new StateGraph();
  graph.addNode({ id: "s1", fingerprint: "f1", summary: "", payload: {} }, 0, "http://app/");
  graph.addNode({ id: "s7", fingerprint: "f7", summary: "", payload: {} }, 1, "http://app/");
  const steps = new StepLog();
  const search = act("q", "fill", 'Fill "Search" with lamp');
  record(steps, "st_1", "s1", "s7", search);
  const clear = act("clear", "fill", 'Fill "Search" with ');
  record(steps, "st_2", "s7", "s1", clear);
  const sort = act("sort", "select", 'Select "Sort" option Name');
  record(steps, "st_3", "s1", "s1", sort);
  const view = act("view", "click", 'Click "View details"');
  record(steps, "st_4", "s1", "s1", view);
  const chain = reproChain(steps.get("st_4")!, graph, steps);
  expect(chain.map((s) => s.action.id)).toEqual(["sort", "view"]);
});
