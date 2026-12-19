import { expect, it } from "vitest";
import type { Action, Signal } from "@gremlin/core";
import { StateGraph } from "./graph.js";
import { StepLog } from "./steps.js";
import { reproChain, stateChain, verifyReserveMs } from "./pipeline.js";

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

it("holds back more time for replays as the run finds more, between 22% and 45% of the run", () => {
  const sig = (i: number, weight = 0.8): Signal => ({ id: "x" + i, detector: "net.5xx", category: "network", weight, message: `/api/thing-${"abcdefghijklmnopqrstuvwxyz"[i % 26]}${"abcdefghijklmnopqrstuvwxyz"[Math.floor(i / 26)]} responded 500`, data: null, stepId: "st_" + i, at: 0 });
  const fiveMinutes = 300_000;
  expect(verifyReserveMs([], fiveMinutes)).toBe(66_000);
  // 25 distinct groups: 10 s + 2.5 s each = 72.5 s, more than the 22% floor.
  expect(verifyReserveMs(Array.from({ length: 25 }, (_, i) => sig(i)), fiveMinutes)).toBe(72_500);
  // Light signals (below the triage floor) do not count; 80 groups stop at 40%.
  expect(verifyReserveMs(Array.from({ length: 25 }, (_, i) => sig(i, 0.2)), fiveMinutes)).toBe(66_000);
  expect(verifyReserveMs(Array.from({ length: 80 }, (_, i) => sig(i)), fiveMinutes)).toBe(120_000);
});

it("replays the trail that built a screen's state when the run's shorter trail relied on what earlier steps left", () => {
  // buggy-shop (19 Dec): explore added an item, so coverage reached the filled cart in one click;
  // replayed after a checkout had emptied the cart, that one click found no coupon button.
  const graph = new StateGraph();
  graph.addNode({ id: "s1", fingerprint: "f1", summary: "", payload: {} }, 0, "http://app/");
  const steps = new StepLog();
  const add = (stepId: string, surfaceId: string, afterSurfaceId: string, action: Action, writes: { method: string; url: string; status: number }[] = []) =>
    steps.add({ stepId, surfaceId, afterSurfaceId, action, durationMs: 1, settleMs: 1, interactionMs: null, signals: [], writes });
  steps.beginTrail();
  add("st_1", "s1", "s2", act("details", "click", 'Click "View details"'));
  add("st_2", "s2", "s2", act("add", "click", 'Click "Add to cart"'), [{ method: "POST", url: "/api/cart", status: 201 }]);
  add("st_3", "s2", "s5", act("cart", "click", 'Click "Cart 1"'));
  steps.beginTrail();
  add("cv_1", "s1", "s5", act("cart", "click", 'Click "Cart 1"'));
  add("cv_2", "s5", "s5", act("coupon", "click", 'Click "Apply coupon"'));
  // The short replay comes first; the one that rebuilds the cart is kept for when it fails.
  expect(reproChain(steps.get("cv_2")!, graph, steps).map((s) => s.stepId)).toEqual(["cv_1", "cv_2"]);
  expect(stateChain(steps.get("cv_2")!, graph, steps)!.map((s) => s.stepId)).toEqual(["st_1", "st_2", "st_3", "cv_2"]);
  // A trail that wrote what it needed stays as it is.
  steps.beginTrail();
  add("cv_3", "s1", "s1", act("add2", "click", 'Click "Add to cart"'), [{ method: "POST", url: "/api/cart", status: 201 }]);
  add("cv_4", "s1", "s5", act("cart", "click", 'Click "Cart 2"'));
  add("cv_5", "s5", "s5", act("coupon", "click", 'Click "Apply coupon"'));
  expect(reproChain(steps.get("cv_5")!, graph, steps).map((s) => s.stepId)).toEqual(["cv_3", "cv_4", "cv_5"]);
  expect(stateChain(steps.get("cv_5")!, graph, steps)).toBeNull();
});
