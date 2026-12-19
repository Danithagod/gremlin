/**
 * Design review of one screen (decisions, 17 Dec 2026):
 *  1. Measure: the target reads computed styles and layout twice and keeps the facts seen both
 *     times (fonts actually drawn, type scale, spacing grid, colours, radii, alignment,
 *     clipping, contrast, stretched images, control heights).
 *  2. Review: the model sees the screenshot, the facts and the project's design reference. It
 *     can only raise an issue by citing fact ids; what it sees with no fact behind it is an
 *     opinion, kept apart. Ids it invents are dropped, and an issue left with none is dropped.
 *  3. Viewports: reviewed at the current size and, when asked, at a phone size too. An issue
 *     seen at both is merged into one, listing both viewports.
 *  4. Evidence: an outlined crop of the cited elements, and the screenshot the model saw.
 *
 * Steadier across pages and runs (decision, 19 Dec 2026): a measurement already raised on one
 * page joins that issue when it is measured again elsewhere (the shared header's faint label is
 * one issue on every page, not one per page), and only new measurements are put to the model.
 * Severity comes from the numbers, not the model. A screen with nothing rendered is not reviewed.
 */

import fs from "node:fs";
import path from "node:path";
import type { DesignFact, DesignFacts, DesignIssue, DesignReference, Target } from "@gremlin/core";
import { designReviewTask, type Brain } from "@gremlin/brain";
import { featureMatches, type PlanFeature } from "./plan.js";
import { nameFacts } from "./tokens.js";

export const PHONE = { width: 390, height: 844 };

type Severity = DesignIssue["severity"];
const RANK: Record<Severity, number> = { low: 0, medium: 1, high: 2 };

/**
 * A measurement's identity across pages and sizes: the same element, measured the same way.
 * Contrast that fails on one token pair is one problem wherever it shows (fix the token once).
 */
export function factKey(f: Pick<DesignFact, "kind" | "selector" | "value" | "token">): string {
  if (f.kind === "contrast" && f.token) return `contrast|${f.token}`;
  return `${f.kind}|${f.selector}|${f.value}`;
}

function firstNumber(s: string): number {
  const m = /-?\d+(?:\.\d+)?/.exec(s);
  return m ? Math.abs(Number(m[0])) : Number.NaN;
}

/**
 * How serious one measurement is, from its numbers alone, so the same facts rank the same in
 * every run: the model words an issue, code ranks it.
 */
export function factSeverity(f: DesignFact, autoTokens = false): Severity {
  switch (f.kind) {
    case "contrast": {
      // Under two thirds of what WCAG asks (under 3:1 for body text) is unreadable to many people.
      const ratio = firstNumber(f.value);
      const need = firstNumber(f.expected);
      return Number.isFinite(ratio) && Number.isFinite(need) && ratio < (need * 2) / 3 ? "high" : "medium";
    }
    case "offscreen":
    case "image-broken":
      return "high";
    case "clipped-text":
    case "text-spill":
    case "image-distorted":
    case "font-fallback":
      return "medium";
    case "height-mismatch":
      return Math.abs(firstNumber(f.expected) - firstNumber(f.value)) >= 6 ? "medium" : "low";
    case "font-outlier":
    case "color-outlier":
    case "radius-outlier":
      // Against tokens the project chose it is a departure from the declared system; against
      // token files Gremlin found by itself, the file may not be the whole system.
      return f.basis === "tokens" && !autoTokens ? "medium" : "low";
    default:
      return "low";
  }
}

/** An issue is as serious as its most serious measurement. */
export function severityOf(facts: DesignFact[], autoTokens = false): Severity {
  let best: Severity = "low";
  for (const f of facts) if (RANK[factSeverity(f, autoTokens)] > RANK[best]) best = factSeverity(f, autoTokens);
  return best;
}

/** Pages where a measured issue showed this text token on this surface token. */
export function pagesOfTokenPair(issues: DesignIssue[], text: string, surface: string): string[] {
  const pages = new Set<string>();
  for (const i of issues) {
    const m = /^(.+) on (.+)$/.exec(i.token ?? "");
    if (!m || !m[1]!.split(" / ").includes(text) || !m[2]!.split(" / ").includes(surface)) continue;
    for (const p of i.pages ?? [pathOf(i.url)]) pages.add(p);
  }
  return [...pages];
}

/** The token every measurement in an issue shares, if they share one. */
function sharedToken(facts: DesignFact[]): string | undefined {
  const t = facts[0]?.token;
  return t && facts.every((f) => f.token === t) ? t : undefined;
}

