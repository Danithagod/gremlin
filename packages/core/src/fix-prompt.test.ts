import { describe, expect, it } from "vitest";
import { designFixPrompt, findingFixPrompt } from "./fix-prompt.js";
import type { DesignFact } from "./types.js";

const repro = { scriptPath: "repro/GR-003.spec.ts", attempts: 3, reproduced: 3 } as never;

describe("findingFixPrompt", () => {
  it("names the finding and the tools that read it and check the fix", () => {
    const text = findingFixPrompt("2026-12-20T22-11-32-770Z-beb73c", { id: "GR-003", title: "Save does nothing", repro });
    expect(text).toContain('Fix Gremlin finding GR-003 from run 2026-12-20T22-11-32-770Z-beb73c: "Save does nothing".');
    expect(text).toContain('gremlin_finding {runId: "2026-12-20T22-11-32-770Z-beb73c", findingId: "GR-003"}');
    expect(text).toContain('gremlin_replay {runId: "2026-12-20T22-11-32-770Z-beb73c", findingId: "GR-003"}');
    expect(text).not.toContain("did not hold");
    expect(text).not.toContain("A note from me");
  });

  it("asks for a check through Gremlin when there is no replay script", () => {
    const text = findingFixPrompt("r1", { id: "GR-001", title: "t", repro: null });
    expect(text).not.toContain("gremlin_replay");
    expect(text).toContain("gremlin_open, gremlin_act, then gremlin_finish");
  });

  it("says when the last fix did not hold, so the agent tries again", () => {
    const text = findingFixPrompt("r1", { id: "GR-001", title: "t", repro }, { lastReplay: { at: 1, attempts: 3, reproduced: 2 } });
    expect(text).toContain("The last fix did not hold: the replay still reproduced it 2 of 3 times.");
    expect(findingFixPrompt("r1", { id: "GR-001", title: "t", repro }, { lastReplay: { at: 1, attempts: 3, reproduced: 0 } })).not.toContain("did not hold");
  });

  it("keeps the person's note last, as theirs, and never a key", () => {
    const text = findingFixPrompt("r1", { id: "GR-001", title: "Title fw_abc123 here", repro }, { note: "Look in src/cart.ts.\nKeep the API.\u0007 key fw_secret99" });
    expect(text.endsWith("A note from me:\nLook in src/cart.ts.\nKeep the API.  key fw_<redacted>")).toBe(true);
    expect(text).not.toMatch(/fw_(abc123|secret99)/);
  });

  it("keeps the title on one line and the note within its limit", () => {
    const text = findingFixPrompt("r1", { id: "GR-001", title: "two\nlines\u0000here", repro }, { note: "x".repeat(5000) });
    expect(text.split("\n")[0]).toBe('Fix Gremlin finding GR-001 from run r1: "two lines here".');
    expect(text.length).toBeLessThan(3200);
  });
});

describe("designFixPrompt", () => {
  const fact = (i: number): DesignFact =>
    ({ id: `f${i}`, kind: "color", message: `Button ${i} is #3b82f5, near #3b82f6`, value: "#3b82f5", expected: "#3b82f6", basis: "tokens", selector: `button.save-${i}`, sample: "Save", boxes: [], count: 1 }) as unknown as DesignFact;

  it("lists what was measured, the suggestion and the shared token", () => {
    const text = designFixPrompt("r1", { id: "DS-002", title: "Near-miss blue", url: "http://localhost:5173/settings", facts: [fact(1)], fix: "Use --accent.", token: "--accent" });
    expect(text).toContain('Fix Gremlin design issue DS-002 from run r1: "Near-miss blue", on http://localhost:5173/settings.');
    expect(text).toContain("- Button 1 is #3b82f5, near #3b82f6 (button.save-1)");
    expect(text).toContain("Gremlin's suggestion: Use --accent.");
    expect(text).toContain("Every measurement traces to --accent: fix it once there");
    expect(text).toContain("gremlin_open on that page, gremlin_design, then gremlin_finish");
  });

  it("lists at most eight measurements", () => {
    const facts = Array.from({ length: 11 }, (_, i) => fact(i));
    const text = designFixPrompt("r1", { id: "DS-001", title: "t", url: "http://localhost/", facts, fix: "" });
    expect(text.match(/^- Button/gm)).toHaveLength(8);
    expect(text).toContain("- and 3 more like these");
    expect(text).not.toContain("Gremlin's suggestion");
  });
});
