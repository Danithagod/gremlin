import { describe, expect, it } from "vitest";
import type { DesignFact } from "@gremlin/core";
import { contrastRatio, nameFacts, nearestColorToken, tokenContrastAudit, type NamedToken } from "./tokens.js";

const color = (name: string, value: string): NamedToken => ({ name, value, kind: "color" });

// Voice-router's docs tokens (src/styles.css), as Gremlin reads them.
const VOICE = [
  color("--bg", "#ece8dd"),
  color("--bg-soft", "#e3decf"),
  color("--surface", "#ffffff"),
  color("--bg-hover", "#f4f1e8"),
  color("--text-main", "#0a0a0a"),
  color("--text-muted", "#5a5a52"),
  color("--text-light", "#9a988e"),
  color("--border", "#0a0a0a"),
  color("--accent-red", "#ff2d2d"),
];

describe("token contrast", () => {
  it("computes WCAG contrast", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 1);
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
    expect(Number.isNaN(contrastRatio("red", "#ffffff"))).toBe(true);
  });

  it("names the nearest token, every name that shares its value, and nothing far away", () => {
    expect(nearestColorToken(VOICE, "#9f9d93")?.name).toBe("--text-light");
    // Anti-aliased small text read off the screen is too far from its token to name it.
    expect(nearestColorToken(VOICE, "#9f9da4")).toBeNull();
    expect(nearestColorToken(VOICE, "#0a0a0a")?.name).toBe("--border / --text-main");
    expect(nearestColorToken(VOICE, "#3b82f6")).toBeNull();
  });

  it("finds the text tokens that fail on the surface tokens, worst first", () => {
    const audit = tokenContrastAudit(VOICE);
    expect(audit.map((a) => `${a.text} on ${a.surface}`)).toEqual([
      "--text-light on --bg-soft",
      "--text-light on --bg",
      "--text-light on --bg-hover",
      "--text-light on --surface",
    ]);
    expect(audit.every((a) => a.fails === "all")).toBe(true);
    // --text-muted passes on every surface; --border and --accent-red are neither text nor surface.
    expect(audit.some((a) => a.text === "--text-muted")).toBe(false);
  });

  it("checks a foreground token only on its own base, as shadcn pairs them", () => {
    const shadcn = [
      color("--background", "#ffffff"),
      color("--foreground", "#0a0a0a"),
      color("--primary", "#171717"),
      color("--primary-foreground", "#fafafa"),
      color("--muted", "#f5f5f5"),
      color("--muted-foreground", "#737373"),
      color("--card", "#ffffff"),
      color("--card-foreground", "#0a0a0a"),
    ];
    // White text on white would be a false alarm: primary-foreground belongs on primary. What is
    // left is real: shadcn's default muted text on its muted fill is 4.35:1, under AA for body text.
    expect(tokenContrastAudit(shadcn).map((a) => [`${a.text} on ${a.surface}`, a.ratio, a.fails])).toEqual([["--muted-foreground on --muted", 4.35, "body"]]);
  });

  it("pairs inverse text only with inverse surfaces, and skips colours that are lines or patterns", () => {
    // marketing-os (19 Dec): white --text-inverse was checked on white --surface-1 (1:1), and
    // React Flow's dot-grid colour counted as a surface because its name says "background" (its node fill is a real surface).
    const mos = [
      color("--surface-1", "#ffffff"),
      color("--surface-3", "#f0f0f0"),
      color("--text-primary", "#0a0a0a"),
      color("--text-muted", "#737373"),
      color("--text-inverse", "#ffffff"),
      color("--xy-background-pattern-dots-color-default", "#e5e5e5"),
      color("--xy-node-background-color-default", "#f8f8f8"),
    ];
    expect(tokenContrastAudit(mos).map((a) => `${a.text} on ${a.surface} ${a.ratio}`)).toEqual(["--text-muted on --surface-3 4.16", "--text-muted on --xy-node-background-color-default 4.46"]);
    const withInverseSurface = [...mos, color("--surface-inverse", "#d0d0d0")];
    expect(tokenContrastAudit(withInverseSurface).map((a) => `${a.text} on ${a.surface}`)).toEqual(["--text-inverse on --surface-inverse", "--text-muted on --surface-3", "--text-muted on --xy-node-background-color-default"]);
  });

  it("does not set body text on a backdrop, the frame around the page", () => {
    // Port (19 Dec): near-black --foreground was checked on the near-black frame behind the page, 1.04:1.
    const port = [
      color("--background", "#f4f2ec"),
      color("--outer-background", "#0d0c0a"),
      color("--foreground", "#111111"),
      color("--accent", "#ff4a1c"),
      color("--accent-foreground", "#ffffff"),
      color("--muted", "#e6e3da"),
      color("--muted-foreground", "#6b6a63"),
    ];
    expect(tokenContrastAudit(port).map((a) => `${a.text} on ${a.surface} ${a.ratio}`)).toEqual(["--accent-foreground on --accent 3.36", "--muted-foreground on --muted 4.23"]);
  });
});

describe("naming measurements by token", () => {
  const fact = (over: Partial<DesignFact>): DesignFact => ({
    id: "F1", kind: "contrast", message: "", value: "", expected: "", basis: "page", selector: "span", sample: "", boxes: [], count: 1, ...over,
  });

  it("puts the token pair on a contrast failure and the nearest token on an off-palette colour", () => {
    const facts = [
      // Read off the screen as #a09ea3, but the CSS colour is the token's.
      fact({ message: "#a09ea3 text on #ffffff (read from the screen) has contrast 2.65:1; it needs 4.5:1 (WCAG AA)", value: "2.65:1", css: { fg: "#9a988e", bg: "#ffffff" } }),
      fact({ id: "F2", message: "#9f9d93 text on #f4f1e8 has contrast 2.37:1; it needs 4.5:1", value: "2.37:1" }),
      fact({ id: "F3", message: "#3b82f6 text on #ffffff has contrast 3.68:1; it needs 4.5:1", value: "3.68:1" }),
      fact({ id: "F4", kind: "color-outlier", value: "#a8a69c", message: "#a8a69c is used on 2 element(s)" }),
    ];
    nameFacts(facts, VOICE);
    expect(facts.map((f) => f.token)).toEqual(["--text-light on --surface", "--text-light on --bg-hover", undefined, "--text-light"]);
    expect(facts[0]!.message).toContain("(tokens: --text-light on --surface)");
    expect(facts[3]!.message).toContain("nearest token: --text-light #9a988e");
  });

  it("does not blame tokens that pass when the text is faded on screen", () => {
    // White on --text-main is 19.8:1 as set; an opacity brought it to 3:1 on screen (Voice-router).
    const faded = fact({ message: "#5c5c5c text on #0a0a0a (read from the screen) has contrast 3.01:1; it needs 4.5:1", value: "3.01:1", expected: "4.5:1", css: { fg: "#ffffff", bg: "#0a0a0a" } });
    nameFacts([faded], VOICE);
    expect(faded.token).toBeUndefined();
    expect(faded.message).toMatch(/the tokens --surface on --border \/ --text-main pass at 19\.\d:1; the text is faded/);
  });
});
