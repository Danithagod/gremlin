/**
 * The property language and its evaluator (PRD v2 §10A). The model writes probes and
 * properties as data; this module evaluates them against parsed snapshots. Pure: no
 * browser, no model, no clock. The same code runs in the engine and inside generated
 * reproduction scripts.
 *
 * Results are three-valued: true, false or unknown. Unknown (a probe that does not
 * resolve, a value that does not parse) never makes a property false.
 */

import { descendants, nextSibling, nodeText, parseAriaSnapshot, type AriaNode } from "./aria.js";
import { routePathname } from "./fingerprint.js";

// ---------------------------------------------------------------------------
// Types (the zod schemas that validate model output live in spec-schema.ts, so this
// module stays dependency-free and can be copied next to a reproduction script)
// ---------------------------------------------------------------------------

export interface SelectStep {
  role?: string;
  name?: string;
  nameMatches?: string;
  textMatches?: string;
  nth?: number;
  sibling?: "next";
  /** The node must carry this attribute, e.g. "selected" or "checked" */
  attr?: string;
}

export type ParseKind = "text" | "int" | "number" | "money" | "bool";

export interface ProbeRead {
  /** Where the raw text comes from. Default "all" (the node's visible text) */
  from?: "name" | "text" | "value" | "all" | "attr" | "count";
  attr?: string;
  /** Descend from the matched node first */
  select?: SelectStep[];
  regex?: string;
  /** Default "text" */
  parse?: ParseKind;
}

export interface Probe {
  name: string;
  select: SelectStep[];
  many?: boolean;
  columns?: Record<string, ProbeRead>;
  read?: ProbeRead;
}

export type Expr =
  | { const: number | string | boolean }
  | { read: string }
  | { old: string }
  | { col: [string, string] }
  | { oldCol: [string, string] }
  | { target: "text" | "number" | "money" }
  | { op: "sum" | "count" | "min" | "max" | "lower" | "trim" | "len"; args: [Expr] }
  | { op: "+" | "-" | "*" | "/"; args: [Expr, Expr] }
  | { op: "zipmul"; args: [Expr, Expr] };

export type Cmp = "eq" | "ne" | "lt" | "le" | "gt" | "ge" | "includes" | "within";

export type Pred =
  | { op: "eq" | "ne" | "lt" | "le" | "gt" | "ge"; args: [Expr, Expr]; tol?: number }
  | { op: "contains" | "notContains"; args: [Expr, Expr] }
  | { op: "subset"; args: [Expr, Expr] }
  | { op: "all" | "any"; list: Expr; cmp: Cmp; value: Expr }
  | { op: "sorted"; list: Expr; order: "asc" | "desc" }
  | { op: "and" | "or"; args: Pred[] }
  | { op: "not"; args: [Pred] }
  | { op: "implies"; args: [Pred, Pred] };

export type PropertyKind = "invariant" | "contract" | "eventually" | "persists";

/** What the model writes for one property (the engine adds id, scope, probes and status). */
export interface PropertyDraft {
  claim: string;
  kind: PropertyKind;
  trigger?: { actionLabel: string };
  pre?: Pred;
  post: Pred;
  withinMs?: number;
}

export interface Property extends PropertyDraft {
  id: string;
  /** Normalized path of the screen it was written for; invariants apply where it matches */
  scopePath: string;
  /**
   * The concrete path it was written on (/docs/theming when the scope is /docs/:slug). On
   * another page of the scope it applies only where every probe it reads finds something.
   */
  originPath?: string;
  surfaceId: string;
  /** The probes the property reads, copied in so the property can be evaluated on its own */
  probes: Probe[];
  /** "declared": written by the developer or their coding agent in gremlin.properties.json */
  source: "spec-surface" | "judge-step" | "mission" | "declared";
  /** For declared properties: the id of the claim in gremlin.properties.json ("D1") */
  declaredId?: string;
  status: "active" | "retired";
  retiredReason?: string;
}

