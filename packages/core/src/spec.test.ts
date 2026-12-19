import { describe, expect, it } from "vitest";
import { parseAriaSnapshot, nodeText } from "./aria.js";
import { predSchema, propertyDraftSchema } from "./spec-schema.js";
import {
  activeSearch,
  checkProperty,
  compare,
  evaluatePred,
  parseValue,
  probeNames,
  resolveProbe,
  unresolvedProbes,
  type Pred,
  type Probe,
} from "./spec.js";

// A hand-written invoice screen (deliberately not a demo-app page).
const invoice = (lines: [string, string, string][], total: string, badge = "3") => `- banner:
  - link "Acme":
    - /url: /
  - link "Basket ${badge}":
    - /url: /basket
- main:
  - heading "Invoice" [level=1]
  - table:
    - rowgroup:
      - row "Item Unit Qty Line":
        - columnheader "Item"
        - columnheader "Unit"
        - columnheader "Qty"
    - rowgroup:
${lines
  .map(
    ([item, unit, qty]) => `      - row "${item} ${unit} ${qty}":
        - cell "${item}"
        - cell "${unit}"
        - cell "${qty}":
          - spinbutton "Qty of ${item}": "${qty}"
        - cell "Drop":
          - button "Drop ${item}"`,
  )
  .join("\n")}
  - paragraph:
    - text: "Grand total:"
    - strong: ${total}
  - checkbox "Gift wrap" [checked]
  - list:
    - listitem:
      - text: North
      - strong: "-$4.50"
    - listitem:
      - text: South
      - strong: +$4.50`;

const rowsProbe: Probe = {
  name: "lines",
  select: [{ role: "rowgroup", nth: 1 }, { role: "row" }],
  many: true,
  columns: {
    item: { from: "name", select: [{ role: "cell", nth: 0 }], parse: "text" },
    unit: { from: "name", select: [{ role: "cell", nth: 1 }], parse: "money" },
    qty: { from: "value", select: [{ role: "spinbutton" }], parse: "int" },
  },
};
const totalProbe: Probe = {
  name: "total",
  select: [{ role: "text", textMatches: "^Grand total" }, { sibling: "next" }],
  read: { from: "text", parse: "money" },
};
const badgeProbe: Probe = {
  name: "badge",
  select: [{ role: "link", nameMatches: "^Basket" }],
  read: { from: "name", regex: "(\\d+)", parse: "int" },
};
const balancesProbe: Probe = { name: "balances", select: [{ role: "listitem" }], many: true, read: { from: "text", select: [{ role: "strong" }], parse: "money" } };
const giftProbe: Probe = { name: "gift", select: [{ role: "checkbox", name: "Gift wrap" }], read: { from: "attr", attr: "checked", parse: "bool" } };
const probes = new Map([rowsProbe, totalProbe, badgeProbe, balancesProbe, giftProbe].map((p) => [p.name, p]));

const good = parseAriaSnapshot(invoice([["Pen", "$2.50", "2"], ["Pad", "$4", "1"]], "$9.00"));
const bad = parseAriaSnapshot(invoice([["Pen", "$2.50", "2"], ["Pad", "$4", "1"]], "$6.50"));

const subtotalRule: Pred = {
  op: "eq",
  args: [{ read: "total" }, { op: "sum", args: [{ op: "zipmul", args: [{ col: ["lines", "unit"] }, { col: ["lines", "qty"] }] }] }],
  tol: 0.005,
};

describe("snapshot parser", () => {
  it("reads roles, quoted names, attributes, inline text and props", () => {
    const root = parseAriaSnapshot(`- heading "Say \\"hi\\"" [level=2]\n- checkbox "A" [checked]\n- link "Home":\n  - /url: /home\n- strong: "-$1.00"\n- paragraph: plain words`);
    const [h, c, l, s, p] = root.children;
    expect(h).toMatchObject({ role: "heading", name: 'Say "hi"', attrs: { level: "2" } });
    expect(c!.attrs.checked).toBe(true);
    expect(l!.props.url).toBe("/home");
    expect(s!.text).toBe("-$1.00");
    expect(p!.text).toBe("plain words");
    expect(nodeText(root)).toContain("plain words");
  });
});

