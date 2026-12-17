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
 */

import fs from "node:fs";
import path from "node:path";
import type { DesignFact, DesignFacts, DesignIssue, DesignReference, Target } from "@gremlin/core";
import { designReviewTask, type Brain } from "@gremlin/brain";

export const PHONE = { width: 390, height: 844 };

export class DesignLog {
  readonly issues: DesignIssue[] = [];
  private seq = 0;

  constructor(private storeRoot: string) {}

  /** Merge an issue into the log: the same facts on the same page at another viewport are one issue. */
  add(issue: Omit<DesignIssue, "id">): DesignIssue {
    const key = (i: Pick<DesignIssue, "url" | "facts" | "basis" | "title">) =>
      i.basis === "opinion" ? `${pathOf(i.url)}|op|${i.title.toLowerCase()}` : `${pathOf(i.url)}|${i.facts.map((f) => `${f.kind}:${f.selector}`).sort().join(",")}`;
    const k = key(issue);
    const same = this.issues.find((i) => key(i) === k);
    if (same) {
      for (const v of issue.viewports) if (!same.viewports.includes(v)) same.viewports.push(v);
      return same;
    }
    const full: DesignIssue = { ...issue, id: `DS-${String(++this.seq).padStart(3, "0")}` };
    this.issues.push(full);
    return full;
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
  usedModel: boolean;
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
  const result: ReviewResult = { url: "", issues: [], opinions: [], intentional: [], factsMeasured: 0, usedModel: false };
  let restore: { width: number; height: number } | null = null;

  try {
    for (const size of sizes) {
      if (size) await target.setViewport!(size.width, size.height);
      const one = await reviewAtCurrentSize(opts);
      restore ??= one.viewport;
      result.url ||= one.url;
      result.factsMeasured += one.factsMeasured;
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

async function reviewAtCurrentSize(opts: ReviewOptions): Promise<{ url: string; factsMeasured: number; usedModel: boolean; intentional: { fact: DesignFact; reason: string }[]; issues: DesignIssue[]; viewport: { width: number; height: number } }> {
  const { target, brain, log, storeRoot, reference } = opts;
  const tokens = reference && (reference.fonts.length || reference.colors.length || reference.spacing.length || reference.radii.length)
    ? { fonts: reference.fonts, colors: reference.colors, spacing: reference.spacing, radii: reference.radii }
    : null;
  const facts: DesignFacts = await target.designFacts!(tokens);
  const vp = `${facts.viewport.width}x${facts.viewport.height}`;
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

  opts.emit({ type: "log", level: "info", message: `Design: measured ${facts.facts.length} fact(s) on ${pathOf(facts.url)} at ${vp}` });
  const out = await brain.run(designReviewTask({ facts, reference, shot, referenceImages }));
  const review = out.value;
  const byId = new Map(facts.facts.map((f) => [f.id, f]));
  const touched: DesignIssue[] = [];
  const intentional = review.intentional.flatMap((i) => (byId.has(i.factId) ? [{ fact: byId.get(i.factId)!, reason: i.reason }] : []));

  for (const raw of review.issues) {
    const cited = [...new Set(raw.factIds)].map((id) => byId.get(id)).filter((f): f is DesignFact => Boolean(f));
    if (!cited.length) continue; // An issue with no real measurement behind it is not an issue.
    const boxes = cited.flatMap((f) => f.boxes).slice(0, 6);
    const issue = log.add({
      title: raw.title,
      severity: raw.severity,
      basis: "measured",
      why: raw.why,
      fix: raw.fix,
      url: facts.url,
      viewports: [vp],
      facts: cited,
      crop: null,
      shot: haveShot ? shotRel : null,
    });
    if (!issue.crop && target.designCrop) {
      const cropRel = path.join("design", `${issue.id}.png`).replace(/\\/g, "/");
      if (await target.designCrop(boxes, `${issue.id} · ${raw.title}`.slice(0, 90), path.join(storeRoot, cropRel))) issue.crop = cropRel;
    }
    touched.push(issue);
    opts.emit({ type: "design.issue", issue });
  }
  for (const op of review.opinions) {
    const issue = log.add({ title: op.title, severity: "low", basis: "opinion", why: op.why, fix: "", url: facts.url, viewports: [vp], facts: [], crop: null, shot: haveShot ? shotRel : null });
    touched.push(issue);
    opts.emit({ type: "design.issue", issue });
  }
  return { url: facts.url, factsMeasured: facts.facts.length, usedModel: out.ok, intentional, issues: touched, viewport: facts.viewport };
}