/** The fields needed to check a property. */
export type CheckableProperty = Pick<Property, "kind" | "scopePath" | "post" | "probes"> & Partial<Pick<Property, "trigger" | "pre" | "originPath">>;

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

export type Scalar = number | string | boolean;
export type Value = Scalar | null | Value[] | { [column: string]: Scalar | null };
/** null means unknown */
const UNKNOWN = null;

export function parseValue(raw: string | undefined | null, kind: ParseKind): Scalar | null {
  if (raw == null) return UNKNOWN;
  const s = String(raw).trim();
  switch (kind) {
    case "text":
      return s;
    case "bool":
      if (/^(true|yes|on|checked|selected|1)$/i.test(s)) return true;
      if (/^(false|no|off|unchecked|0|)$/i.test(s)) return false;
      return UNKNOWN;
    case "int":
    case "number":
    case "money": {
      const m = /([-+−]?)\s*[^\d\-+−]{0,4}?\s*(\d[\d,]*(?:\.\d+)?|\.\d+)/.exec(s);
      if (!m) return UNKNOWN;
      const sign = m[1] === "-" || m[1] === "−" ? -1 : 1;
      const n = Number(m[2]!.replace(/,/g, "")) * sign;
      if (!Number.isFinite(n)) return UNKNOWN;
      return kind === "int" ? Math.trunc(n) : n;
    }
  }
}

// ---------------------------------------------------------------------------
// Probe resolution
// ---------------------------------------------------------------------------

function safeRegex(source: string | undefined): RegExp | null {
  if (!source) return null;
  try {
    return new RegExp(source, "i");
  } catch {
    return null;
  }
}

function matches(node: AriaNode, step: SelectStep): boolean {
  if (step.role && node.role !== step.role) return false;
  if (step.attr && node.attrs[step.attr] === undefined) return false;
  if (step.name != null && node.name.trim().toLowerCase() !== step.name.trim().toLowerCase()) return false;
  const nameRe = safeRegex(step.nameMatches);
  if (step.nameMatches && (!nameRe || !nameRe.test(node.name))) return false;
  const textRe = safeRegex(step.textMatches);
  if (step.textMatches && (!textRe || !textRe.test(node.text || nodeText(node)))) return false;
  return true;
}

/** Apply select steps from a set of starting nodes. Each step searches descendants, or the next sibling. */
export function select(from: AriaNode[], steps: SelectStep[]): AriaNode[] {
  let current = from;
  for (const step of steps) {
    let next: AriaNode[] = [];
    if (step.sibling === "next") {
      for (const n of current) {
        const sib = nextSibling(n);
        if (sib && matches(sib, step)) next.push(sib);
      }
    } else {
      const seen = new Set<AriaNode>();
      for (const n of current) for (const d of descendants(n)) if (!seen.has(d) && matches(d, step)) {
        seen.add(d);
        next.push(d);
      }
      next.sort((a, b) => a.order - b.order);
    }
    if (step.nth != null) next = next[step.nth] ? [next[step.nth]!] : [];
    current = next;
    if (!current.length) break;
  }
  return current;
}

const TEXT_FIELDS = new Set(["textbox", "searchbox", "spinbutton"]);

/** What is typed in a text field: its inline value, or a textarea's child text lines. */
export function fieldValue(n: AriaNode): string {
  return (n.text || n.children.filter((c) => c.role === "text").map((c) => c.text || c.name).join("\n")).trim();
}

