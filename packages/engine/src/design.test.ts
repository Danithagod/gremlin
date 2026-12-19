import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { DesignFacts, DesignReference, Target } from "@gremlin/core";
import type { Brain, BrainTask, BrainResult } from "@gremlin/brain";
import { loadDesignReference, suggestTokenFiles, toHex, writeDesignConfig } from "./design-reference.js";
import { DesignLog, factSeverity, pickReviewPages, reviewDesign, severityOf } from "./design-review.js";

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

  it("suggests a stylesheet of any name that declares tokens on :root", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-design-"));
    fs.mkdirSync(path.join(dir, "src", "theme"), { recursive: true });
    fs.mkdirSync(path.join(dir, "src", "node_modules"), { recursive: true });
    const vars = Array.from({ length: 7 }, (_, i) => `--c${i}:#00000${i};`).join("");
    fs.writeFileSync(path.join(dir, "src", "styles.css"), `:root{${vars}--extra:1px}\n.a{color:var(--c1)}`);
    fs.writeFileSync(path.join(dir, "src", "theme", "dark.css"), `:root{${vars}}`);
    fs.writeFileSync(path.join(dir, "src", "button.css"), `:root{--one:1px}.b{color:red}`);
    fs.writeFileSync(path.join(dir, "src", "node_modules", "lib.css"), `:root{${vars}}`);
    expect(suggestTokenFiles(dir)).toEqual(["src/styles.css", "src/theme/dark.css"]);
    // Square corners are a token too: --radius: 0px is kept, and a 0 spacing step is not.
    fs.writeFileSync(path.join(dir, "src", "styles.css"), `:root{--radius:0px;--radius-card:4px;--space-0:0;--space-2:8px}`);
    writeDesignConfig(dir, { tokens: ["src/styles.css"] });
    const ref = loadDesignReference(dir)!;
    expect(ref.radii).toEqual([0, 4]);
    expect(ref.spacing).toEqual([8]);
  });

  it("reads a Tailwind v4 colour alias of a token as that token, and keeps role aliases", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-design-"));
    fs.writeFileSync(
      path.join(dir, "theme.css"),
      `:root{--card:#ffffff;--foreground:#111111;--card-foreground:var(--foreground)}\n@theme inline{--color-card:var(--card);--color-foreground:var(--foreground);--color-brand:var(--nowhere)}`,
    );
    writeDesignConfig(dir, { tokens: ["theme.css"] });
    const names = loadDesignReference(dir)!.named!.map((t) => t.name);
    expect(names).toEqual(["--card", "--foreground", "--card-foreground"]);
  });

  it("uses the project's own token stylesheet when none is set, with token names and aliases resolved", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-design-"));
    fs.mkdirSync(path.join(dir, "src"));
    fs.writeFileSync(
      path.join(dir, "src", "styles.css"),
      `:root{--bg:#ECE8DD;--surface:#FFFFFF;--text-main:#0A0A0A;--text-light:#9A988E;--border:var(--text-main);--font-body:'Inter',system-ui;--radius:0px}\n.dark{--bg:#111111}`,
    );
    // A plain stylesheet with colours but no token block is not a token file.
    fs.writeFileSync(path.join(dir, "src", "index.css"), `body{color:#333333;background:#fafafa}`);
    expect(loadDesignReference(dir)).toBeNull();
    const ref = loadDesignReference(dir, { auto: true })!;
    expect(ref.auto).toBe(true);
    expect(ref.sources).toEqual(["src/styles.css"]);
    expect(ref.colors).not.toContain("#333333");
    expect(ref.named).toEqual(expect.arrayContaining([
      { name: "--bg", value: "#ece8dd", kind: "color" },
      { name: "--border", value: "#0a0a0a", kind: "color" },
      { name: "--font-body", value: "inter", kind: "font" },
      { name: "--radius", value: "0px", kind: "radius" },
    ]));
    // The first declaration wins: :root, not the dark-mode override.
    expect(ref.named!.filter((t) => t.name === "--bg")).toHaveLength(1);
    // Chosen tokens win over found ones.
    writeDesignConfig(dir, { notes: "8px grid" });
    expect(loadDesignReference(dir, { auto: true })!.auto).toBeUndefined();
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

describe("design review across pages (19 Dec)", () => {
  const fact = (id: string, over: Partial<DesignFacts["facts"][number]> = {}): DesignFacts["facts"][number] => ({
    id, kind: "contrast", message: "#a09ea3 text on #ffffff has contrast 2.65:1; it needs 4.5:1 (WCAG AA)", value: "2.65:1", expected: "4.5:1",
    basis: "page", selector: "div.brand > span", sample: "DOCS", boxes: [{ x: 0, y: 0, w: 10, h: 10 }], count: 1, ...over,
  });
  const page = (url: string, facts: DesignFacts["facts"], fonts = 1): DesignFacts => ({
    url, viewport: { width: 1280, height: 800 }, pageHeight: 900,
    system: { fonts: fonts ? [{ family: "Inter", rendered: "Inter", count: 40 }] : [], sizes: [], colors: [], radii: [], spacingGrid: 8 },
    facts,
  });
  const setup = (pages: DesignFacts[], answers: unknown[], reference: DesignReference | null = null) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-pages-"));
    const queue = [...pages];
    const target = {
      designFacts: async () => queue.shift()!,
      designShot: async (out: string) => (fs.mkdirSync(path.dirname(out), { recursive: true }), fs.writeFileSync(out, "png"), true),
      designCrop: async (_b: unknown, _l: string, out: string) => (fs.writeFileSync(out, "png"), true),
    } as unknown as Target;
    const asked: string[][] = [];
    const brain = {
      run: async <T,>(task: BrainTask<T>): Promise<BrainResult<T>> => {
        asked.push([...task.user.matchAll(/^(F\d+) \[/gm)].map((m) => m[1]!));
        return { ok: true, value: task.schema.parse(answers.shift()) as T, cached: false, call: {} as never };
      },
    } as unknown as Brain;
    const log = new DesignLog(dir);
    const review = () => reviewDesign({ target, brain, log, storeRoot: dir, reference, emit: () => {} });
    return { log, asked, review };
  };

  it("raises a measurement seen on several pages once, listing every page, and asks only about new ones", async () => {
    const { log, asked, review } = setup(
      [
        page("http://app.test/", [fact("F1")]),
        page("http://app.test/docs", [fact("F1"), fact("F2", { kind: "radius-outlier", value: "12px", expected: "10px", selector: "div.card", message: "12px radius" })]),
        page("http://app.test/sdk", [fact("F1")]),
      ],
      [
        { issues: [{ title: "Brand subtitle is faint", factIds: ["F1"], severity: "low" }], intentional: [], opinions: [] },
        { issues: [{ title: "Card radius is off", factIds: ["F2"], severity: "high" }], intentional: [], opinions: [] },
      ],
    );
    await review();
    const second = await review();
    const third = await review();
    // The second page asked only about F2; the third page had nothing new, so the model was not asked.
    expect(asked).toEqual([["F1"], ["F2"]]);
    expect(third.usedModel).toBe(false);
    expect(third.newFacts).toBe(0);
    const measured = log.issues.filter((i) => i.basis === "measured");
    expect(measured.map((i) => i.title)).toEqual(["Brand subtitle is faint", "Card radius is off"]);
    expect(measured[0]!.pages).toEqual(["/", "/docs", "/sdk"]);
    expect(second.issues.map((i) => i.id).sort()).toEqual(["DS-001", "DS-002"]);
    // Severity comes from the numbers: 2.65:1 against 4.5:1 is high whatever the model said, a radius low.
    expect(measured.map((i) => i.severity)).toEqual(["high", "low"]);
  });

  it("keeps a serious measurement the model left out, drops a minor one, and respects intentional", async () => {
    const { log, review } = setup(
      [page("http://app.test/", [
        fact("F1"),
        fact("F2", { kind: "type-scale", value: "13px", expected: "14px", selector: "p.small", message: "13px text" }),
        fact("F3", { kind: "offscreen", value: "0..470px", expected: "0..390px", selector: "div.hero", message: "3 element(s) run past the edge" }),
      ])],
      [{ issues: [], intentional: [{ factId: "F3", reason: "a carousel" }], opinions: [] }],
    );
    const r = await review();
    expect(r.issues.map((i) => [i.facts[0]!.id, i.severity])).toEqual([["F1", "high"]]);
    expect(log.issues).toHaveLength(1);
  });

  it("puts each measurement in one issue even when the model cites it twice", async () => {
    const { log, review } = setup(
      [page("http://app.test/", [fact("F1"), fact("F2", { selector: "footer p", value: "3.40:1", message: "#656565 on #0a0a0a 3.40:1" })])],
      [{ issues: [
        { title: "Muted text fails contrast", factIds: ["F1", "F2"] },
        { title: "Footer line is too dim", factIds: ["F2"] },
      ], intentional: [], opinions: [] }],
    );
    await review();
    expect(log.issues.map((i) => [i.title, i.facts.map((f) => f.id)])).toEqual([["Muted text fails contrast", ["F1", "F2"]]]);
  });

  it("makes one issue of a failing token pair across elements and pages, and names it", async () => {
    const { log, asked, review } = setup(
      [
        page("http://app.test/", [fact("F1", { css: { fg: "#9a988e", bg: "#ffffff" } })]),
        page("http://app.test/docs", [fact("F1", { selector: "aside strong", value: "2.41:1", message: "#9f9da4 text on #ffffff has contrast 2.41:1; it needs 4.5:1", css: { fg: "#9a988e", bg: "#ffffff" } })]),
      ],
      [{ issues: [{ title: "Muted labels fail contrast", factIds: ["F1"] }], intentional: [], opinions: [] }],
      { sources: ["src/styles.css"], fonts: [], colors: [], spacing: [], radii: [], images: [], notes: "", auto: true,
        named: [{ name: "--surface", value: "#ffffff", kind: "color" }, { name: "--text-light", value: "#9a988e", kind: "color" }] },
    );
    await review();
    await review();
    expect(asked).toHaveLength(1);
    const [issue] = log.issues;
    expect(log.issues).toHaveLength(1);
    expect(issue!.token).toBe("--text-light on --surface");
    expect(issue!.pages).toEqual(["/", "/docs"]);
    expect(issue!.facts.map((f) => f.selector)).toEqual(["div.brand > span", "aside strong"]);
    expect(issue!.severity).toBe("high");
  });

  it("does not review a screen that drew nothing", async () => {
    const { log, asked, review } = setup([page("http://app.test/", [], 0)], []);
    const r = await review();
    expect(r.nothingRendered).toBe(true);
    expect(asked).toEqual([]);
    expect(log.issues).toEqual([]);
  });

  it("ranks measurements by their numbers", () => {
    const f = (kind: string, value: string, expected: string, basis: "page" | "tokens" = "page") =>
      factSeverity({ id: "F", kind: kind as never, message: "", value, expected, basis, selector: "", sample: "", boxes: [], count: 1 });
    expect(f("contrast", "2.18:1", "4.5:1")).toBe("high");
    expect(f("contrast", "3.40:1", "4.5:1")).toBe("medium");
    expect(f("contrast", "2.50:1", "3:1")).toBe("medium");
    expect(f("offscreen", "0..470px", "0..390px")).toBe("high");
    expect(f("height-mismatch", "36px", "40px")).toBe("low");
    expect(f("height-mismatch", "32px", "40px")).toBe("medium");
    expect(f("color-outlier", "#3a5fd9", "#2563eb")).toBe("low");
    expect(f("color-outlier", "#3a5fd9", "#2563eb", "tokens")).toBe("medium");
    expect(f("type-scale", "13px", "14px")).toBe("low");
    expect(severityOf([])).toBe("low");
  });
});

describe("which pages a run reviews", () => {
  const nodes = [
    { url: "http://app.test/sdk", depth: 1 },
    { url: "http://app.test/orders/42", depth: 2 },
    { url: "http://app.test/", depth: 0 },
    { url: "http://app.test/about", depth: 1 },
    { url: "http://app.test/orders/7", depth: 2 },
    { url: "data:text/html,x", depth: 1 },
  ];

  it("takes the start page, then one page per planned feature, then the rest by depth and path", () => {
    const plan = { features: [
      { id: "f1", name: "Orders", purpose: "", pages: ["/orders/*"], dependsOn: [], scenarios: [] },
      { id: "f2", name: "SDK", purpose: "", pages: ["/sdk"], dependsOn: [], scenarios: [] },
    ] };
    expect(pickReviewPages(nodes, plan, 3)).toEqual(["http://app.test/", "http://app.test/orders/42", "http://app.test/sdk"]);
    expect(pickReviewPages(nodes, null, 3)).toEqual(["http://app.test/", "http://app.test/about", "http://app.test/sdk"]);
    // The same graph in another order gives the same pages: visit counts and discovery order do not matter.
    expect(pickReviewPages([...nodes].reverse(), plan, 3)).toEqual(pickReviewPages(nodes, plan, 3));
    expect(pickReviewPages(nodes, null, 10)).toHaveLength(4);
  });
});