export class DesignLog {
  readonly issues: DesignIssue[] = [];
  private seq = 0;
  /** Measurements the model judged intentional, by factKey, so they are not asked about again */
  private intended = new Map<string, string>();

  constructor(private storeRoot: string) {}

  /**
   * Merge an issue into the log. Measured issues with the same measurements are one issue on
   * every page and at every size; opinions are kept per page.
   */
  add(issue: Omit<DesignIssue, "id">): DesignIssue {
    const key = (i: Pick<DesignIssue, "url" | "facts" | "basis" | "title">) =>
      i.basis === "opinion" ? `${pathOf(i.url)}|op|${i.title.toLowerCase()}` : i.facts.map(factKey).sort().join(",");
    const k = key(issue);
    const same = this.issues.find((i) => key(i) === k);
    if (same) {
      for (const p of issue.pages ?? [pathOf(issue.url)]) this.seenAgain(same, p, "");
      for (const v of issue.viewports) this.seenAgain(same, same.url, v);
      return same;
    }
    const full: DesignIssue = { ...issue, pages: issue.pages ?? [pathOf(issue.url)], id: `DS-${String(++this.seq).padStart(3, "0")}` };
    this.issues.push(full);
    return full;
  }

  /** The measured issue that already holds this measurement, raised on any page or size. */
  holding(fact: DesignFact): DesignIssue | undefined {
    const k = factKey(fact);
    return this.issues.find((i) => i.basis === "measured" && i.facts.some((f) => factKey(f) === k));
  }

  /**
   * Keep another element of the same problem as evidence (a second label in the failing token
   * pair, on this page or another): up to six, each listed once.
   */
  attach(issue: DesignIssue, fact: DesignFact): void {
    if (issue.facts.length >= 6 || issue.facts.some((f) => f.selector === fact.selector)) return;
    const ids = new Set(issue.facts.map((f) => f.id));
    let id = fact.id;
    for (let n = 2; ids.has(id); n++) id = `${fact.id}.${n}`;
    issue.facts.push({ ...fact, id });
  }

  /** Note that an issue's measurement was taken again on another page (a URL or a path) or at another size. */
  seenAgain(issue: DesignIssue, urlOrPath: string, viewport: string): void {
    const p = urlOrPath.startsWith("/") ? urlOrPath : pathOf(urlOrPath);
    issue.pages ??= [pathOf(issue.url)];
    if (p && !issue.pages.includes(p)) issue.pages.push(p);
    if (viewport && !issue.viewports.includes(viewport)) issue.viewports.push(viewport);
  }

  markIntended(fact: DesignFact, reason: string): void {
    this.intended.set(factKey(fact), reason);
  }

  isIntended(fact: DesignFact): boolean {
    return this.intended.has(factKey(fact));
  }

  find(id: string): DesignIssue | undefined {
    return this.issues.find((i) => i.id === id);
  }

  write(): void {
    const file = path.join(this.storeRoot, "design.json");
    fs.writeFileSync(file, JSON.stringify({ issues: this.issues }, null, 2));
  }
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname + new URL(url).hash;
  } catch {
    return url;
  }
}

export interface ReviewOptions {
  target: Target;
  brain: Brain;
  log: DesignLog;
  storeRoot: string;
  reference: DesignReference | null;
  /** Also review at a phone size (then the viewport is put back) */
  phone?: boolean;
  emit: (event: Record<string, unknown> & { type: string }) => void;
}

export interface ReviewResult {
  url: string;
  issues: DesignIssue[];
  opinions: DesignIssue[];
  /** Facts the model judged intentional, with its reason */
  intentional: { fact: DesignFact; reason: string }[];
  factsMeasured: number;
  /** Measurements not raised or settled before (only these were put to the model) */
  newFacts: number;
  usedModel: boolean;
  /** Nothing was drawn (no text, no measurements): the screen was not reviewed */
  nothingRendered?: boolean;
}

/**
 * The pages a run reviews for design, in an order that does not depend on how often the run
 * happened to visit each one (it did, 18 Dec: two runs of one app reviewed different pages):
 * the start page, then the first page of each planned feature, then the rest by depth and path.
 * Pages that differ only in an id are one page.
 */