describe("probes", () => {
  it("resolve tables, siblings, regex reads, attributes and lists", () => {
    expect(resolveProbe(good, rowsProbe)).toEqual([
      { item: "Pen", unit: 2.5, qty: 2 },
      { item: "Pad", unit: 4, qty: 1 },
    ]);
    expect(resolveProbe(good, totalProbe)).toBe(9);
    expect(resolveProbe(good, badgeProbe)).toBe(3);
    expect(resolveProbe(good, balancesProbe)).toEqual([-4.5, 4.5]);
    expect(resolveProbe(good, giftProbe)).toBe(true);
  });

  it("parse money, signs and separators, and give unknown instead of 0", () => {
    expect(parseValue("$1,234.50", "money")).toBe(1234.5);
    expect(parseValue("-$36.00", "money")).toBe(-36);
    expect(parseValue("+$4.50", "money")).toBe(4.5);
    expect(parseValue("free", "money")).toBeNull();
    expect(parseValue("3 items", "int")).toBe(3);
  });

  it("ground: report probes that do not resolve on the screen they were written for", () => {
    const missing: Probe = { name: "tax", select: [{ role: "text", textMatches: "^Tax" }, { sibling: "next" }], read: { from: "text", parse: "money" } };
    const emptyList: Probe = { name: "notes", select: [{ role: "list" }, { role: "note" }], many: true };
    const noContainer: Probe = { name: "x", select: [{ role: "grid" }, { role: "row" }], many: true };
    expect(unresolvedProbes([rowsProbe, totalProbe, missing, emptyList, noContainer], good)).toEqual(["tax", "x"]);
  });
});

describe("evaluation", () => {
  it("holds on a correct screen and fails with a counterexample on a wrong one", () => {
    expect(evaluatePred(subtotalRule, { probes, after: good }).result).toBe(true);
    const ev = evaluatePred(subtotalRule, { probes, after: bad });
    expect(ev.result).toBe(false);
    expect(ev.values).toEqual(expect.arrayContaining([{ expr: "total", value: 6.5 }, { expr: "sum(zipmul(lines.unit, lines.qty))", value: 9 }]));
  });

  it("is unknown, never false, when a probe does not resolve", () => {
    const onOther = parseAriaSnapshot(`- heading "Elsewhere"`);
    expect(evaluatePred(subtotalRule, { probes, after: onOther }).result).toBe("unknown");
    expect(evaluatePred({ op: "eq", args: [{ read: "nope" }, { const: 1 }] }, { probes, after: good }).result).toBe("unknown");
  });

  it("covers every operator", () => {
    const t = (p: Pred, tree = good) => evaluatePred(p, { probes, after: tree }).result;
    expect(t({ op: "eq", args: [{ op: "count", args: [{ read: "lines" }] }, { const: 2 }] })).toBe(true);
    expect(t({ op: "eq", args: [{ op: "sum", args: [{ read: "balances" }] }, { const: 0 }] })).toBe(true);
    expect(t({ op: "eq", args: [{ read: "badge" }, { op: "sum", args: [{ col: ["lines", "qty"] }] }] })).toBe(true);
    expect(t({ op: "lt", args: [{ op: "min", args: [{ col: ["lines", "unit"] }] }, { op: "max", args: [{ col: ["lines", "unit"] }] }] })).toBe(true);
    expect(t({ op: "all", list: { col: ["lines", "unit"] }, cmp: "le", value: { const: 4 } })).toBe(true);
    expect(t({ op: "all", list: { col: ["lines", "unit"] }, cmp: "le", value: { const: 3 } })).toBe(false);
    expect(t({ op: "any", list: { col: ["lines", "item"] }, cmp: "includes", value: { const: "pa" } })).toBe(true);
    expect(t({ op: "contains", args: [{ col: ["lines", "item"] }, { const: "pen" }] })).toBe(true);
    expect(t({ op: "notContains", args: [{ col: ["lines", "item"] }, { const: "Ink" }] })).toBe(true);
    expect(t({ op: "subset", args: [{ col: ["lines", "item"] }, { col: ["lines", "item"] }] })).toBe(true);
    expect(t({ op: "sorted", list: { col: ["lines", "unit"] }, order: "asc" })).toBe(true);
    expect(t({ op: "sorted", list: { col: ["lines", "unit"] }, order: "desc" })).toBe(false);
    expect(t({ op: "eq", args: [{ read: "gift" }, { const: true }] })).toBe(true);
    expect(t({ op: "eq", args: [{ op: "*", args: [{ const: 3 }, { const: 1.5 }] }, { op: "-", args: [{ const: 5 }, { const: 0.5 }] }] })).toBe(true);
    expect(t({ op: "and", args: [{ op: "eq", args: [{ const: 1 }, { const: 1 }] }, { op: "eq", args: [{ read: "nope" }, { const: 1 }] }] })).toBe("unknown");
    expect(t({ op: "or", args: [{ op: "eq", args: [{ const: 1 }, { const: 1 }] }, { op: "eq", args: [{ read: "nope" }, { const: 1 }] }] })).toBe(true);
    expect(t({ op: "not", args: [{ op: "eq", args: [{ const: 1 }, { const: 2 }] }] })).toBe(true);
    expect(t({ op: "implies", args: [{ op: "eq", args: [{ const: 1 }, { const: 2 }] }, { op: "eq", args: [{ read: "nope" }, { const: 1 }] }] })).toBe(true);
    expect(t({ op: "eq", args: [{ op: "lower", args: [{ const: "ABC" }] }, { const: "abc" }] })).toBe(true);
  });

  it("compares money with a tolerance and strings without case", () => {
    expect(compare(10, "eq", 10.004)).toBe(true);
    expect(compare(10, "eq", 10.01)).toBe(false);
    expect(compare(10, "eq", 10.4, 0.5)).toBe(true);
    expect(compare("Abc ", "eq", "abc")).toBe(true);
    expect(compare("2", "lt", "10")).toBe(true);
  });
});

