import { expect, it } from "vitest";
import { chromium } from "playwright";
import { measureDesign, settleForDesign } from "./design.js";

/** A page with a clear system (8px grid, 16px text, radius 10, one ink) and planted drift. */
const DRIFT = `<!doctype html><html><head><style>
  body{margin:0;font-family:Arial,sans-serif;font-size:16px;color:#222222;background:#ffffff}
  .card{padding:16px;margin-bottom:16px;border-radius:10px;background:#f4f4f4}
  .card p{margin:0 0 8px;padding:8px}
  .row{display:flex;gap:8px;padding:8px}
  button{height:40px;padding:0 16px;border-radius:10px;border:0;background:#333333;color:#ffffff;font:inherit}
</style></head><body>
  ${Array.from({ length: 8 }, (_, i) => `<div class="card"><p>Card ${i} text</p><p>More words here</p></div>`).join("")}
  <div class="card"><p style="font-size:15px">Slightly smaller text</p></div>
  <div class="card"><p style="padding:13px">Odd padding</p></div>
  <div class="card"><p style="color:#bbbbbb">Low contrast words on white</p></div>
  <div class="row"><button disabled style="color:#c4c4c4;background:#f2f2f2">Disabled action</button><span aria-hidden="true" style="color:#eeeeee">Decorative mark</span></div>
  <div class="card" style="border-radius:12px"><p>Rounder card</p></div>
  <div style="width:80px;overflow:hidden;white-space:nowrap">A long label that gets cut</div>
  <div class="row"><button>Save</button><button style="height:37px">Cancel</button></div>
  <p style="font-family:'Comic Sans MS',cursive">Stray face</p>
  <div style="width:120px"><p>Supercalifragilisticexpialidocious-and-then-some</p></div>
  <img src="/nothing-here.png" alt="Missing" width="40" height="40">
</body></html>`;

it("measures planted design drift and nothing on a consistent page", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    await page.setContent(DRIFT);
    await page.evaluate(settleForDesign, 2000);
    const raw = await page.evaluate(measureDesign, { tokens: null });
    const kinds = (k: string) => raw.facts.filter((f) => f.kind === k);
    expect(raw.system.spacingGrid).toBe(8);
    expect(kinds("type-scale").map((f) => f.value)).toContain("15px");
    expect(kinds("spacing-off-grid").map((f) => f.value)).toContain("13px");
    expect(kinds("contrast").some((f) => f.message.includes("#bbbbbb"))).toBe(true);
    // WCAG exempts a disabled control and decoration hidden from assistive technology.
    expect(kinds("contrast").map((f) => f.sample)).not.toContain("Disabled action");
    expect(kinds("contrast").map((f) => f.sample)).not.toContain("Decorative mark");
    expect(kinds("radius-outlier").map((f) => f.value)).toContain("12px");
    expect(kinds("clipped-text")).toHaveLength(1);
    expect(kinds("height-mismatch").map((f) => f.value)).toContain("37px");
    expect(kinds("font-outlier").map((f) => f.value)).toContain("comic sans ms");
    expect(kinds("text-spill").map((f) => f.sample)).toEqual(["Supercalifragilisticexpialidocious-and-then-some"]);
    expect(kinds("image-broken").map((f) => f.sample)).toEqual(["Missing"]);
    for (const f of raw.facts) expect(f.boxes.length, f.message).toBeGreaterThan(0);

    // Against tokens: a font outside the project's fonts is named, with the tokens as basis.
    const withTokens = await page.evaluate(measureDesign, { tokens: { fonts: ["arial"], colors: [], spacing: [], radii: [10] } });
    expect(withTokens.facts.some((f) => f.kind === "font-outlier" && f.basis === "tokens" && f.value === "comic sans ms")).toBe(true);
    expect(withTokens.facts.some((f) => f.kind === "radius-outlier" && f.basis === "tokens" && f.value === "12px")).toBe(true);

    await page.setContent(`<style>body{margin:0;font:16px Arial,sans-serif;color:#222}div{padding:16px;margin:8px;border-radius:8px;background:#f2f2f2}</style>
      ${Array.from({ length: 12 }, (_, i) => `<div>Row ${i}</div>`).join("")}`);
    const clean = await page.evaluate(measureDesign, { tokens: null });
    expect(clean.facts).toEqual([]);
  } finally {
    await browser.close();
  }
}, 30_000);
