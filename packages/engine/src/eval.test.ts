import { expect, it } from "vitest";
import type { Finding } from "@gremlin/core";
import { loadBugs, scoreFindings } from "./eval.js";

const sample = (action: string, route = "/cart", detector = "control.dead", data: Record<string, unknown> = {}) => ({
  id: "GR-004", status: "confirmed", title: "Apply coupon control.dead js.exception", detectors: ["control.dead", "js.exception"],
  repro: { attempts: 3, reproduced: 3, check: { detector, action, route, trail: [action], message: "", data } },
}) as Finding;
const score = (f: Finding) => scoreFindings(loadBugs(), [f]).rows.filter((r) => r.found).map((r) => r.bug.id);
it("requires the actual coupon control on the cart and a complete replay", () => {
  const f = sample('Click "Apply coupon"');
  expect(score(f)).toEqual(["B03"]);
  expect(score(sample('Click "Help"'))).toEqual([]);
  expect(score(sample('Click "Apply coupon"', "/about"))).toEqual([]);
  f.repro!.attempts = 1;
  expect(score(f)).toEqual([]);
});
it("does not give credit from free text or secondary detectors", () => {
  const f = sample('Click "Apply coupon"');
  delete f.repro!.check;
  expect(score(f)).toEqual([]);
});
it("credits B09 only for a verified back failure on the confirmation route", () => {
  const back = (action: string, route: string, expected: string, landed: string) =>
    sample(action, route, "nav.back-broken", { expected, landed });
  expect(score(back('Click "Keep shopping"', "/confirmation", "s13", "s18"))).toEqual(["B09"]);
  expect(score(back('Click "Buggy Shop"', "/confirmation", "s13", "s18"))).toEqual(["B09"]);
  expect(score(back('Click "Keep shopping"', "/confirmation", "s13", "s13"))).toEqual([]);
  expect(score(back('Click "Keep shopping"', "/checkout", "s13", "s18"))).toEqual([]);
});
it("credits a planted bug at most once even when two findings assert it", () => {
  const first = sample('Click "Apply coupon"');
  const second = { ...sample('Click "Apply coupon"'), id: "GR-009" } as Finding;
  const rows = scoreFindings(loadBugs(), [first, second]).rows;
  expect(rows.find((r) => r.bug.id === "B03")?.by).toBe("GR-004");
  expect(rows.filter((r) => r.found)).toHaveLength(1);
});
