import { describe, expect, it } from "vitest";
import { enumerateActions } from "./actions.js";
import type { DomElementFact, DomFacts } from "./domfacts.js";

let n = 0;
const el = (role: string, name: string, extra: Partial<DomElementFact> = {}): DomElementFact =>
  ({ role, name, tag: "button", cssPath: `#e${n++}`, disabled: false, x: 0, y: 0, w: 40, h: 40, ...extra });
const facts = (elements: DomElementFact[], hasDialog = false): DomFacts => ({
  url: "http://app.test/checkout", title: "Shop", hasDialog, hasMenu: false, interactiveCount: elements.length,
  domNodeCount: 100, brokenImages: 0, overflowX: false, elements, forms: [],
} as unknown as DomFacts);
const opts = { allowedOrigins: ["http://app.test"], allowDestructive: false, cap: 80, hasDialog: false };
const labels = (f: DomFacts) => enumerateActions(f, { ...opts, hasDialog: f.hasDialog }).map((a) => a.label);

describe("password fields", () => {
  const form = () => facts([el("textbox", "Email", { tag: "input", inputType: "email" }), el("textbox", "Password", { tag: "input", inputType: "password" })]);

  it("are left alone in runs: Gremlin never chooses a password", () => {
    expect(labels(form()).some((l) => /Password/.test(l))).toBe(false);
  });

  it("are offered in agent sessions as a fill the agent gives the value for", () => {
    const pw = enumerateActions(form(), { ...opts, privateFields: true }).find((a) => /Password/.test(a.label));
    expect(pw?.label).toBe('Fill "Password" (password: give the value to type)');
    expect(pw?.payload).toMatchObject({ private: true, value: "" });
  });
});

describe("actions for ARIA widgets", () => {
  it("opens a custom select and keeps the first, middle and last option of its listbox", () => {
    const states = ["Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado", "Wyoming"];
    const out = labels(facts([el("combobox", "State"), ...states.map((s) => el("option", s, { tag: "div" }))]));
    expect(out).toContain('Open "State"');
    expect(out.filter((l) => states.some((s) => l === `Click "${s}"`))).toEqual(['Click "Alabama"', 'Click "Arkansas"', 'Click "Wyoming"']);
  });

  it("still selects from a native select", () => {
    expect(labels(facts([el("combobox", "Sort", { tag: "select", options: ["a", "b", "c"] })]))).toContain('Select "Sort" = b');
  });

  it("skips controls outside the accessibility tree and in live regions", () => {
    const out = labels(facts([el("button", "Cart"), el("button", "Behind modal", { hidden: true }), el("button", "Undo", { inLive: true })]));
    expect(out).toContain('Click "Cart"');
    expect(out).not.toContain('Click "Behind modal"');
    expect(out).not.toContain('Click "Undo"');
  });

  it("marks collapsed disclosure controls as opening hidden UI", () => {
    const [cart] = enumerateActions(facts([el("button", "Cart, 2 items", { expanded: false })]), opts);
    expect(cart?.payload).toMatchObject({ opens: true });
  });
});