export function pickReviewPages(nodes: { url: string; depth: number }[], plan: { features: PlanFeature[] } | null, max: number): string[] {
  const keyOf = (url: string): string | null => {
    try {
      const u = new URL(url);
      if (!/^https?:$/.test(u.protocol)) return null;
      return u.pathname.replace(/\/\d+(?=\/|$)/g, "/:n") + u.hash.replace(/\d+/g, "n");
    } catch {
      return null;
    }
  };
  const keyed = nodes.flatMap((n) => {
    const key = keyOf(n.url);
    return key === null ? [] : [{ url: n.url, depth: n.depth, key }];
  });
  keyed.sort((a, b) => a.depth - b.depth || a.key.localeCompare(b.key) || a.url.localeCompare(b.url));
  const out: string[] = [];
  const seen = new Set<string>();
  const take = (n: { url: string; key: string } | undefined) => {
    if (!n || seen.has(n.key) || out.length >= max) return;
    seen.add(n.key);
    out.push(n.url);
  };
  take(keyed[0]);
  for (const f of plan?.features ?? []) {
    if (f.pages.length) take(keyed.find((n) => !seen.has(n.key) && featureMatches(f, n.url)));
  }
  for (const n of keyed) take(n);
  return out;
}

export function canReviewDesign(target: Target): boolean {
  return Boolean(target.designFacts && target.designShot);
}

export async function reviewDesign(opts: ReviewOptions): Promise<ReviewResult> {
  const { target } = opts;
  if (!canReviewDesign(target)) throw new Error("This target cannot measure design.");
  const sizes: ({ width: number; height: number } | null)[] = [null];
  if (opts.phone && target.setViewport) sizes.push(PHONE);
  const touched = new Map<string, DesignIssue>();
  const result: ReviewResult = { url: "", issues: [], opinions: [], intentional: [], factsMeasured: 0, newFacts: 0, usedModel: false };
  let restore: { width: number; height: number } | null = null;

  try {
    for (const size of sizes) {
      if (size) await target.setViewport!(size.width, size.height);
      const one = await reviewAtCurrentSize(opts);
      restore ??= one.viewport;
      result.url ||= one.url;
      if (one.nothingRendered) {
        // A blank screen at one size is blank at the other: there is nothing to look at.
        result.nothingRendered = true;
        break;
      }
      result.factsMeasured += one.factsMeasured;
      result.newFacts += one.newFacts;
      result.usedModel ||= one.usedModel;
      result.intentional.push(...one.intentional);
      for (const i of one.issues) touched.set(i.id, i);
    }
  } finally {
    if (restore && target.setViewport) await target.setViewport(restore.width, restore.height).catch(() => undefined);
  }
  for (const issue of touched.values()) (issue.basis === "opinion" ? result.opinions : result.issues).push(issue);
  opts.log.write();
  return result;
}

