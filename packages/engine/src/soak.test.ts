import { expect, it } from "vitest";
import type { Action } from "@gremlin/core";
import { StateGraph } from "./graph.js";
import { findLoops } from "./soak.js";

const act = (id: string, label: string): Action => ({ id, kind: "click", label, risk: "safe", payload: {} });

it("finds the dialog open/close loop instead of repeating one self-loop action", () => {
  const graph = new StateGraph();
  graph.addNode({ id: "s1", fingerprint: "home", summary: "", payload: {} }, 0, "/");
  graph.addNode({ id: "s2", fingerprint: "dialog", summary: "", payload: {} }, 1, "/");
  const apply = act("apply", 'Click "Apply price filter"');
  const view = act("view", 'Click "View details"');
  const close = act("close", 'Click "Close"');
  graph.addEdge({ from: "s1", actionId: "apply", actionLabel: apply.label, to: "s1", stepId: "st_1", action: apply });
  graph.addEdge({ from: "s1", actionId: "view", actionLabel: view.label, to: "s2", stepId: "st_2", action: view });
  graph.addEdge({ from: "s2", actionId: "close", actionLabel: close.label, to: "s1", stepId: "st_3", action: close });
  const loops = findLoops(graph, 1);
  expect(loops).toHaveLength(1);
  expect(loops[0]!.edges.map((e) => e.actionLabel)).toEqual(['Click "View details"', 'Click "Close"']);
});
