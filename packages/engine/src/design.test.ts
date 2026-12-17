import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { DesignFacts, Target } from "@gremlin/core";
import type { Brain, BrainTask, BrainResult } from "@gremlin/brain";
import { loadDesignReference, suggestTokenFiles, toHex, writeDesignConfig } from "./design-reference.js";
import { DesignLog, reviewDesign } from "./design-review.js";

describe("design reference", () => {
  it("reads fonts, colours, spacing and radii from CSS variables, Tailwind and JSON tokens", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-design-"));
    fs.mkdirSync(path.join(dir, "src"));
    fs.writeFileSync(
      path.join(dir, "src", "globals.css"),
      `:root{--font-sans:"Inter",system-ui,sans-serif;--brand:#3B82F6;--muted:oklch(0.97 0 0);--radius-card:10px;--space-4:1rem}`,
    );
    fs.writeFileSync(path.join(dir, "tailwind.config.js"), `module.exports={theme:{extend:{fontFamily:{display:["Fraunces","serif"]},borderRadius:{xl:"14px"}}}}`);
    fs.writeFileSync(path.join(dir, "tokens.json"), JSON.stringify({ color: { ink: "#222" }, spacing: { sm: 8 } }));
    expect(suggestTokenFiles(dir)).toEqual(["tailwind.config.js", "tokens.json", "src/globals.css"]);
    expect(loadDesignReference(dir)).toBeNull();

    writeDesignConfig(dir, { tokens: ["src/globals.css", "tailwind.config.js", "tokens.json"], notes: "8px grid" });
    const ref = loadDesignReference(dir)!;
    expect(ref.fonts).toEqual(["inter", "fraunces"]);
    expect(ref.colors).toEqual(expect.arrayContaining(["#3b82f6", "#f5f5f5", "#222222"]));
    expect(ref.radii).toEqual([10, 14]);
    expect(ref.spacing).toEqual([8, 16]);
    expect(ref.notes).toBe("8px grid");
    // The file keeps other settings.
    fs.writeFileSync(path.join(dir, "gremlin.config.json"), JSON.stringify({ other: 1, design: { tokens: [] } }));
    writeDesignConfig(dir, { notes: "x" });
    expect(JSON.parse(fs.readFileSync(path.join(dir, "gremlin.config.json"), "utf8")).other).toBe(1);
  });

  it("converts colour notations", () => {
    expect(toHex("#abc")).toBe("#aabbcc");
    expect(toHex("rgb(255, 0, 0)")).toBe("#ff0000");
    expect(toHex("hsl(0 0% 100%)")).toBe("#ffffff");
    expect(toHex("oklch(0 0 0)")).toBe("#000000");
    expect(toHex("rgba(0,0,0,0.5)")).toBeNull();
    expect(toHex("12px")).toBeNull();
  });
});

describe("design review", () => {
  const facts: DesignFacts = {
    url: "http://localhost:3000/cart",
    viewport: { width: 1280, height: 800 },
    pageHeight: 3000,
    system: { fonts: [], sizes: [], colors: [], radii: [], spacingGrid: 8 },
    facts: [
      { id: "F1", kind: "spacing-off-grid", message: "13px paddingTop", value: "13px", expected: "a multiple of 8px", basis: "page", selector: "div.card > p", sample: "Odd", boxes: [{ x: 0, y: 0, w: 10, h: 10 }], count: 1 },
      { id: "F2", kind: "radius-outlier", message: "12px radius", value: "12px", expected: "10px", basis: "page", selector: "div.card", sample: "", boxes: [{ x: 0, y: 20, w: 10, h: 10 }], count: 1 },
    ],
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-review-"));
  const target = {
    designFacts: async () => facts,
    designShot: async (out: string) => (fs.mkdirSync(path.dirname(out), { recursive: true }), fs.writeFileSync(out, "png"), true),
    designCrop: async (_b: unknown, _l: string, out: string) => (fs.writeFileSync(out, "png"), true),
  } as unknown as Target;
  const brainSaying = (value: unknown): Brain =>
    ({
      run: async <T,>(task: BrainTask<T>): Promise<BrainResult<T>> => ({ ok: true, value: task.schema.parse(value) as T, cached: false, call: {} as never }),
    }) as unknown as Brain;

  it("keeps only issues that cite real measurements, and keeps opinions apart", async () => {
    const log = new DesignLog(dir);
    const brain = brainSaying({
      issues: [
        { title: "Card text padding is off the grid", factIds: ["F1"], severity: "medium", why: "w", fix: "Use 16px" },
        { title: "Invented problem", factIds: ["F9"], severity: "high" },
      ],
      intentional: [{ factId: "F2", reason: "nested card" }],
      opinions: [{ title: "Hero feels crowded", why: "no measurement" }],
    });
    const r = await reviewDesign({ target, brain, log, storeRoot: dir, reference: null, emit: () => {} });
    expect(r.issues.map((i) => i.title)).toEqual(["Card text padding is off the grid"]);
    expect(r.issues[0]!.facts.map((f) => f.id)).toEqual(["F1"]);
    expect(r.issues[0]!.crop).toBe("design/DS-001.png");
    expect(r.opinions.map((o) => [o.basis, o.title])).toEqual([["opinion", "Hero feels crowded"]]);
    expect(r.intentional.map((i) => i.reason)).toEqual(["nested card"]);
    expect(JSON.parse(fs.readFileSync(path.join(dir, "design.json"), "utf8")).issues).toHaveLength(2);

    // The same measurements reviewed again are the same issue, not a new one.
    const again = await reviewDesign({ target, brain, log, storeRoot: dir, reference: null, emit: () => {} });
    expect(again.issues[0]!.id).toBe("DS-001");
    expect(log.issues.filter((i) => i.basis === "measured")).toHaveLength(1);
  });
});