function readNode(node: AriaNode, read: ProbeRead): Scalar | null {
  const targets = read.select ? select([node], read.select) : [node];
  const target = targets[0];
  if (!target) return read.from === "count" ? 0 : UNKNOWN;
  if (read.from === "count") return targets.length;
  let raw: string | undefined;
  const parse = read.parse ?? "text";
  switch (read.from ?? "all") {
    case "name":
      raw = target.name;
      break;
    case "text":
    case "value":
      // A text field reads as what is typed in it: inline for an input, as child text lines for a
      // textarea; never its label or placeholder, so an empty field reads as empty.
      raw = TEXT_FIELDS.has(target.role) ? fieldValue(target) : target.text || (read.from === "text" ? nodeText(target) : "");
      break;
    case "attr": {
      const a = read.attr ? target.attrs[read.attr] : undefined;
      if (parse === "bool") return a === undefined ? false : a === true || a !== "false";
      raw = a === undefined ? undefined : String(a);
      break;
    }
    default:
      raw = nodeText(target);
  }
  if (raw != null && read.regex) {
    const re = safeRegex(read.regex);
    const m = re?.exec(raw);
    raw = m ? (m[1] ?? m[0]) : undefined;
  }
  return parseValue(raw, parse);
}

const DEFAULT_READ: ProbeRead = {};