describe("properties", () => {
  const base = { scopePath: "/invoice", probes: [rowsProbe, totalProbe, badgeProbe] };

  it("apply invariants only on their screen", () => {
    const inv = { ...base, kind: "invariant" as const, post: subtotalRule };
    expect(checkProperty(inv, { after: bad, path: "/invoice" })).toMatchObject({ applies: true, result: false });
    expect(checkProperty(inv, { after: bad, path: "/elsewhere" }).applies).toBe(false);
  });

  // A docs sidebar with a filter box (the Voice-router case, 19 Dec): "the sidebar lists the
  // current page" is false once a search narrows the list, and that is not a bug.
  const docs = (typed: string, links: string[]) =>
    parseAriaSnapshot(
      [
        "- complementary:",
        `  - searchbox "Search documentation"${typed ? `: ${typed}` : ""}`,
        "  - navigation:",
        ...links.map((l) => `    - link "${l}"`),
        "- main:",
        '  - heading "Go" [level=1]',
      ].join("\n"),
    );
  const sidebar: Probe = { name: "sidebar", select: [{ role: "navigation" }, { role: "link" }], many: true, read: { from: "name" } };
  const current: Probe = { name: "current", select: [{ role: "heading", nth: 0 }], read: { from: "name" } };
  const search: Probe = { name: "searchText", select: [{ role: "searchbox" }], read: { from: "value" } };
  const listsCurrent: Pred = { op: "contains", args: [{ read: "sidebar" }, { read: "current" }] };

  it("do not judge a claim about a list while a search narrows it", () => {
    const inv = { scopePath: "/sdk/go", kind: "invariant" as const, probes: [sidebar, current], post: listsCurrent };
    expect(checkProperty(inv, { after: docs("", ["Overview", "Go"]), path: "/sdk/go" })).toMatchObject({ applies: true, result: true });
    expect(checkProperty(inv, { after: docs("", ["Overview"]), path: "/sdk/go" })).toMatchObject({ applies: true, result: false });
    expect(checkProperty(inv, { after: docs("Scaffold", ["Next.js"]), path: "/sdk/go" }).applies).toBe(false);
    expect(activeSearch(docs("Scaffold", []))?.name).toBe("Search documentation");
    expect(activeSearch(docs("", []))).toBeNull();
  });

  it("check an invariant only where its condition holds, and judge one that reads the search box", () => {
    const empty: Pred = { op: "eq", args: [{ read: "searchText" }, { const: "" }] };
    const inv = { scopePath: "/sdk/go", kind: "invariant" as const, probes: [sidebar, current, search], pre: empty, post: listsCurrent };
    expect(checkProperty(inv, { after: docs("", ["Overview"]), path: "/sdk/go" })).toMatchObject({ applies: true, result: false });
    expect(checkProperty(inv, { after: docs("Scaffold", ["Next.js"]), path: "/sdk/go" }).applies).toBe(false);
    // A claim about the search results themselves reads the box, so it is judged while searching.
    const matches: Pred = { op: "all", list: { read: "sidebar" }, cmp: "includes", value: { read: "searchText" } };
    const results = { scopePath: "/sdk/go", kind: "invariant" as const, probes: [sidebar, search], post: matches };
    expect(checkProperty(results, { after: docs("Next", ["Next.js", "Express"]), path: "/sdk/go" })).toMatchObject({ applies: true, result: false });
  });

  it("read a text field as what is typed in it: inline, as a textarea's child text, never its label", () => {
    // How the snapshot draws them (buggy-shop's chat, 19 Dec): a textarea's value is a child line.
    const form = parseAriaSnapshot(
      [
        '- textbox "Message":',
        "  - /placeholder: Ask about an order",
        "  - text: Do you ship to Canada?",
        '- textbox "Email": ada@example.com',
        '- textbox "Name"',
      ].join("\n"),
    );
    const read = (name: string, from: "text" | "value") => resolveProbe(form, { name: "v", select: [{ role: "textbox", name }], read: { from } });
    expect(read("Message", "value")).toBe("Do you ship to Canada?");
    expect(read("Message", "text")).toBe("Do you ship to Canada?");
    expect(read("Email", "value")).toBe("ada@example.com");
    expect(read("Name", "text")).toBe("");
  });

  it("check contracts with old() values, the trigger and the precondition", () => {
    const before = parseAriaSnapshot(invoice([["Pen", "$2.50", "2"], ["Pad", "$4", "1"]], "$9.00", "3"));
    const removedWrong = parseAriaSnapshot(invoice([["Pen", "$2.50", "2"]], "$5.00", "2"));
    const removedRight = parseAriaSnapshot(invoice([["Pad", "$4", "1"]], "$4.00", "1"));
    const contract = {
      ...base,
      kind: "contract" as const,
      trigger: { actionLabel: "Drop Pen" },
      pre: { op: "contains", args: [{ col: ["lines", "item"] }, { const: "Pen" }] } as Pred,
      post: {
        op: "and",
        args: [
          { op: "notContains", args: [{ col: ["lines", "item"] }, { const: "Pen" }] },
          { op: "eq", args: [{ op: "count", args: [{ read: "lines" }] }, { op: "-", args: [{ op: "count", args: [{ old: "lines" }] }, { const: 1 }] }] },
        ],
      } as Pred,
    };
    const ok = checkProperty(contract, { before, after: removedRight, path: "/invoice", actionLabel: 'Click "Drop Pen"' });
    expect(ok).toMatchObject({ applies: true, result: true });
    const wrong = checkProperty(contract, { before, after: removedWrong, path: "/invoice", actionLabel: 'Click "Drop Pen"' });
    expect(wrong).toMatchObject({ applies: true, result: false });
    expect(checkProperty(contract, { before, after: removedWrong, path: "/invoice", actionLabel: 'Click "Drop Pad"' }).applies).toBe(false);
    expect(checkProperty({ ...contract, trigger: { actionLabel: "/^click \"drop/" } }, { before, after: removedWrong, path: "/invoice", actionLabel: 'Click "Drop Pen"' }).applies).toBe(true);
  });

  it("validates model drafts and lists the probes a property reads", () => {
    const draft = propertyDraftSchema.parse({ claim: "Total equals the sum of lines", kind: "invariant", post: subtotalRule });
    expect(probeNames(draft).sort()).toEqual(["lines", "total"]);
    expect(predSchema.safeParse({ op: "eq", args: [{ read: "a" }] }).success).toBe(false);
    expect(propertyDraftSchema.safeParse({ claim: "x", kind: "invariant", post: subtotalRule }).success).toBe(false);
  });
});

