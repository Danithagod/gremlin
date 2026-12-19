import { expect, it } from "vitest";
import type { Finding } from "@gremlin/core";
import { formatRepeats, loadBugs, scoreFindings, summarizeRepeats, type RepeatRun } from "./eval.js";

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

it("summarises repeated evals: worst, median, best, and how often each bug was credited", () => {
  const run = (hits: string[], alarms: string[] = []): RepeatRun => ({
    sets: [{ name: "detector (b)", total: 4, hits }, { name: "false alarms", total: 0, hits: alarms }],
    durationMs: 300_000,
    modelCalls: 50,
    folder: "runs/x",
  });
  const runs = [run(["B01", "B02", "B03"]), run(["B02", "B03"], ["GR-004"]), run(["B01", "B02", "B03", "B04"]), run(["B02", "B03", "B04"])];
  const [b, alarms] = summarizeRepeats(runs, { "detector (b)": ["B01", "B02", "B03", "B04", "B05"] });
  expect(b).toMatchObject({ worst: 2, median: 3, best: 4, scores: [3, 2, 4, 3] });
  expect(b!.perId).toEqual([
    { id: "B01", hits: 2 },
    { id: "B02", hits: 4 },
    { id: "B03", hits: 4 },
    { id: "B04", hits: 2 },
    { id: "B05", hits: 0 },
  ]);
  // Fewer false alarms is better, so the worst run is the one with the most.
  expect(alarms).toMatchObject({ worst: 1, median: 0, best: 0 });
  const text = formatRepeats(runs, [b!, alarms!]);
  expect(text).toContain("detector (b): worst 2/4, median 3/4, best 4/4");
  expect(text).toContain("credited in fewer than 4 runs: B01 2/4, B04 2/4, B05 0/4");
  expect(summarizeRepeats(runs.slice(0, 2))[0]!.median).toBe(2.5);
});