async function reviewAtCurrentSize(opts: ReviewOptions): Promise<{ url: string; factsMeasured: number; newFacts: number; usedModel: boolean; intentional: { fact: DesignFact; reason: string }[]; issues: DesignIssue[]; viewport: { width: number; height: number }; nothingRendered?: boolean }> {
  const { target, brain, log, storeRoot, reference } = opts;
  const tokens = reference && (reference.fonts.length || reference.colors.length || reference.spacing.length || reference.radii.length)
    ? { fonts: reference.fonts, colors: reference.colors, spacing: reference.spacing, radii: reference.radii }
    : null;
  const facts: DesignFacts = await target.designFacts!(tokens);
  const vp = `${facts.viewport.width}x${facts.viewport.height}`;
  const autoTokens = Boolean(reference?.auto);
  nameFacts(facts.facts, reference?.named);
  if (!facts.facts.length && !facts.system.fonts.length) {
    // No text was drawn and nothing measured: a crash, a blank route, a page still loading.
    // The model would only describe an empty field (seen on Voice-router, 18 Dec).
    opts.emit({ type: "log", level: "warn", message: `Design: nothing rendered on ${pathOf(facts.url)} at ${vp} (no text, no measurements), so it was not reviewed` });
    return { url: facts.url, factsMeasured: 0, newFacts: 0, usedModel: false, intentional: [], issues: [], viewport: facts.viewport, nothingRendered: true };
  }
  // A measurement already raised (on another page, or at another size) joins its issue; one the
  // model called intentional stays so. Only the rest are new questions for the model.
  const touched: DesignIssue[] = [];
  const fresh: DesignFact[] = [];
  for (const f of facts.facts) {
    const held = log.holding(f);
    if (held) {
      log.seenAgain(held, facts.url, vp);
      log.attach(held, f);
      if (!touched.includes(held)) touched.push(held);
    } else if (!log.isIntended(f)) {
      fresh.push(f);
    }
  }
  // Watchers (Studio) learn the new page or size of an issue raised earlier.
  for (const issue of touched) opts.emit({ type: "design.issue", issue });
  if (!fresh.length && log.issues.length) {
    opts.emit({ type: "log", level: "info", message: `Design: the ${facts.facts.length} measurement(s) on ${pathOf(facts.url)} at ${vp} were all raised or settled already, so nothing new to ask` });
    return { url: facts.url, factsMeasured: facts.facts.length, newFacts: 0, usedModel: false, intentional: [], issues: touched, viewport: facts.viewport };
  }
  const stamp = `${Date.now().toString(36)}`;
  const shotRel = path.join("design", `${stamp}-${vp}.png`).replace(/\\/g, "/");
  const SHOT_MAX = 2400;
  const haveShot = await target.designShot!(path.join(storeRoot, shotRel), SHOT_MAX);
  if (haveShot) facts.shotHeight = Math.min(facts.pageHeight, SHOT_MAX);
  const shot = haveShot ? { mime: "image/png" as const, base64: fs.readFileSync(path.join(storeRoot, shotRel)).toString("base64") } : null;
  const referenceImages = (reference?.images ?? []).slice(0, 2).flatMap((file) => {
    try {
      return [{ mime: /\.png$/i.test(file) ? ("image/png" as const) : ("image/jpeg" as const), base64: fs.readFileSync(file).toString("base64") }];
    } catch {
      return [];
    }
  });

  const known = facts.facts.length - fresh.length;
  opts.emit({ type: "log", level: "info", message: `Design: measured ${facts.facts.length} fact(s) on ${pathOf(facts.url)} at ${vp}${known ? `, ${known} already raised or settled` : ""}` });
  const out = await brain.run(designReviewTask({ facts: { ...facts, facts: fresh }, reference, shot, referenceImages }));
  const review = out.value;
  const byId = new Map(fresh.map((f) => [f.id, f]));
  const intentional = review.intentional.flatMap((i) => (byId.has(i.factId) ? [{ fact: byId.get(i.factId)!, reason: i.reason }] : []));
  for (const i of intentional) log.markIntended(i.fact, i.reason);

  // The model may group and word issues, but it may not drop a serious measurement by leaving
  // it out: one it neither cites nor calls intentional stands as its own issue.
  const cites = new Set(review.issues.flatMap((r) => r.factIds));
  const settled = new Set(intentional.map((i) => i.fact.id));
  const raws = [
    ...review.issues,
    ...fresh
      .filter((f) => !cites.has(f.id) && !settled.has(f.id) && factSeverity(f, autoTokens) === "high")
      .map((f) => ({ title: f.message.slice(0, 150), factIds: [f.id], why: `Measured: ${f.value}; it needs ${f.expected}.`, fix: `Use ${f.expected}.` })),
  ];

  for (const raw of raws) {
    // Each measurement belongs to one issue: one the model cites twice stays with the first,
    // and another element of a problem already raised (the same failing token pair) joins it.
    const all = [...new Set(raw.factIds)].map((id) => byId.get(id)).filter((f): f is DesignFact => Boolean(f));
    const cited: DesignFact[] = [];
    for (const f of all) {
      const held = log.holding(f);
      if (!held) cited.push(f);
      else if (!touched.includes(held) || held.facts.every((x) => x.selector !== f.selector)) {
        log.attach(held, f);
        if (!touched.includes(held)) touched.push(held);
      }
    }
    if (!cited.length) continue; // An issue with no real measurement behind it is not an issue.
    const boxes = cited.flatMap((f) => f.boxes).slice(0, 6);
    const issue = log.add({
      title: raw.title,
      severity: severityOf(cited, autoTokens),
      basis: "measured",
      why: raw.why,
      fix: raw.fix,
      url: facts.url,
      viewports: [vp],
      facts: cited,
      ...(sharedToken(cited) ? { token: sharedToken(cited) } : {}),
      crop: null,
      shot: haveShot ? shotRel : null,
    });
    if (!issue.crop && target.designCrop) {
      const cropRel = path.join("design", `${issue.id}.png`).replace(/\\/g, "/");
      if (await target.designCrop(boxes, `${issue.id} · ${raw.title}`.slice(0, 90), path.join(storeRoot, cropRel))) issue.crop = cropRel;
    }
    if (!touched.includes(issue)) touched.push(issue);
    opts.emit({ type: "design.issue", issue });
  }
  for (const op of review.opinions) {
    const issue = log.add({ title: op.title, severity: "low", basis: "opinion", why: op.why, fix: "", url: facts.url, viewports: [vp], facts: [], crop: null, shot: haveShot ? shotRel : null });
    if (!touched.includes(issue)) touched.push(issue);
    opts.emit({ type: "design.issue", issue });
  }
  return { url: facts.url, factsMeasured: facts.facts.length, newFacts: fresh.length, usedModel: out.ok, intentional, issues: touched, viewport: facts.viewport };
}
