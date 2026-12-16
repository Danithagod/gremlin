import { expect, it } from "vitest";
import type { Finding } from "@gremlin/core";
import { loadBugs, scoreFindings } from "./eval.js";

const sample = (action: string, route = "/cart") => ({
  id: "GR-004", status: "confirmed", title: "Apply coupon control.dead js.exception", detectors: ["control.dead", "js.exception"],
  repro: { attempts: 3, reproduced: 3, check: { detector: "control.dead", action, route, trail: [action], message: "", data: {} } },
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
