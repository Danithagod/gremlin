/**
 * Understand, ask, plan (PRD §9.11, decisions 18 Dec 2026).
 *
 * After explore has mapped the app, one model call writes what the app is for, its feature
 * sets (pages, dependencies, the scenarios most likely to break) and the questions the screens
 * cannot answer. The plan lives in the project as gremlin.plan.json, so every later run follows
 * the same plan; the coding agent answers the questions through gremlin_plan. Features are then
 * tested in dependency order: a coverage pass tries every control on the feature's screens that
 * nothing has tried yet, and the scenarios run through the mission loop.
 */

import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pathMatches, routePathname, scopePathOf, type Action, type Finding, type Observation, type Signal, type Target } from "@gremlin/core";
import { planAppTask, type Brain } from "@gremlin/brain";
import type { StateGraph, SurfaceNode } from "./graph.js";
import type { StepLog } from "./steps.js";
import { declareClaim, loadDeclared, scopeOfPage } from "./declared.js";
import { recordAction } from "./record-action.js";
import type { MissionEnd } from "./mission.js";

export const PLAN_FILE = "gremlin.plan.json";

export interface PlanScenario {
  /** "<feature>/<n>" */
  id: string;
  title: string;
  goal: string;
  success: string;
  kind: "happy" | "edge" | "hostile";
  risk: "high" | "medium" | "low";
}

export interface PlanFeature {
  id: string;
  name: string;
  purpose: string;
  /** Path patterns, "*" for one segment */
  pages: string[];
  dependsOn: string[];
  scenarios: PlanScenario[];
}

export interface PlanQuestion {
  id: string;
  question: string;
  why: string;
  default: string;
  /** A checkable rule that holds when the answer is yes; added to gremlin.properties.json then */
  claim?: { page: string; claim: string };
  answer?: string;
  /** Declared claim id created from a yes answer */
  declaredId?: string;
}

export interface Plan {
  version: 1;
  app: string;
  /** The origin the plan was made for; a run against another origin does not follow it */
  origin?: string;
  features: PlanFeature[];
  questions: PlanQuestion[];
  createdAt: string;
  updatedAt: string;
}

const MAX_FEATURES = 8;
const MAX_SCENARIOS = 4;
const MAX_QUESTIONS = 5;

// ---------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------

export function loadPlan(projectRoot: string): { plan: Plan | null; errors: string[] } {
  const file = path.join(projectRoot, PLAN_FILE);
  if (!fs.existsSync(file)) return { plan: null, errors: [] };
  try {
    return { plan: normalisePlan(JSON.parse(fs.readFileSync(file, "utf8"))), errors: [] };
  } catch (err) {
    return { plan: null, errors: [`${PLAN_FILE} is not valid: ${err instanceof Error ? err.message : String(err)}`] };
  }
}

