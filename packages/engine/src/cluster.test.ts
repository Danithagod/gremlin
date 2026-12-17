import { describe, expect, it } from "vitest";
import type { Signal } from "@gremlin/core";
import { clusterSignals } from "./cluster.js";

function sig(detector: string, message: string, stepId: string, weight = 0.5): Signal {
  return { id: `${detector}-${stepId}`, detector, category: "error", weight, message, data: null, stepId, at: 0 };
}

describe("clusterSignals", () => {
  it("merges the same detector and message across steps", () => {
    const clusters = clusterSignals([
      sig("layout.broken-image", "1 image(s) failed to load", "st_1", 0.3),
      sig("layout.broken-image", "1 image(s) failed to load", "st_2", 0.3),
      sig("layout.broken-image", "1 image(s) failed to load", "st_3", 0.3),
    ]);
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.stepIds).toEqual(["st_1", "st_2", "st_3"]);
    expect(clusters[0]!.weight).toBeCloseTo(0.9);
  });

  it("merges two detectors that only ever fire on the same single step", () => {
    const clusters = clusterSignals([
      sig("js.exception", "Uncaught exception: boom", "st_9", 0.8),
      sig("control.dead", "Clicking X did nothing", "st_9", 0.3),
    ]);
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.signals.map((s) => s.detector).sort()).toEqual(["control.dead", "js.exception"]);
  });

  it("keeps a recurring symptom separate from a single-step root cause", () => {
    const clusters = clusterSignals([
      sig("js.exception", "Uncaught exception: boom", "st_9", 0.8),
      sig("layout.broken-image", "1 image(s) failed to load", "st_9", 0.3),
      sig("layout.broken-image", "1 image(s) failed to load", "st_10", 0.3),
    ]);
    expect(clusters).toHaveLength(2);
    const broken = clusters.find((c) => c.primaryDetector === "layout.broken-image");
    expect(broken?.stepIds).toEqual(["st_9", "st_10"]);
    const exception = clusters.find((c) => c.primaryDetector === "js.exception");
    expect(exception?.stepIds).toEqual(["st_9"]);
  });
});

describe("screen-level signals", () => {
  it("keeps an accessibility problem out of the 404 found on the same step", () => {
    const clusters = clusterSignals([
      sig("nav.404", "404 at /shipping", "st_4", 0.6),
      sig("a11y.violation", "Accessibility (serious): <html> element must have a lang attribute", "st_4", 0.3),
    ]);
    expect(clusters).toHaveLength(2);
  });
});

describe("accessibility signals", () => {
  const a11y = (stepId: string, sample: string, via: "axe" | "names"): Signal => ({
    id: `a-${stepId}-${via}`,
    detector: "a11y.violation",
    category: "accessibility",
    weight: 0.3,
    message: `Accessibility (serious): ${via === "axe" ? "Buttons must have discernible text" : "Control has no accessible name"} — ${sample}`,
    data: { id: "button-name", impact: "serious", sample },
    stepId,
    at: 0,
  });

  it("are one cluster per rule and element, whichever checker and state", () => {
    const clusters = clusterSignals([
      a11y("st_1", '<button type="button" role="switch" aria-checked="true" class="relative w-24 h-12 r..." style="b...">', "axe"),
      a11y("st_1", '<button type="button" role="switch" aria-checked="true" class="relative w-24 h-12 rounded-full cursor-pointer p-1', "names"),
      a11y("st_5", '<button type="button" role="switch" aria-checked="false" class="relative w-24 h-12 rounded-full cursor-pointer p-1', "names"),
      // A different switch (another component) stays its own cluster.
      a11y("st_9", '<button type="button" role="switch" aria-checked="false" class="relative w-20 h-10 rounded-full', "names"),
    ]);
    expect(clusters).toHaveLength(2);
    expect(clusters.map((c) => c.signals.length).sort()).toEqual([1, 3]);
  });
});
