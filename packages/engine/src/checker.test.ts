import { describe, expect, it } from "vitest";
import type { Probe, PropertyDraft } from "@gremlin/core";
import { PropertyChecker, scopePathOf, type TraceState } from "./checker.js";

const list = (rows: [string, number][], shown = rows.length) => `- main:
  - heading "Reading list" [level=1]
  - text: "Showing ${shown} books"
  - table:
${rows.map(([t, p]) => `    - row "${t} ${p} Remove":
      - cell "${t}"
      - cell "${p}"
      - cell "Remove":
        - button "Remove"`).join("\n")}
  - text: "Pages: ${rows.reduce((a, [, p]) => a + p, 0)}"`;

const probes: Probe[] = [
  { name: "books", select: [{ role: "row", textMatches: "Remove" }], many: true, columns: {
    title: { from: "name", select: [{ role: "cell", nth: 0 }] },
    pages: { from: "name", select: [{ role: "cell", nth: 1 }], parse: "int" },
  } },
  { name: "shown", select: [{ role: "text", textMatches: "^Showing" }], read: { from: "text", parse: "int" } },
];

const countMatches: PropertyDraft = {
  claim: "The 'Showing N' count equals the number of rows",
  kind: "invariant",
  post: { op: "eq", args: [{ read: "shown" }, { op: "count", args: [{ read: "books" }] }] },
};
const removeOne: PropertyDraft = {
  claim: "Remove takes exactly that book out of the list",
  kind: "contract",
  trigger: { actionLabel: 'Click "Remove"' },
  post: { op: "and", args: [
    { op: "eq", args: [{ op: "count", args: [{ read: "books" }] }, { op: "-", args: [{ op: "count", args: [{ old: "books" }] }, { const: 1 }] }] },
    { op: "not", args: [{ op: "any", list: { col: ["books", "title"] }, cmp: "within", value: { target: "text" } }] },
  ] },
};

const step = (i: number, before: string, after: string, actionLabel: string, extra: Partial<TraceState> = {}): TraceState => ({
  stepId: `st_${i}`, surfaceId: "s1", afterSurfaceId: "s1", actionLabel, before, after,
  beforeUrl: "http://app.test/books", afterUrl: "http://app.test/books", ...extra,
});

function make() {
  const events: Record<string, unknown>[] = [];
  return { checker: new PropertyChecker((e) => events.push(e)), events };
}