/** Resolve one probe on a tree: a scalar, a list (many), a table (many + columns), or unknown. */
export function resolveProbe(root: AriaNode, probe: Probe): Value {
  const nodes = select([root], probe.select);
  const read = probe.read ?? DEFAULT_READ;
  if (probe.many) {
    if (probe.columns) {
      return nodes.map((n) => {
        const row: { [k: string]: Scalar | null } = {};
        for (const [col, r] of Object.entries(probe.columns!)) row[col] = readNode(n, r);
        return row;
      });
    }
    return nodes.map((n) => readNode(n, read));
  }
  const node = nodes[0];
  if (!node) return read.from === "count" ? 0 : UNKNOWN;
  if (probe.columns) {
    const row: { [k: string]: Scalar | null } = {};
    for (const [col, r] of Object.entries(probe.columns)) row[col] = readNode(node, r);
    return row;
  }
  return readNode(node, read);
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

export type Truth = true | false | "unknown";

export interface EvalContext {
  probes: Map<string, Probe>;
  after: AriaNode;
  before?: AriaNode;
  /** Visible text of the row, list item or card that contained the acted-on control */
  target?: string;
}

export interface Evaluation {
  result: Truth;
  /** Every sub-expression evaluated, as readable text, with its value: the counterexample */
  values: { expr: string; value: Value }[];
}

export function exprText(e: Expr): string {
  if ("const" in e) return JSON.stringify(e.const);
  if ("read" in e) return e.read;
  if ("old" in e) return `old(${e.old})`;
  if ("col" in e) return `${e.col[0]}.${e.col[1]}`;
  if ("oldCol" in e) return `old(${e.oldCol[0]}.${e.oldCol[1]})`;
  if ("target" in e) return `target.${e.target}`;
  if (e.op === "+" || e.op === "-" || e.op === "*" || e.op === "/") return `(${exprText(e.args[0])} ${e.op} ${exprText(e.args[1])})`;
  return `${e.op}(${e.args.map(exprText).join(", ")})`;
}

export function predText(p: Pred): string {
  switch (p.op) {
    case "and":
    case "or":
      return p.args.map(predText).join(` ${p.op} `);
    case "not":
      return `not (${predText(p.args[0])})`;
    case "implies":
      return `(${predText(p.args[0])}) implies (${predText(p.args[1])})`;
    case "all":
    case "any":
      return `${p.op} of ${exprText(p.list)} ${p.cmp} ${exprText(p.value)}`;
    case "sorted":
      return `${exprText(p.list)} sorted ${p.order}`;
    default:
      return `${exprText(p.args[0])} ${p.op} ${exprText(p.args[1])}`;
  }
}

const isNum = (v: Value): v is number => typeof v === "number" && Number.isFinite(v);
const isList = (v: Value): v is Value[] => Array.isArray(v);

class Evaluator {
  readonly values: { expr: string; value: Value }[] = [];
  private cache = new Map<string, Value>();
  constructor(private ctx: EvalContext) {}

  private probe(name: string, which: "after" | "before"): Value {
    const key = `${which}:${name}`;
    if (this.cache.has(key)) return this.cache.get(key)!;
    const probe = this.ctx.probes.get(name);
    const tree = which === "after" ? this.ctx.after : this.ctx.before;
    const v = probe && tree ? resolveProbe(tree, probe) : UNKNOWN;
    this.cache.set(key, v);
    return v;
  }

  private note(e: Expr, v: Value): Value {
    if (!("const" in e)) this.values.push({ expr: exprText(e), value: v });
    return v;
  }

  expr(e: Expr): Value {
    if ("const" in e) return e.const;
    if ("read" in e) return this.note(e, this.probe(e.read, "after"));
    if ("old" in e) return this.note(e, this.ctx.before ? this.probe(e.old, "before") : UNKNOWN);
    if ("target" in e) return this.note(e, this.ctx.target == null ? UNKNOWN : e.target === "text" ? this.ctx.target : parseValue(this.ctx.target, e.target));
    if ("col" in e || "oldCol" in e) {
      const [name, column] = "col" in e ? e.col : e.oldCol;
      const table = this.probe(name, "col" in e ? "after" : "before");
      if (!isList(table)) return this.note(e, UNKNOWN);
      return this.note(e, table.map((row) => (row && typeof row === "object" && !Array.isArray(row) ? (row[column] ?? UNKNOWN) : UNKNOWN)));
    }
    const a = this.expr(e.args[0] as Expr);
    switch (e.op) {
      case "count":
      case "len":
        return this.note(e, isList(a) ? a.length : typeof a === "string" ? a.length : UNKNOWN);
      case "sum":
      case "min":
      case "max": {
        if (!isList(a) || a.some((x) => !isNum(x))) return this.note(e, isList(a) && a.length === 0 && e.op === "sum" ? 0 : UNKNOWN);
        const nums = a as number[];
        if (!nums.length) return this.note(e, UNKNOWN);
        return this.note(e, e.op === "sum" ? round(nums.reduce((s, x) => s + x, 0)) : e.op === "min" ? Math.min(...nums) : Math.max(...nums));
      }
      case "lower":
        return this.note(e, typeof a === "string" ? a.toLowerCase() : isList(a) ? a.map((x) => (typeof x === "string" ? x.toLowerCase() : x)) : UNKNOWN);
      case "trim":
        return this.note(e, typeof a === "string" ? a.trim() : UNKNOWN);
      default: {
        const b = this.expr((e.args as [Expr, Expr])[1]);
        if (e.op === "zipmul") {
          if (!isList(a) || !isList(b) || a.length !== b.length || [...a, ...b].some((x) => !isNum(x))) return this.note(e, UNKNOWN);
          return this.note(e, (a as number[]).map((x, i) => round(x * (b[i] as number))));
        }
        if (!isNum(a) || !isNum(b)) return this.note(e, UNKNOWN);
        const v = e.op === "+" ? a + b : e.op === "-" ? a - b : e.op === "*" ? a * b : b === 0 ? UNKNOWN : a / b;
        return this.note(e, v == null ? UNKNOWN : round(v));
      }
    }
  }

  pred(p: Pred): Truth {
    switch (p.op) {
      case "and": {
        const rs = p.args.map((x) => this.pred(x));
        return rs.includes(false) ? false : rs.includes("unknown") ? "unknown" : true;
      }
      case "or": {
        const rs = p.args.map((x) => this.pred(x));
        return rs.includes(true) ? true : rs.includes("unknown") ? "unknown" : false;
      }
      case "not": {
        const r = this.pred(p.args[0]);
        return r === "unknown" ? r : !r;
      }
      case "implies": {
        const a = this.pred(p.args[0]);
        if (a === false) return true;
        const b = this.pred(p.args[1]);
        if (a === true) return b;
        return b === true ? true : "unknown";
      }
      case "all":
      case "any": {
        const list = this.expr(p.list);
        const value = this.expr(p.value);
        if (!isList(list) || value === UNKNOWN) return "unknown";
        const rs = list.map((x) => compare(x, p.cmp, value));
        if (p.op === "all") return rs.includes(false) ? false : rs.includes("unknown") ? "unknown" : true;
        return rs.includes(true) ? true : rs.includes("unknown") || !rs.length ? (rs.length ? "unknown" : false) : false;
      }
      case "sorted": {
        const list = this.expr(p.list);
        if (!isList(list) || list.some((x) => x === UNKNOWN || typeof x === "object")) return "unknown";
        for (let i = 1; i < list.length; i++) {
          const c = order(list[i - 1] as Scalar, list[i] as Scalar);
          if (c === null) return "unknown";
          if (p.order === "asc" ? c > 0 : c < 0) return false;
        }
        return true;
      }
      case "contains":
      case "notContains": {
        const hay = this.expr(p.args[0]);
        const needle = this.expr(p.args[1]);
        if (hay === UNKNOWN || needle === UNKNOWN) return "unknown";
        let found: Truth;
        if (isList(hay)) found = hay.some((x) => compare(x, "eq", needle) === true);
        else if (typeof hay === "string") found = hay.toLowerCase().includes(String(needle).toLowerCase());
        else return "unknown";
        return p.op === "contains" ? found : !found;
      }
      case "subset": {
        const a = this.expr(p.args[0]);
        const b = this.expr(p.args[1]);
        if (!isList(a) || !isList(b)) return "unknown";
        return a.every((x) => b.some((y) => compare(x, "eq", y) === true));
      }
      default: {
        const a = this.expr(p.args[0]);
        const b = this.expr(p.args[1]);
        return compare(a, p.op, b, p.tol);
      }
    }
  }
}

function round(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

function order(a: Scalar, b: Scalar): number | null {
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "string" && typeof b === "string") return a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
  return null;
}

export function compare(a: Value, cmp: Cmp, b: Value, tol?: number): Truth {
  if (a === UNKNOWN || b === UNKNOWN) return "unknown";
  if (typeof a === "object" || typeof b === "object") {
    if (cmp === "eq" || cmp === "ne") {
      const same = JSON.stringify(a) === JSON.stringify(b);
      return cmp === "eq" ? same : !same;
    }
    return "unknown";
  }
  if (cmp === "includes") return String(a).toLowerCase().includes(String(b).toLowerCase());
  if (cmp === "within") return String(b).toLowerCase().includes(String(a).toLowerCase());
  if (typeof a === "number" && typeof b === "number") {
    const t = tol ?? 0.005;
    switch (cmp) {
      case "eq": return Math.abs(a - b) <= t;
      case "ne": return Math.abs(a - b) > t;
      case "lt": return a < b - t;
      case "le": return a <= b + t;
      case "gt": return a > b + t;
      case "ge": return a >= b - t;
    }
  }
  if (typeof a === "string" && typeof b === "string") {
    const x = a.trim().toLowerCase();
    const y = b.trim().toLowerCase();
    if (cmp === "eq") return x === y;
    if (cmp === "ne") return x !== y;
    const c = order(a.trim(), b.trim())!;
    return cmp === "lt" ? c < 0 : cmp === "le" ? c <= 0 : cmp === "gt" ? c > 0 : c >= 0;
  }
  if (typeof a === "boolean" && typeof b === "boolean") {
    if (cmp === "eq") return a === b;
    if (cmp === "ne") return a !== b;
  }
  return "unknown";
}

export function evaluatePred(pred: Pred, ctx: EvalContext): Evaluation {
  const ev = new Evaluator(ctx);
  const result = ev.pred(pred);
  return { result, values: ev.values };
}

// ---------------------------------------------------------------------------
// Property checks
// ---------------------------------------------------------------------------

/** Probe names a property reads, so the engine can copy only those probes into it. */
export function probeNames(p: Pick<PropertyDraft, "pre" | "post">): string[] {
  const names = new Set<string>();
  const fromExpr = (e: Expr): void => {
    if ("read" in e) names.add(e.read);
    else if ("old" in e) names.add(e.old);
    else if ("col" in e) names.add(e.col[0]);
    else if ("oldCol" in e) names.add(e.oldCol[0]);
    else if ("target" in e || "const" in e) return;
    else if ("op" in e) e.args.forEach((a) => fromExpr(a as Expr));
  };
  const fromPred = (q: Pred): void => {
    if (q.op === "and" || q.op === "or") q.args.forEach(fromPred);
    else if (q.op === "not") fromPred(q.args[0]);
    else if (q.op === "implies") q.args.forEach(fromPred);
    else if (q.op === "all" || q.op === "any") {
      fromExpr(q.list);
      fromExpr(q.value);
    } else if (q.op === "sorted") fromExpr(q.list);
    else (q as { args: Expr[] }).args.forEach(fromExpr);
  };
  if (p.pre) fromPred(p.pre);
  fromPred(p.post);
  return [...names];
}

function triggerMatches(trigger: string, actionLabel: string): boolean {
  const t = trigger.trim();
  if (t.length > 2 && t.startsWith("/") && t.lastIndexOf("/") > 0) {
    const re = safeRegex(t.slice(1, t.lastIndexOf("/")));
    // Accept a pattern written for the control's name alone (/^switch$/) as well.
    const bare = actionLabel.replace(/^(click|fill|select|press|follow)\s+/i, "").replace(/["“”]/g, "").trim();
    return re ? re.test(actionLabel) || re.test(bare) : false;
  }
  const norm = (s: string) => s.replace(/^(click|fill|select|press)\s+/i, "").replace(/["“”]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
  return norm(t) === norm(actionLabel) || norm(actionLabel).startsWith(norm(t));
}

export interface CheckInput {
  /** Snapshot after the step, parsed (or raw text) */
  after: AriaNode | string;
  /** Snapshot before the step, for contracts */
  before?: AriaNode | string;
  /** Normalized path of the state after the step (invariants) or before it (contracts) */
  path: string;
  /** The recorded action label of the step (contracts) */
  actionLabel?: string;
  /** Visible text of the container of the acted-on control, captured before the action */
  target?: string;
}

export interface CheckResult extends Evaluation {
  /** False when the property does not apply here (other screen, other action, pre not met) */
  applies: boolean;
}

const tree = (t: AriaNode | string | undefined): AriaNode | undefined =>
  t === undefined ? undefined : typeof t === "string" ? parseAriaSnapshot(t) : t;

/**
 * Check a property at one step. Invariants are checked on the state after the step;
 * contracts, eventually- and persists-properties compare the state before the triggering
 * action with a later state (the caller decides which later state).
 */
export function checkProperty(property: CheckableProperty, input: CheckInput): CheckResult {
  const probes = new Map(property.probes.map((p) => [p.name, p]));
  const after = tree(input.after)!;
  const before = tree(input.before);
  if (property.kind === "invariant") {
    if (!pathMatches(property.scopePath, input.path)) return { applies: false, result: "unknown", values: [] };
    if (!sameKindOfScreen(property, input.path, after)) return { applies: false, result: "unknown", values: [] };
    // "pre" on an invariant is its condition ("when the search box is empty"): checked in the
    // same state, and the claim does not apply where it is not met (decision, 19 Dec 2026).
    if (property.pre) {
      const pre = evaluatePred(property.pre, { probes, after });
      if (pre.result !== true) return { applies: false, result: "unknown", values: pre.values };
    }
    // A claim about what a list shows, written without the search box in mind, is not judged
    // while something is typed in a search or filter: the list is meant to shrink then (seen on
    // Voice-router: "the sidebar lists the current page", false after typing in its filter).
    if (readsList(property) && !readsSearch(property) && activeSearch(after)) return { applies: false, result: "unknown", values: [] };
    return { applies: true, ...evaluatePred(property.post, { probes, after }) };
  }
  if (!pathMatches(property.scopePath, input.path)) return { applies: false, result: "unknown", values: [] };
  if (!sameKindOfScreen(property, input.path, before ?? after)) return { applies: false, result: "unknown", values: [] };
  if (!property.trigger || !input.actionLabel || !triggerMatches(property.trigger.actionLabel, input.actionLabel)) {
    return { applies: false, result: "unknown", values: [] };
  }
  if (property.pre) {
    const pre = evaluatePred(property.pre, { probes, after: before ?? after, target: input.target });
    if (pre.result !== true) return { applies: false, result: "unknown", values: pre.values };
  }
  return { applies: true, ...evaluatePred(property.post, { probes, after, before, target: input.target }) };
}

const SEARCHY = /search|filter|find/i;

/** A text search or filter on the screen with something typed in it, if there is one. */
export function activeSearch(root: AriaNode): AriaNode | null {
  for (const n of descendants(root)) {
    const searchy = n.role === "searchbox" || ((n.role === "textbox" || n.role === "combobox") && SEARCHY.test(n.name));
    if (searchy && fieldValue(n)) return n;
  }
  return null;
}

/** Whether any probe the property reads selects a search or filter field. */
function readsSearch(property: CheckableProperty): boolean {
  return property.probes.some((p) => p.select.some((s) => s.role === "searchbox" || SEARCHY.test(s.name ?? "") || SEARCHY.test(s.nameMatches ?? "")));
}

/** Whether the property reads a list (a probe with many matches). */
function readsList(property: CheckableProperty): boolean {
  return property.probes.some((p) => p.many);
}

/**
 * On the page a property was written on it always applies. On another page of the same
 * scope (a sibling under a learned template) it applies only when every probe it reads
 * finds something there: product pages share a layout and pass; a docs page without the
 * table a claim is about does not, so the claim is not tested where it was never meant.
 */
function sameKindOfScreen(property: CheckableProperty, path: string, root: AriaNode): boolean {
  if (!property.originPath || property.originPath === path) return true;
  return property.probes.every((p) => {
    const v = resolveProbe(root, p);
    if (v === UNKNOWN) return false;
    return !Array.isArray(v) || v.length > 0;
  });
}

/**
 * Does a concrete path belong to a scope? Segments starting with ":" (":id", ":slug")
 * match any one segment, so a property written on one product page holds for all of them.
 */
export function pathMatches(pattern: string, path: string): boolean {
  if (pattern === path) return true;
  const a = pattern.split("/").filter(Boolean);
  const b = path.split("/").filter(Boolean);
  return a.length === b.length && a.every((seg, i) => seg.startsWith(":") || seg === b[i]);
}

/** URL path with ids and query removed, so one property covers every instance of a screen. */
export function scopePathOf(url: string): string {
  try {
    const u = new URL(url);
    return routePathname(u).replace(/\/\d+(?=\/|$)/g, "/:id").replace(/\/[0-9a-f]{8,}(?=\/|$)/gi, "/:id").replace(/\/+$/, "") || "/";
  } catch {
    return url;
  }
}

/** Which of a set of probes do not resolve on a snapshot (grounding, PRD v2 §10A.2). */
export function unresolvedProbes(probes: Probe[], snapshot: AriaNode | string): string[] {
  const root = tree(snapshot)!;
  return probes
    .filter((p) => {
      const v = resolveProbe(root, p);
      const empty = (x: Value): boolean =>
        x === UNKNOWN || (typeof x === "object" && !Array.isArray(x) && Object.values(x).every((c) => c === UNKNOWN));
      if (v === UNKNOWN) return true;
      if (Array.isArray(v)) {
        // A list may be empty on this screen, but then its container must exist.
        if (!v.length) return p.select.length < 2 || !select([root], p.select.slice(0, -1)).length;
        return v.every(empty);
      }
      return empty(v);
    })
    .map((p) => p.name);
}