export function savePlan(projectRoot: string, plan: Plan): void {
  plan.updatedAt = new Date().toISOString();
  fs.writeFileSync(path.join(projectRoot, PLAN_FILE), JSON.stringify(plan, null, 2) + "\n");
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const slug = (v: unknown) => str(v, 60).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

/** Accept a hand-edited or model-written plan; drop what cannot be used, keep ids unique. */
export function normalisePlan(raw: unknown): Plan {
  if (!raw || typeof raw !== "object") throw new Error("expected an object with features and questions");
  const r = raw as Record<string, unknown>;
  const now = new Date().toISOString();
  const features: PlanFeature[] = [];
  const taken = new Set<string>();
  for (const f of Array.isArray(r.features) ? r.features : []) {
    if (!f || typeof f !== "object") continue;
    const o = f as Record<string, unknown>;
    let id = slug(o.id) || slug(o.name);
    if (!id) continue;
    while (taken.has(id)) id = `${id}-2`;
    taken.add(id);
    const pages = (Array.isArray(o.pages) ? o.pages : []).map((p) => normalisePage(str(p, 160))).filter(Boolean);
    const scenarios = (Array.isArray(o.scenarios) ? o.scenarios : []).flatMap((s, i): PlanScenario[] => {
      if (!s || typeof s !== "object") return [];
      const x = s as Record<string, unknown>;
      const goal = str(x.goal, 300);
      if (!goal) return [];
      const kind = ["happy", "edge", "hostile"].includes(String(x.kind)) ? (x.kind as PlanScenario["kind"]) : "happy";
      const risk = ["high", "medium", "low"].includes(String(x.risk)) ? (x.risk as PlanScenario["risk"]) : "medium";
      return [{ id: `${id}/${i + 1}`, title: str(x.title, 120) || goal.slice(0, 80), goal, success: str(x.success, 300) || goal, kind, risk }];
    }).slice(0, MAX_SCENARIOS);
    features.push({ id, name: str(o.name, 80) || id, purpose: str(o.purpose, 240), pages: [...new Set(pages)], dependsOn: [], scenarios });
    // dependsOn resolved below, once every id is known
    (features[features.length - 1] as PlanFeature & { rawDeps?: unknown }).rawDeps = o.dependsOn;
  }
  for (const f of features as (PlanFeature & { rawDeps?: unknown })[]) {
    f.dependsOn = [...new Set((Array.isArray(f.rawDeps) ? f.rawDeps : []).map(slug))].filter((d) => d !== f.id && taken.has(d));
    delete f.rawDeps;
  }
  const qTaken = new Set<string>();
  const questions: PlanQuestion[] = [];
  for (const q of Array.isArray(r.questions) ? r.questions : []) {
    if (!q || typeof q !== "object") continue;
    const o = q as Record<string, unknown>;
    const question = str(o.question, 240);
    if (!question) continue;
    let id = slug(o.id) || slug(question).slice(0, 30);
    while (qTaken.has(id)) id = `${id}-2`;
    qTaken.add(id);
    const c = o.claim as Record<string, unknown> | undefined;
    const claim = c && str(c.claim, 300) ? { page: normalisePage(str(c.page, 160)) || "/", claim: str(c.claim, 300) } : undefined;
    const answer = str(o.answer, 500) || undefined;
    questions.push({
      id, question, why: str(o.why, 240), default: str(o.default, 160) || "unknown",
      ...(claim ? { claim } : {}), ...(answer ? { answer } : {}),
      ...(typeof o.declaredId === "string" ? { declaredId: o.declaredId } : {}),
    });
  }
  const origin = str(r.origin, 200);
  return {
    version: 1,
    app: str(r.app, 400),
    ...(origin ? { origin } : {}),
    features: features.slice(0, MAX_FEATURES),
    questions: questions.slice(0, 12),
    createdAt: str(r.createdAt, 40) || now,
    updatedAt: str(r.updatedAt, 40) || now,
  };
}

/** "/products/:id", "products/*", "http://x/cart?a" → "/products/*", "/cart" */
function normalisePage(page: string): string {
  if (!page) return "";
  let p = page;
  try {
    if (/^https?:\/\//.test(p)) p = routePathname(new URL(p));
  } catch { /* keep */ }
  // A hash route written as a page ("/#/work/*") is that route.
  const hashRoute = /^(.*?)#!?(\/.*)$/.exec(p);
  if (hashRoute) p = hashRoute[1]!.replace(/\/+$/, "") + hashRoute[2]!;
  p = p.split(/[?#]/)[0]!.replace(/\/:[^/]+/g, "/*");
  if (!p.startsWith("/")) p = `/${p}`;
  return p.length > 1 ? p.replace(/\/+$/, "") : p;
}

/** A yes answer, in the words people use. */
export function isYes(answer: string): boolean {
  return /^\s*(y|yes|yep|yeah|true|correct|right|it should|should|must|always)\b/i.test(answer);
}

/**
 * Record answers. A yes to a question that carries a claim adds the claim to
 * gremlin.properties.json (declared, checked on every run); a later "no" removes nothing the
 * developer may have edited, it only stops adding.
 */
export function answerQuestions(projectRoot: string, answers: { id: string; answer: string }[]): {
  plan: Plan; declared: string[]; unknown: string[];
} {
  const { plan, errors } = loadPlan(projectRoot);
  if (!plan) throw new Error(errors[0] ?? `There is no ${PLAN_FILE} yet. Plan first (gremlin_plan with the app's URL).`);
  const declared: string[] = [];
  const unknown: string[] = [];
  for (const a of answers) {
    const q = plan.questions.find((x) => x.id === a.id);
    if (!q) {
      unknown.push(a.id);
      continue;
    }
    q.answer = a.answer.trim().slice(0, 500);
    if (q.claim && isYes(q.answer)) {
      const { claim } = declareClaim(projectRoot, { id: q.declaredId, page: q.claim.page, claim: q.claim.claim });
      q.declaredId = claim.id;
      declared.push(claim.id);
    }
  }
  savePlan(projectRoot, plan);
  return { plan, declared, unknown };
}

/** Plan again on the next run: the features go, the answered questions stay as context. */
export function replan(projectRoot: string): Plan | null {
  const { plan } = loadPlan(projectRoot);
  if (!plan) return null;
  plan.features = [];
  plan.questions = plan.questions.filter((q) => q.answer);
  savePlan(projectRoot, plan);
  return plan;
}

// ---------------------------------------------------------------------------
// Reading a plan
// ---------------------------------------------------------------------------

/** Features after the ones they depend on; a cycle is broken in file order. */
export function orderFeatures(features: PlanFeature[]): PlanFeature[] {
  const byId = new Map(features.map((f) => [f.id, f]));
  const out: PlanFeature[] = [];
  const state = new Map<string, "visiting" | "done">();
  const visit = (f: PlanFeature) => {
    if (state.get(f.id)) return; // done, or a cycle: break it here
    state.set(f.id, "visiting");
    for (const d of f.dependsOn) {
      const dep = byId.get(d);
      if (dep) visit(dep);
    }
    state.set(f.id, "done");
    out.push(f);
  };
  for (const f of features) visit(f);
  return out;
}

/**
 * The order scenarios run in, for a time budget that fits only a few (PRD §9.11 item 4): first
 * the riskiest main path, of the deepest feature on a tie, which walks the features it depends on and leaves the
 * state (a filled cart, a submitted form) that chaos and later scenarios build on; then the
 * edge and hostile scenarios, riskiest first, deeper features first on a tie; then the other
 * main paths.
 */
export function scenarioOrder(features: PlanFeature[]): PlanScenario[] {
  const byId = new Map(features.map((f) => [f.id, f]));
  const depthMemo = new Map<string, number>();
  const depth = (f: PlanFeature, seen = new Set<string>()): number => {
    if (depthMemo.has(f.id)) return depthMemo.get(f.id)!;
    if (seen.has(f.id)) return 0;
    seen.add(f.id);
    const d = 1 + Math.max(0, ...f.dependsOn.map((id) => byId.get(id)).filter((x): x is PlanFeature => Boolean(x)).map((x) => depth(x, seen)));
    depthMemo.set(f.id, d);
    return d;
  };
  const risk = { high: 0, medium: 1, low: 2 } as const;
  const all = orderFeatures(features).flatMap((f, order) => f.scenarios.map((s) => ({ s, depth: depth(f), order })));
  // Riskiest first, then deepest: a deep but trivial main path ("keep shopping from the
  // confirmation") must not take the place of placing the order (seen live, 18 Dec).
  const happy = all.filter((x) => x.s.kind === "happy").sort((a, b) => risk[a.s.risk] - risk[b.s.risk] || b.depth - a.depth || a.order - b.order);
  const first = happy.shift();
  const rest = all.filter((x) => x.s.kind !== "happy").sort((a, b) => risk[a.s.risk] - risk[b.s.risk] || b.depth - a.depth || a.order - b.order);
  return [...(first ? [first] : []), ...rest, ...happy].map((x) => x.s);
}

export function featureMatches(feature: PlanFeature, url: string): boolean {
  if (!feature.pages.length) return true; // the whole-app feature used without a plan
  const p = scopePathOf(url);
  return feature.pages.some((page) => pathMatches(scopeOfPage(page), p));
}

/** The first feature in plan order whose pages contain the URL. */
export function featureOf(plan: Pick<Plan, "features">, url: string): PlanFeature | undefined {
  return plan.features.find((f) => f.pages.length && featureMatches(f, url));
}

/** What the team said, for the scenarios: answers, or defaults marked as assumed. */
export function planContext(plan: Plan): string {
  return plan.questions
    .map((q) => `- ${q.question} ${q.answer ? `Answer: ${q.answer}` : `Assumed (no answer yet): ${q.default}`}`)
    .join("\n")
    .slice(0, 2000);
}

/** All transitive dependencies of a feature. */
function dependenciesOf(plan: Plan, id: string, seen = new Set<string>()): Set<string> {
  for (const d of plan.features.find((f) => f.id === id)?.dependsOn ?? []) {
    if (seen.has(d)) continue;
    seen.add(d);
    dependenciesOf(plan, d, seen);
  }
  return seen;
}

// ---------------------------------------------------------------------------
// Making a plan
// ---------------------------------------------------------------------------

/** The map the model plans from: one line per screen, and the path patterns seen. */
export function mapForPlan(graph: StateGraph): { map: string; paths: string[] } {
  const nodes = [...graph.nodesList()].sort((a, b) => a.depth - b.depth);
  const paths = [...new Set(nodes.map((n) => scopePathOf(n.url).replace(/\/:[^/]+/g, "/*")))].slice(0, 60);
  const lines = nodes.slice(0, 60).map((n) => {
    const edges = graph.edgesFrom(n.id).slice(0, 12).map((e) => `"${e.actionLabel}" -> ${e.to}`).join("; ");
    const controls = [...new Set(n.controls ?? [])].slice(0, 25).map((c) => `"${c}"`).join(", ");
    const text = n.summary.replace(/\s+/g, " ").slice(0, 140);
    return `${n.id} ${scopePathOf(n.url)} [${n.label ?? ""}] text: ${text} | controls: ${controls || "(none)"}${edges ? ` | seen: ${edges}` : ""}`;
  });
  return { map: lines.join("\n").slice(0, 16_000), paths };
}

export interface MakePlanOptions {
  projectRoot: string;
  brain: Brain;
  graph: StateGraph;
  /** Read and write gremlin.plan.json (off in the eval) */
  useFile: boolean;
  /** Plan again even when the file has features */
  replan?: boolean;
  /** The URL this run tests: a saved plan for another origin is not followed */
  url?: string;
  log(message: string, level?: "info" | "warn" | "error"): void;
}

/**
 * The plan for this run: the project's file when it has features, otherwise a new one from
 * the model (saved to the file, keeping earlier answers). Null when neither is possible.
 */
export async function makePlan(opts: MakePlanOptions): Promise<{ plan: Plan | null; reused: boolean }> {
  const existing = opts.useFile ? loadPlan(opts.projectRoot) : { plan: null, errors: [] };
  for (const e of existing.errors) opts.log(e, "warn");
  const origin = originOf(opts.url);
  // A folder can serve more than one app (a dashboard and its docs): another app's plan is
  // neither followed nor overwritten.
  const otherApp = Boolean(existing.plan?.origin && origin && existing.plan.origin !== origin);
  // A plan made when little of the app was reachable (a page that crashed on load) goes stale
  // once the app grows: when most screens seen now lie outside every planned feature, plan
  // again, keeping the team's answers.
  const stale = Boolean(existing.plan?.features.length && !otherApp && outgrown(existing.plan, opts.graph));
  if (existing.plan?.features.length && !opts.replan && !otherApp && !stale) {
    opts.log(`Plan: following ${PLAN_FILE} (${existing.plan.features.length} feature(s), ${existing.plan.questions.filter((q) => !q.answer).length} question(s) open)`);
    return { plan: existing.plan, reused: true };
  }
  if (otherApp) opts.log(`Plan: ${PLAN_FILE} is for ${existing.plan!.origin}, not ${origin}; planning this app without saving over it`);
  if (stale) opts.log(`Plan: most screens seen now are outside the features in ${PLAN_FILE}; planning again, keeping its answers`);
  const save = opts.useFile && !otherApp;
  const { map, paths } = mapForPlan(opts.graph);
  const declared = opts.useFile ? loadDeclared(opts.projectRoot).claims.map((c) => `${c.page}: ${c.claim}`) : [];
  const answered = otherApp ? [] : (existing.plan?.questions ?? []).filter((q) => q.answer);
  const res = await opts.brain.run(planAppTask({ map, paths, declared, answers: answered.map((q) => ({ question: q.question, answer: q.answer! })) }));
  if (!res.ok || !res.value.features.length) {
    opts.log(`Plan: no plan was written (${res.ok ? "the model named no features" : res.call.error ?? "model off or failed"}); coverage runs over the whole app`, "warn");
    return { plan: null, reused: false };
  }
  const plan = normalisePlan({ ...res.value, ...(origin ? { origin } : {}), createdAt: otherApp ? undefined : existing.plan?.createdAt });
  // Keep earlier answers (and the claims they created); new questions follow, up to the cap.
  const fresh = plan.questions.filter((q) => !answered.some((a) => a.id === q.id || a.question === q.question));
  plan.questions = [...answered, ...fresh].slice(0, answered.length + MAX_QUESTIONS);
  if (save) savePlan(opts.projectRoot, plan);
  opts.log(
    `Plan: ${plan.app ? `${plan.app} ` : ""}Features in order: ${orderFeatures(plan.features).map((f) => f.name).join(" → ")}. ` +
    `${plan.questions.filter((q) => !q.answer).length} question(s) for the team${opts.useFile ? ` in ${PLAN_FILE}` : ""}.`,
  );
  return { plan, reused: false };
}

function originOf(url: string | undefined): string {
  try {
    return url ? new URL(url).origin : "";
  } catch {
    return "";
  }
}

/** Most screens seen in this run (at least three) lie on pages no planned feature covers. */
export function outgrown(plan: Pick<Plan, "features">, graph: StateGraph): boolean {
  const urls = graph.nodesList().map((n) => n.url).filter((u): u is string => Boolean(u) && /^https?:/.test(u!));
  if (urls.length < 3) return false;
  const outside = urls.filter((u) => !plan.features.some((f) => f.pages.length && featureMatches(f, u))).length;
  return outside / urls.length > 0.5;
}

/** Used when there is no plan: the whole app as one feature, so coverage still runs. */
export const WHOLE_APP: PlanFeature = { id: "app", name: "The whole app", purpose: "", pages: [], dependsOn: [], scenarios: [] };

// ---------------------------------------------------------------------------
// Coverage: every control on a feature's screens is tried once
// ---------------------------------------------------------------------------

export interface CoverageOptions {
  target: Target;
  graph: StateGraph;
  feature: PlanFeature;
  allowDestructive: boolean;
  /** Controls tried per screen at most (a long list of products is sampled, not exhausted) */
  perScreen?: number;
  /** Only these screens (the ones scenarios reached), when set */
  onlyScreens?: Set<string>;
  /**
   * A recorded trail that reached the screen (actions from a reset), for screens whose state
   * neither their URL nor the shortest graph path rebuilds: a cart with an item in it.
   */
  recordedTrail?: (surfaceId: string) => { action: Action; from: string }[] | null;
  deadlineAt: number;
  shouldStop(): boolean;
  emit(event: Record<string, unknown> & { type: string }): void;
  log(message: string, level?: "info" | "warn" | "error"): void;
  beginTrail(): void;
  recordStep(obs: Observation, action: Action, surfaceId: string): void;
  /** Shared across features: node id → action ids tried by coverage */
  tried: Map<string, Set<string>>;
}

export interface CoverageResult {
  steps: number;
  signals: Signal[];
  /** Per screen: controls seen and tried (by any phase) */
  screens: { id: string; seen: number; tried: number }[];
}

const COVER_KINDS = new Set<Action["kind"]>(["click", "select", "navigate"]);

function triable(a: Action, allowDestructive: boolean): boolean {
  if (!COVER_KINDS.has(a.kind)) return false;
  if ((a.payload as { key?: string } | null)?.key === "goto") return false;
  if (/^reload the page$/i.test(a.label)) return false;
  return a.risk === "safe" || (allowDestructive && a.risk === "destructive");
}

export async function runCoverage(opts: CoverageOptions): Promise<CoverageResult> {
  const { target, graph, feature } = opts;
  const inTime = () => !opts.shouldStop() && Date.now() < opts.deadlineAt;
  const perScreen = opts.perScreen ?? 10;
  const signals: Signal[] = [];
  let steps = 0;
  const triedOn = (id: string) => {
    const set = opts.tried.get(id) ?? new Set<string>();
    opts.tried.set(id, set);
    for (const e of graph.edgesFrom(id)) set.add(e.actionId);
    return set;
  };

  // Screens with the most labels nothing has tried go first, then the shallower ones.
  // How often each label was tried anywhere: header links tried on every screen teach nothing new.
  // Labels that differ only by a number are one control ("Cart 0", "Cart 1").
  const triedCount = () => {
    const m = new Map<string, number>();
    for (const n of graph.nodesList()) for (const e of graph.edgesFrom(n.id)) m.set(labelKey(e.actionLabel), (m.get(labelKey(e.actionLabel)) ?? 0) + 1);
    return m;
  };
  // On how many screens a label appears: site chrome (header, footer) is on nearly all of
  // them, a page's own controls on a few. Seen live, 18 Dec: the window after the scenarios
  // went on the header's "Cart 1" and logo while the filled cart's "Apply coupon" waited.
  const ubiquity = () => {
    const m = new Map<string, number>();
    for (const n of graph.nodesList()) for (const c of new Set((n.controls ?? []).map(labelKey))) m.set(c, (m.get(c) ?? 0) + 1);
    return m;
  };
  const fresh = (n: SurfaceNode) => {
    const used = triedCount();
    return new Set((n.controls ?? []).map(labelKey).filter((c) => !used.has(c) && !/^reload the page$/i.test(c))).size;
  };
  const nodes = graph.nodesList()
    .filter((n) => featureMatches(feature, n.url) && (!opts.onlyScreens || opts.onlyScreens.has(n.id)) && (n.id === "s1" || graph.pathTo(n.id) || opts.recordedTrail?.(n.id)))
    .map((n) => ({ n, fresh: fresh(n) }))
    .sort((a, b) => b.fresh - a.fresh || a.n.depth - b.n.depth)
    .map((x) => x.n);

  // Screens whose URL alone does not rebuild them (a dialog, a filled form): replay instead.
  const urlFails = new Set<string>();
  const pathFails = new Set<string>();
  const goTo = async (node: SurfaceNode, from: string | null): Promise<boolean> => {
    // Opening the screen by its URL is one step where a replay is several, and it starts a
    // short trail, which replays more reliably for any finding made from here. Kept only
    // when the screen it opens has the same fingerprint.
    if (node.url && from && !urlFails.has(node.id)) {
      opts.beginTrail();
      const open: Action = { id: `cv-open-${node.id}`, kind: "navigate", label: `Open ${scopePathOf(node.url)}`, risk: "safe", payload: { key: "goto", url: node.url } };
      const obs = await recordAction(opts, open, from);
      opts.recordStep(obs, open, from);
      if (obs.after === node.id) return true;
      urlFails.add(node.id);
      if (!inTime()) return false;
    }
    const path = graph.pathTo(node.id);
    if (path && !pathFails.has(node.id)) {
      opts.beginTrail();
      await target.reset();
      for (const edge of path) {
        if (!edge.action || !inTime()) return false;
        const obs = await recordAction(opts, edge.action, edge.from);
        opts.recordStep(obs, edge.action, edge.from);
      }
      if ((await target.observe()).id === node.id) return true;
      pathFails.add(node.id);
    }
    // The shortest path skips the steps that built the screen's state (adding the item that
    // fills the cart): replay the trail that actually reached it.
    const trail = opts.recordedTrail?.(node.id);
    if (!trail?.length || !inTime()) return false;
    opts.beginTrail();
    await target.reset();
    for (const s of trail) {
      if (!inTime()) return false;
      const obs = await recordAction(opts, s.action, s.from);
      opts.recordStep(obs, s.action, s.from);
    }
    return (await target.observe()).id === node.id;
  };

  for (const node of nodes) {
    if (!inTime()) break;
    const tried = triedOn(node.id);
    let done = 0;
    let here: string | null = null; // the screen we are on, when known to be this node
    // Controls still to try, as last listed on this screen (null until listed): going back
    // to the screen is a replay, so it is only done when something is left.
    let left: number | null = null;
    while (done < perScreen && inTime() && left !== 0) {
      if (here !== node.id) {
        if (!(await goTo(node, here))) {
          opts.log(`Coverage: could not get back to ${node.id} (${scopePathOf(node.url)}); moving on`);
          break;
        }
        here = node.id;
      }
      const surface = await target.observe();
      // New labels before repeats: one more "View details" waits until every other control here was tried.
      const counts = triedCount();
      const spread = ubiquity();
      const candidates = (await target.actions(surface))
        .filter((a) => triable(a, opts.allowDestructive) && !tried.has(a.id))
        // Destructive controls (when allowed) last: "Remove" empties the cart that "Apply
        // coupon" needs, and coverage cannot always rebuild it (seen live, 18 Dec).
        .sort((a, b) =>
          Number(a.risk === "destructive") - Number(b.risk === "destructive") ||
          (counts.get(labelKey(a.label)) ?? 0) - (counts.get(labelKey(b.label)) ?? 0) ||
          (spread.get(labelKey(a.label)) ?? 0) - (spread.get(labelKey(b.label)) ?? 0));
      const next = candidates[0];
      if (!next) break;
      left = candidates.length - 1;
      tried.add(next.id);
      const stepId = `cv_${String(++steps).padStart(3, "0")}_${randomUUID().slice(0, 4)}`;
      const obs = await recordAction(opts, next, node.id, stepId);
      opts.recordStep(obs, next, node.id);
      done++;
      signals.push(...obs.signals);
      if (obs.signals.length) opts.log(`Coverage (${feature.name}): ${next.label} → ${obs.signals.map((s) => s.detector).join(", ")}`, "warn");
      const after = await target.observe();
      graph.addEdge({ from: node.id, actionId: next.id, actionLabel: next.label, to: obs.after, stepId, action: next });
      graph.addNode(after, node.depth + 1, (after.payload as { url?: string } | undefined)?.url ?? "");
      here = obs.after;
    }
  }
  return { steps, signals, screens: nodes.map((n) => screenCoverage(graph, n)) };
}

/** A label with its numbers taken out, so a counter in it ("Cart 0", "Cart 3") is one control. */
export function labelKey(label: string): string {
  return label.replace(/\d+/g, "#").trim();
}

/** Controls seen on a screen, and how many of them any phase tried (same labels count per distinct action). */
export function screenCoverage(graph: StateGraph, node: SurfaceNode): { id: string; seen: number; tried: number } {
  const controls = (node.controls ?? []).filter((c) => !/^reload the page$/i.test(c));
  const byLabel = new Map<string, Set<string>>();
  for (const e of graph.edgesFrom(node.id)) {
    const set = byLabel.get(e.actionLabel) ?? new Set<string>();
    set.add(e.actionId);
    byLabel.set(e.actionLabel, set);
  }
  const counts = new Map<string, number>();
  for (const c of controls) counts.set(c, (counts.get(c) ?? 0) + 1);
  let tried = 0;
  for (const [label, n] of counts) tried += Math.min(n, byLabel.get(label)?.size ?? 0);
  return { id: node.id, seen: controls.length, tried };
}

// ---------------------------------------------------------------------------
// Results per feature, and the dependency grouping of findings
// ---------------------------------------------------------------------------

export interface FeatureResult {
  id: string;
  name: string;
  status: "ok" | "broken" | "blocked" | "not-reached";
  coverage: { seen: number; tried: number; screens: number };
  scenarios: { id: string; title: string; kind: PlanScenario["kind"]; ended: MissionEnd | "not-run"; steps: number }[];
  findings: string[];
  /** Broken features this one depends on, when its own scenarios failed or it was not reached */
  blockedBy?: string[];
}

export interface PlanResult {
  app: string;
  planned: boolean;
  reused: boolean;
  features: FeatureResult[];
  /** Paths the run reached that no feature covers */
  unplanned: string[];
  questions: { id: string; question: string; answer?: string; default: string }[];
}

/**
 * Tag findings with their feature, mark broken and blocked features, and link findings in a
 * blocked feature to the upstream findings that likely cause them.
 */
export function resolvePlanResult(input: {
  plan: Plan | null;
  reused: boolean;
  graph: StateGraph;
  steps: StepLog;
  findings: Finding[];
  scenarios: Map<string, { ended: MissionEnd; steps: number }>;
}): PlanResult {
  const { graph, steps, findings } = input;
  const plan = input.plan ?? { version: 1 as const, app: "", features: [WHOLE_APP], questions: [], createdAt: "", updatedAt: "" };
  const urlOfStep = (id: string) => {
    const s = steps.get(id);
    return s ? graph.node(s.surfaceId)?.url ?? "" : "";
  };
  for (const f of findings) {
    const url = f.stepIds.map(urlOfStep).find(Boolean) ?? "";
    const feat = input.plan ? featureOf(plan, url) : WHOLE_APP;
    if (feat) f.feature = feat.id;
  }
  const results = new Map<string, FeatureResult>();
  for (const feat of plan.features) {
    const nodes = graph.nodesList().filter((n) => featureMatches(feat, n.url));
    const cov = nodes.map((n) => screenCoverage(graph, n));
    const scen = feat.scenarios.map((s) => {
      const r = input.scenarios.get(s.id);
      return { id: s.id, title: s.title, kind: s.kind, ended: r?.ended ?? ("not-run" as const), steps: r?.steps ?? 0 };
    });
    const mine = findings.filter((x) => x.feature === feat.id);
    results.set(feat.id, {
      id: feat.id,
      name: feat.name,
      status: !nodes.length ? "not-reached" : mine.some((x) => x.status === "confirmed") ? "broken" : "ok",
      coverage: { seen: cov.reduce((a, c) => a + c.seen, 0), tried: cov.reduce((a, c) => a + c.tried, 0), screens: nodes.length },
      scenarios: scen,
      findings: mine.map((x) => x.id),
    });
  }
  for (const feat of orderFeatures(plan.features)) {
    const r = results.get(feat.id)!;
    const brokenUp = [...dependenciesOf(plan, feat.id)].filter((d) => results.get(d)?.status === "broken");
    if (!brokenUp.length) continue;
    const failed = r.scenarios.some((s) => s.ended === "stuck" || s.ended === "step-cap");
    if (r.status === "not-reached" || failed || (r.status === "ok" && r.findings.length)) {
      r.blockedBy = brokenUp;
      if (r.status !== "broken") r.status = "blocked";
      const upstream = findings.filter((x) => x.feature && brokenUp.includes(x.feature) && x.status === "confirmed").map((x) => x.id);
      for (const x of findings) if (x.feature === feat.id && upstream.length) x.mayBeCausedBy = upstream;
    }
  }
  const unplanned = input.plan
    ? [...new Set(graph.nodesList().filter((n) => !featureOf(plan, n.url)).map((n) => scopePathOf(n.url)))]
    : [];
  return {
    app: plan.app,
    planned: Boolean(input.plan),
    reused: input.reused,
    features: plan.features.map((f) => results.get(f.id)!),
    unplanned,
    questions: plan.questions.map((q) => ({ id: q.id, question: q.question, default: q.default, ...(q.answer ? { answer: q.answer } : {}) })),
  };
}