describe("PropertyChecker", () => {
  it("scopes screens by path, ignoring ids and query", () => {
    expect(scopePathOf("http://x.test/orders/123?tab=2")).toBe("/orders/:id");
    expect(scopePathOf("http://x.test/")).toBe("/");
    expect(scopePathOf("http://x.test/#/work/12")).toBe("/work/:id");
  });

  it("retires properties whose probes are unbound or undefined", () => {
    const { checker, events } = make();
    const snap = list([["Dune", 412]]);
    const bad: Probe = { name: "ghost", select: [{ role: "spinbutton", name: "Nope" }], read: { from: "value" } };
    const unbound = checker.ground([...probes, bad], snap);
    expect(unbound).toEqual(["ghost"]);
    const r = checker.add({
      drafts: [countMatches, { claim: "Ghost value is positive", kind: "invariant", post: { op: "gt", args: [{ read: "ghost" }, { const: 0 }] } },
        { claim: "Undefined probe is positive", kind: "invariant", post: { op: "gt", args: [{ read: "never" }, { const: 0 }] } }],
      probes: [...probes, bad], unbound, url: "http://app.test/books", surfaceId: "s1", source: "spec-surface",
    });
    expect(r.added.map((p) => p.id)).toEqual(["P-001"]);
    expect(checker.summary()).toMatchObject({ proposed: 3, active: 1, retiredUnbound: 2 });
    expect(events.filter((e) => e.type === "property.retired")).toHaveLength(2);
  });

  it("checks invariants and contracts on each step and counts results", () => {
    const { checker } = make();
    checker.add({ drafts: [countMatches, removeOne], probes, unbound: [], url: "http://app.test/books", surfaceId: "s1", source: "spec-surface" });
    const two = list([["Dune", 412], ["Emma", 474]]);
    const one = list([["Emma", 474]]);
    // Correct removal: both hold.
    expect(checker.onStep(step(1, two, one, 'Click "Remove"', { target: "Dune 412 Remove" }))).toEqual([]);
    // Wrong row removed: the contract fails on membership.
    const v = checker.onStep(step(2, two, list([["Dune", 412]]), 'Click "Remove"', { target: "Dune 412 Remove" }));
    expect(v.map((x) => x.property.id)).toEqual(["P-002"]);
    expect(checker.toSignal(v[0]!)).toMatchObject({ detector: "spec.contract", category: "functional", weight: 0.6, stepId: "st_2" });
    // A stale count: the invariant fails. Unrelated actions do not trigger the contract.
    const w = checker.onStep(step(3, one, list([["Emma", 474]], 2), 'Click "Sort"'));
    expect(w.map((x) => x.property.kind)).toEqual(["invariant"]);
    expect(checker.statsOf("P-001")).toEqual({ checked: 3, held: 2, violated: 1, unknown: 0 });
    expect(checker.statsOf("P-002")).toEqual({ checked: 2, held: 1, violated: 1, unknown: 0 });
  });

  it("does not hold a contract against an action that failed, but still checks invariants", () => {
    const { checker } = make();
    checker.add({ drafts: [countMatches, removeOne], probes, unbound: [], url: "http://app.test/books", surfaceId: "s1", source: "spec-surface" });
    const two = list([["Dune", 412], ["Emma", 474]]);
    // The click timed out: nothing was removed, which is no evidence against the contract.
    expect(checker.onStep(step(1, two, two, 'Click "Remove"', { target: "Dune 412 Remove", actionFailed: true }))).toEqual([]);
    expect(checker.statsOf("P-002")).toEqual({ checked: 0, held: 0, violated: 0, unknown: 0 });
    // A stale count is still a stale count, whether or not the action went through.
    const v = checker.onStep(step(2, two, list([["Dune", 412], ["Emma", 474]], 3), 'Click "Remove"', { actionFailed: true }));
    expect(v.map((x) => x.property.kind)).toEqual(["invariant"]);
  });

  it("checks a property written late against the recorded trace", () => {
    const { checker } = make();
    const two = list([["Dune", 412], ["Emma", 474]]);
    checker.onStep(step(1, two, list([["Dune", 412]]), 'Click "Remove"', { target: "Dune 412 Remove" }));
    checker.onStep(step(2, two, two, 'Click "Sort"'));
    const r = checker.add({ drafts: [removeOne], probes, unbound: [], url: "http://app.test/books", surfaceId: "s1", source: "judge-step" });
    expect(r.violations).toHaveLength(1);
    expect(r.violations[0]).toMatchObject({ retroactive: true, state: { stepId: "st_1" } });
  });

  it("ignores states on other screens and treats unreadable values as unknown, never false", () => {
    const { checker } = make();
    checker.add({ drafts: [countMatches], probes, unbound: [], url: "http://app.test/books", surfaceId: "s1", source: "spec-surface" });
    const other = step(1, "- main:\n  - heading \"About\"", "- main:\n  - heading \"About\"", 'Click "About"', { afterUrl: "http://app.test/about" });
    expect(checker.onStep(other)).toEqual([]);
    const noCount = step(2, list([]), "- main:\n  - table:\n    - row \"Dune 412 Remove\":\n      - cell \"Dune\"", 'Click "Refresh"');
    expect(checker.onStep(noCount)).toEqual([]);
    expect(checker.statsOf("P-001")).toMatchObject({ checked: 1, unknown: 1, violated: 0 });
    expect(checker.vacuous().map((p) => p.id)).toEqual(["P-001"]);
  });

  it("checks persists only on the reload that follows the trigger, with old() before the trigger", () => {
    const { checker } = make();
    const kept: PropertyDraft = { ...removeOne, claim: "A removed book stays removed after reload", kind: "persists" };
    checker.add({ drafts: [kept], probes, unbound: [], url: "http://app.test/books", surfaceId: "s1", source: "spec-surface" });
    const two = list([["Dune", 412], ["Emma", 474]]);
    const one = list([["Emma", 474]]);
    // The trigger step itself is not checked for persists.
    expect(checker.onStep(step(1, two, one, 'Click "Remove"', { target: "Dune 412 Remove" }))).toEqual([]);
    // The reload brings the book back: violated.
    const v = checker.onStep(step(2, two, two, "Reload the page", { reloadOf: 'Click "Remove"', target: "Dune 412 Remove" }));
    expect(v.map((x) => x.property.kind)).toEqual(["persists"]);
  });

  it("stops reporting a property after a few violations and drops retired ones", () => {
    const { checker } = make();
    checker.add({ drafts: [countMatches], probes, unbound: [], url: "http://app.test/books", surfaceId: "s1", source: "spec-surface" });
    const bad = list([["Dune", 412]], 5);
    const counts = [1, 2, 3, 4, 5].map((i) => checker.onStep(step(i, bad, bad, 'Click "Sort"')).length);
    expect(counts).toEqual([1, 1, 1, 0, 0]);
    checker.retire("P-001", "wrong: misreads the count");
    expect(checker.onStep(step(6, bad, bad, 'Click "Sort"'))).toEqual([]);
    expect(checker.summary()).toMatchObject({ retiredWrong: 1, active: 0 });
  });
});
