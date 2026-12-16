import assert from "node:assert/strict";
import { test, after } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: "custom" });
after(() => vite.close());

async function render(name, props) {
  const module = await vite.ssrLoadModule(`/src/components/${name}.tsx`);
  return renderToStaticMarkup(createElement(module[name], props));
}

const steps = [0, 1, 2].map((i) => ({
  stepId: "step" + i, surfaceId: "s1", afterSurfaceId: "s2", actionLabel: "Open cart", screenshotBefore: "home.png", durationMs: 500,
  settleMs: 300, screenshotAfter: "cart.png", interactionMs: 35,
}));
const samples = steps.map((_, i) => ({
  loopId: "loop1", stepIndex: i, iteration: i + 1,
  metrics: { heapMB: 2, domNodes: 300, listeners: 10 + i * 2, latencyMs: 500 },
}));

test("replay resets the timeline and excludes cache hits from provider calls", async () => {
  const { EMPTY, reduce } = await vite.ssrLoadModule("/src/useRun.ts");
  const events = [
    { type: "run.started", config: { budgets: { steps: 20, timeMs: 30000, modelCalls: 3 } } },
    { type: "budget.updated", used: { steps: 1, timeMs: 1000, modelCalls: 1 } },
    { type: "model.call", call: { cached: true } },
    { type: "model.call", call: { cached: false } },
    { type: "step.completed", ...steps[0] },
    { type: "metric.sampled", ...samples[0] },
  ];
  const state = [...events, ...events].reduce(reduce, EMPTY);
  assert.equal(state.steps.length, 1);
  assert.equal(state.modelCalls, 1);
  assert.equal(state.samples[0].stepIndex, 0);
  assert.equal(state.budgets.timeMs, 30000);
});

test("the map resolves labels and screenshots from step events before graph export", async () => {
  const surfaces = ["s1", "s2"].map((surfaceId) => ({ surfaceId, url: "/" }));
  const html = await render("RunMap", { runId: "test", surfaces, steps, findings: [], finished: false });
  assert.match(html, /Open cart/);
  assert.match(html, /map-arrow/);
  assert.match(html, /home\.png/);
});

test("drift appears on the growing listener series only", async () => {
  const html = await render("Degradation", { samples, finished: true });
  assert.match(html, /Event listeners grew 40%/);
  assert.equal(html.match(/>Drift</g)?.length, 1);
  assert.match(html, /Heap held steady/);
  const recorder = await render("FlightRecorder", { steps, samples, findings: [], signals: [], selected: 0 });
  assert.match(recorder, /Heap · peak 2/);
  assert.match(recorder, /DOM nodes · peak 300/);
});

test("review and step inspectors expose the evidence and verdict controls", async () => {
  const props = { runId: "test", step: steps[0], signals: [], logs: [], draft: { note: "Recheck", ignoreSimilar: false } };
  const step = await render("Inspector", props);
  assert.match(step, /Console/);
  assert.match(step, /Network/);
  const finding = { id: "GR-001", severity: "high", title: "Test", confidence: 1, stepIds: ["step0"], steps: [] };
  const review = await render("Inspector", { ...props, finding });
  assert.match(review, /Severity/);
  assert.match(review, /Recheck/);
  assert.match(review, /Ignore similar findings/);
});