describe("fixes from the GhostUI run (17 Dec)", () => {
  it("parses lines the snapshot writes as single-quoted YAML (text with a colon)", () => {
    const root = parseAriaSnapshot(
      [
        "- table:",
        "  - rowgroup:",
        '    - row "theme \'spectral\' No":',
        '      - cell "theme"',
        "    - 'row \"setTheme (theme: Theme) => void No\"':",
        '      - cell "setTheme"',
        "      - 'cell \"(theme: Theme) => void\"'",
        "      - 'cell \"it''s: quoted\"'",
      ].join("\n"),
    );
    const rows = descendantsOf(root).filter((n) => n.role === "row");
    expect(rows.map((r) => r.name)).toEqual(["theme 'spectral' No", "setTheme (theme: Theme) => void No"]);
    const cells = rows[1]!.children;
    expect(cells.map((c) => c.name)).toEqual(["setTheme", "(theme: Theme) => void", "it's: quoted"]);
  });

  it("applies a claim on a sibling page only where everything it reads is present", () => {
    const rowsOnly: Probe = { name: "returnRows", select: [{ role: "row", textMatches: "(theme|setTheme)" }], many: true, read: { from: "name" } };
    const claim = {
      kind: "invariant" as const,
      scopePath: "/docs/:slug",
      originPath: "/docs/theming",
      probes: [rowsOnly],
      post: { op: "eq", args: [{ op: "count", args: [{ read: "returnRows" }] }, { const: 3 }] } as Pred,
    };
    const theming = '- table:\n  - row "theme a"\n  - row "setTheme b"';
    const gettingStarted = '- heading "Getting Started" [level=1]\n- paragraph: Install the package';
    // On its own page the claim applies (and is false here: 2 rows, not 3).
    expect(checkProperty(claim, { after: theming, path: "/docs/theming" })).toMatchObject({ applies: true, result: false });
    // On a sibling docs page without the table it does not apply at all.
    expect(checkProperty(claim, { after: gettingStarted, path: "/docs/getting-started" }).applies).toBe(false);
    // On a sibling page that has the same table it applies like on its own page.
    expect(checkProperty(claim, { after: theming, path: "/docs/hooks" }).applies).toBe(true);
    // A property without an origin keeps the old behaviour (the template is its scope).
    const { originPath: _o, ...noOrigin } = claim;
    expect(checkProperty(noOrigin, { after: gettingStarted, path: "/docs/getting-started" }).applies).toBe(true);
  });

  it("matches a regex trigger written for the control's name alone", () => {
    const contract = {
      kind: "contract" as const,
      scopePath: "/docs/theming",
      probes: [],
      trigger: { actionLabel: "/^switch$/" },
      post: { op: "eq", args: [{ const: 1 }, { const: 1 }] } as Pred,
    };
    expect(checkProperty(contract, { before: "- text: a", after: "- text: a", path: "/docs/theming", actionLabel: 'Click "switch"' }).applies).toBe(true);
    expect(checkProperty(contract, { before: "- text: a", after: "- text: a", path: "/docs/theming", actionLabel: 'Click "switches"' }).applies).toBe(false);
  });
});

function descendantsOf(node: { children: unknown[] }): Array<{ role: string; name: string; children: Array<{ name: string }> }> {
  const out: Array<{ role: string; name: string; children: Array<{ name: string }> }> = [];
  const walk = (n: { children: unknown[] }) => {
    for (const c of n.children as Array<{ role: string; name: string; children: Array<{ name: string }> }>) {
      out.push(c);
      walk(c as unknown as { children: unknown[] });
    }
  };
  walk(node);
  return out;
}
