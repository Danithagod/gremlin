import { describe, expect, it } from "vitest";
import type { DesignFacts } from "@gremlin/core";
import { DESIGN_PRINCIPLES, designReviewTask } from "./design-tasks.js";

const facts = {
  url: "http://localhost:5173/settings",
  viewport: { width: 1280, height: 800 },
  pageHeight: 800,
  system: { fonts: [], sizes: [], colors: [], radii: [], spacingGrid: 4 },
  facts: [],
} as unknown as DesignFacts;

describe("the design review prompt", () => {
  const task = designReviewTask({ facts, reference: null, shot: null, referenceImages: [] });

  it("judges by design principles, correctness first, then the Gestalt principles", () => {
    expect(task.system.startsWith(DESIGN_PRINCIPLES)).toBe(true);
    const order = ["1. Correct", "2. Proximity", "3. Similarity", "4. Alignment", "5. Rhythm", "6. Hierarchy", "7. Common region"].map((p) => task.system.indexOf(p));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // A new prompt is a new cache key, so old answers are not reused.
    expect(task.promptVersion).toBe(3);
    expect(task.maxTokens).toBeGreaterThanOrEqual(16000);
    expect(task.system).toContain("Put each set of repeated items side by side");
  });

  it("keeps contrast to the measured WCAG ratio and its exemptions", () => {
    expect(task.system).toContain("4.5:1, or 3:1 for text from 24px or from 18.66px bold");
    expect(task.system).toContain("never judged from the picture");
    expect(task.system).toContain("Never an opinion about contrast or colour");
    expect(task.system).toContain("faint text is a defect even when it looks deliberate");
  });

  it("asks for opinions that name a broken principle, not taste", () => {
    expect(task.system).toContain("Start each why with the principle's name");
    expect(task.system).toContain("never one about taste");
    expect(task.system).toContain("A screen that keeps the principles gets no opinions");
    expect(task.user).toContain("starts with the principle: Proximity, Similarity, Alignment, Rhythm, Hierarchy or Common region");
  });
});
