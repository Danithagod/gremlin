/**
 * The learned design system (PRD §15.6, decisions 18 Dec 2026).
 *
 * On every new screen any phase reaches, the target reports the style of each component
 * (buttons, inputs, selects, links in text, headings, badges). Code groups them across screens:
 * a style seen on two or more pages, or three or more times, is an established variant; a style
 * seen on one or two pages that differs from a more-used style of its kind in at most two small
 * ways is a drift candidate. The model answers one narrow question per candidate, looking at the
 * two crops side by side: drift, an intended variant, or unsure. The result is written as a
 * tokens-and-components file and a DESIGN.md the coding agent can build from; once accepted into
 * the project (gremlin.design.json), later runs report drift from it.
 */

import fs from "node:fs";
import path from "node:path";
import {
  scopePathOf,
  type ComponentKind, type ComponentSample, type ComponentStyle, type DesignFact, type DesignIssue, type Target,
} from "@gremlin/core";
import { componentDriftTask, type Brain } from "@gremlin/brain";
import type { DesignLog } from "./design-review.js";

export const DESIGN_SYSTEM_FILE = "gremlin.design.json";
export const DESIGN_MD = "DESIGN.md";

// ---------------------------------------------------------------------------
// Colour difference (CIEDE2000)
// ---------------------------------------------------------------------------

function hexToLab(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return null;
  const n = Number.parseInt(m[1]!, 16);
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const r = lin((n >> 16) & 255);
  const g = lin((n >> 8) & 255);
  const b = lin(n & 255);
  const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
  const y = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

/** CIEDE2000 colour difference between two #rrggbb colours (Infinity when either is not a colour). */
export function deltaE(a: string, b: string): number {
  if (a === b) return 0;
  const p = hexToLab(a);
  const q = hexToLab(b);
  if (!p || !q) return Infinity;
  const [L1, a1, b1] = p;
  const [L2, a2, b2] = q;
  const rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cm = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const h = (x: number, y: number) => {
    if (x === 0 && y === 0) return 0;
    const v = Math.atan2(y, x) / rad;
    return v >= 0 ? v : v + 360;
  };
  const h1p = h(a1p, b1);
  const h2p = h(a2p, b2);
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * rad);
  const Lm = (L1 + L2) / 2;
  const Cmp = (C1p + C2p) / 2;
  let hm = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) <= 180) hm = (h1p + h2p) / 2;
    else hm = h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
  }
  const T = 1 - 0.17 * Math.cos((hm - 30) * rad) + 0.24 * Math.cos(2 * hm * rad) + 0.32 * Math.cos((3 * hm + 6) * rad) - 0.2 * Math.cos((4 * hm - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hm - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cmp ** 7 / (Cmp ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lm - 50) ** 2) / Math.sqrt(20 + (Lm - 50) ** 2);
  const Sc = 1 + 0.045 * Cmp;
  const Sh = 1 + 0.015 * Cmp * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;
  return Math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh));
}

// ---------------------------------------------------------------------------
// Comparing two styles
// ---------------------------------------------------------------------------

export interface StyleDiff {
  prop: keyof ComponentStyle;
  value: string;
  expected: string;
  /** Small enough to be a near-miss of the same component */
  small: boolean;
  text: string;
}

const SAME_COLOUR = 1;
const NEAR_COLOUR = 10;
const PX_TOLERANCE = { size: { same: 0.5, near: 2 }, radius: { same: 0.5, near: 4 }, height: { same: 2, near: 6 }, padX: { same: 1, near: 4 } } as const;

function colourDiff(prop: keyof ComponentStyle, a: string, b: string): StyleDiff | null {
  if (a === b) return null;
  const d = deltaE(a, b);
  if (d < SAME_COLOUR) return null;
  return { prop, value: a, expected: b, small: d < NEAR_COLOUR, text: `${prop === "bg" ? "background" : prop === "fg" ? "text colour" : prop} ${a} where the established style uses ${b}${Number.isFinite(d) ? ` (ΔE ${d.toFixed(1)})` : ""}` };
}

/** How `a` differs from `b`, property by property (equal properties are left out). */
export function styleDiffs(a: ComponentStyle, b: ComponentStyle): StyleDiff[] {
  const out: StyleDiff[] = [];
  const push = (d: StyleDiff | null) => d && out.push(d);
  push(colourDiff("bg", a.bg, b.bg));
  push(colourDiff("fg", a.fg, b.fg));
  if (a.border !== b.border) {
    const pa = /^(\d+)px (#[0-9a-f]{6})$/i.exec(a.border);
    const pb = /^(\d+)px (#[0-9a-f]{6})$/i.exec(b.border);
    const sameWidth = pa && pb && pa[1] === pb[1];
    const d = pa && pb ? deltaE(pa[2]!, pb[2]!) : Infinity;
    if (!(sameWidth && d < SAME_COLOUR)) {
      const small = Boolean(pa && pb && Math.abs(Number(pa[1]) - Number(pb[1])) <= 1 && d < NEAR_COLOUR);
      out.push({ prop: "border", value: a.border, expected: b.border, small, text: `border ${a.border} where the established style uses ${b.border}` });
    }
  }
  // A different typeface on the same component is the clearest drift there is: always "small".
  if (a.font !== b.font) out.push({ prop: "font", value: a.font, expected: b.font, small: true, text: `font "${a.font}" where the established style uses "${b.font}"` });
  // Per property: up to "same" is rendering noise (a 42px button whose content pushed past a 40px
  // min-height), up to "near" is a slip, beyond is a different role (a 24px dialog title is not a
  // 20px section heading drawn wrong). Measured on the buggy shop's clean pages, 18 Dec.
  for (const prop of ["size", "radius", "height", "padX"] as const) {
    const d = Math.abs(a[prop] - b[prop]);
    const { same, near } = PX_TOLERANCE[prop];
    if (d <= same) continue;
    const name = prop === "padX" ? "horizontal padding" : prop === "size" ? "font size" : prop;
    out.push({ prop, value: `${a[prop]}px`, expected: `${b[prop]}px`, small: d <= near, text: `${name} ${a[prop]}px where the established style uses ${b[prop]}px` });
  }
  if (a.weight !== b.weight) {
    out.push({ prop: "weight", value: String(a.weight), expected: String(b.weight), small: Math.abs(a.weight - b.weight) <= 100, text: `weight ${a.weight} where the established style uses ${b.weight}` });
  }
  return out;
}

/** A near-duplicate: one or two differences, each small. */
export function isNear(diffs: StyleDiff[]): boolean {
  // Size and weight changed together is another step of the type scale chosen on purpose
  // (an empty state's 18/700 heading beside a card's 16/600), not a slip: a slip touches one.
  const props = new Set(diffs.map((d) => d.prop));
  if (props.has("size") && props.has("weight")) return false;
  return diffs.length >= 1 && diffs.length <= 2 && diffs.every((d) => d.small);
}

// ---------------------------------------------------------------------------
// Styles across screens
// ---------------------------------------------------------------------------

export interface StyleExample {
  page: string;
  url: string;
  text: string;
  selector: string;
  box: ComponentSample["box"];
  /** Run-relative path of an outlined crop, when one was taken */
  crop?: string;
}

export interface StyleEntry {
  id: string;
  kind: ComponentKind;
  style: ComponentStyle;
  count: number;
  pages: string[];
  examples: StyleExample[];
  /** Part of the accepted system (gremlin.design.json) */
  accepted?: boolean;
  /** Judged an intended variant in this run */
  intended?: boolean;
}

export interface DriftCandidate {
  entry: StyleEntry;
  established: StyleEntry;
  diffs: StyleDiff[];
  status: "candidate" | "drift" | "variant" | "unsure";
  issueId?: string;
  reason?: string;
}

export interface AcceptedSystem {
  version: 1;
  acceptedAt: string;
  tokens: Tokens;
  components: { kind: ComponentKind; name: string; style: ComponentStyle; pages: string[] }[];
}

type TokenGroup = Record<string, { $type: string; $value: string | number; $extensions: { gremlin: { uses: number; roles?: string[] } } }>;
export interface Tokens {
  color: TokenGroup;
  fontFamily: TokenGroup;
  fontSize: TokenGroup;
  fontWeight: TokenGroup;
  radius: TokenGroup;
}

export interface LearnedSystem {
  learnedAt: string;
  screens: number;
  tokens: Tokens;
  variants: { kind: ComponentKind; name: string; style: ComponentStyle; count: number; pages: string[]; example: string; crop?: string; accepted?: boolean }[];
  drift: { kind: ComponentKind; status: DriftCandidate["status"]; page: string; text: string; style: ComponentStyle; pages: string[]; diffs: string[]; established: { name: string; pages: string[] }; crop?: string; compareCrop?: string; issueId?: string; reason?: string }[];
  oneOffs: { kind: ComponentKind; page: string; text: string; style: ComponentStyle; crop?: string }[];
  /** The project's token files, and whether Gremlin found them itself (decision, 19 Dec 2026) */
  reference?: { sources: string[]; auto: boolean; named: number };
  /** Text tokens on surface tokens under WCAG AA, checked in code; with the pages it was measured on */
  tokenContrast?: { text: string; textValue: string; surface: string; surfaceValue: string; ratio: number; fails: "body" | "all"; seenOn: string[] }[];
}

const KIND_ORDER: ComponentKind[] = ["button", "input", "select", "h1", "h2", "h3", "badge", "link"];
const KIND_NAME: Record<ComponentKind, string> = { button: "Buttons", input: "Text fields", select: "Selects", link: "Links in text", h1: "Headings 1", h2: "Headings 2", h3: "Headings 3", badge: "Badges" };

const keyOf = (kind: ComponentKind, s: ComponentStyle) => `${kind}|${s.bg}|${s.fg}|${s.border}|${s.font}|${s.size}|${s.weight}|${s.radius}|${s.height}|${s.padX}`;

export function styleLine(s: ComponentStyle): string {
  const parts = [
    s.bg !== "none" ? `background ${s.bg}` : "no background",
    `text ${s.fg}`,
    s.border !== "none" ? `border ${s.border}` : "",
    `${s.size}px/${s.weight} ${s.font}`,
    s.radius ? `radius ${s.radius}px` : "",
    s.height ? `height ${s.height}px` : "",
    s.padX ? `padding ${s.padX}px` : "",
  ];
  return parts.filter(Boolean).join(", ");
}

export function loadAccepted(projectRoot: string): AcceptedSystem | null {
  const file = path.join(projectRoot, DESIGN_SYSTEM_FILE);
  if (!fs.existsSync(file)) return null;
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8")) as AcceptedSystem;
    return Array.isArray(data.components) ? data : null;
  } catch {
    return null;
  }
}

export interface LearnerOptions {
  storeRoot: string;
  /** The .gremlin folder: the latest learned system is copied there */
  baseDir: string;
  accepted: AcceptedSystem | null;
  maxScreens?: number;
  maxCrops?: number;
  log?(message: string, level?: "info" | "warn" | "error"): void;
}

export class DesignSystemLearner {
  private entries = new Map<string, StyleEntry>();
  private sampled = new Set<string>();
  private crops = 0;
  private seq = 0;
  /** Style ids the model judged intended variants in this run */
  private intended = new Set<string>();
  candidates: DriftCandidate[] = [];

  constructor(private target: Target, private opts: LearnerOptions) {
    for (const c of opts.accepted?.components ?? []) {
      const key = keyOf(c.kind, c.style);
      this.entries.set(key, { id: `V${++this.seq}`, kind: c.kind, style: c.style, count: 0, pages: [...c.pages], examples: [], accepted: true });
    }
  }

  static canLearn(target: Target): boolean {
    return Boolean(target.designComponents);
  }

  get screens(): number {
    return this.sampled.size;
  }

  /** A target whose perform() also samples each new screen it lands on. */
  wrap(target: Target): Target {
    const learner = this;
    return new Proxy(target, {
      get(t, prop, receiver) {
        if (prop === "perform") {
          return async (action: Parameters<Target["perform"]>[0], stepId?: string) => {
            const obs = await t.perform(action, stepId);
            if (!obs.actionError) await learner.sampleIfNew(obs.after);
            return obs;
          };
        }
        const value = Reflect.get(t, prop, receiver);
        return typeof value === "function" ? value.bind(t) : value;
      },
    });
  }

  /** Sample the current screen if this surface has not been sampled (up to the screen cap). */
  async sampleIfNew(surfaceId: string): Promise<void> {
    if (!surfaceId || this.sampled.has(surfaceId) || this.sampled.size >= (this.opts.maxScreens ?? 40)) return;
    this.sampled.add(surfaceId);
    try {
      const got = await this.target.designComponents!();
      await this.add(got.url, got.components);
    } catch (err) {
      this.opts.log?.(`Design system: could not sample ${surfaceId}: ${err instanceof Error ? err.message : String(err)}`, "warn");
    }
  }

  /** Add samples taken on one screen (exposed for tests). */
  async add(url: string, components: ComponentSample[]): Promise<void> {
    const page = scopePathOf(url);
    let newHere = 0;
    for (const c of components) {
      const key = keyOf(c.kind, c.style);
      let entry = this.entries.get(key);
      if (!entry) {
        entry = { id: `V${++this.seq}`, kind: c.kind, style: c.style, count: 0, pages: [], examples: [] };
        this.entries.set(key, entry);
      }
      entry.count++;
      if (!entry.pages.includes(page)) entry.pages.push(page);
      if (entry.examples.length < 3 && !entry.examples.some((e) => e.page === page)) {
        const ex: StyleExample = { page, url, text: c.text, selector: c.selector, box: c.box };
        entry.examples.push(ex);
        // A style gets a crop on the first page that has room for one, so it can be shown beside a
        // near-duplicate (a style first seen on a crowded page is cropped on its next one).
        if (!entry.examples.some((e) => e.crop) && newHere < 8 && this.crops < (this.opts.maxCrops ?? 60) && this.target.designCrop) {
          const rel = path.join("design", "components", `${entry.id}.png`).replace(/\\/g, "/");
          newHere++;
          this.crops++;
          if (await this.target.designCrop([c.box], `${c.kind} · ${c.text || entry.id}`.slice(0, 60), path.join(this.opts.storeRoot, rel)).catch(() => false)) ex.crop = rel;
        }
      }
    }
  }

  /** Styles with ΔE under 1 merged, most used first. */
  styles(): StyleEntry[] {
    const list = [...this.entries.values()].filter((e) => e.count > 0 || e.accepted);
    list.sort((a, b) => Number(b.accepted ?? false) - Number(a.accepted ?? false) || b.pages.length - a.pages.length || b.count - a.count);
    const merged: StyleEntry[] = [];
    for (const e of list) {
      const same = merged.find((m) => m.kind === e.kind && styleDiffs(e.style, m.style).length === 0);
      if (!same) {
        merged.push({ ...e, pages: [...e.pages], examples: [...e.examples], intended: this.intended.has(e.id) || undefined });
        continue;
      }
      same.count += e.count;
      for (const p of e.pages) if (!same.pages.includes(p)) same.pages.push(p);
      for (const x of e.examples) if (same.examples.length < 3 && !same.examples.some((y) => y.page === x.page)) same.examples.push(x);
      if (!same.examples.some((x) => x.crop) && e.examples.some((x) => x.crop)) same.examples.unshift(e.examples.find((x) => x.crop)!);
    }
    return merged;
  }

  static established(e: StyleEntry): boolean {
    return Boolean(e.accepted) || e.pages.length >= 2 || e.count >= 3;
  }

  /** Find the drift candidates: near-duplicates of a more-used style of the same kind. */
  analyse(): { styles: StyleEntry[]; candidates: DriftCandidate[] } {
    const styles = this.styles();
    const candidates: DriftCandidate[] = [];
    for (const s of styles) {
      if (s.accepted || s.pages.length > 2 || s.count === 0) continue;
      let best: { t: StyleEntry; diffs: StyleDiff[] } | null = null;
      for (const t of styles) {
        if (t === s || t.kind !== s.kind || !DesignSystemLearner.established(t)) continue;
        const moreUsed = t.accepted || t.pages.length > s.pages.length || t.count >= 2 * s.count;
        if (!moreUsed) continue;
        const diffs = styleDiffs(s.style, t.style);
        if (!isNear(diffs)) continue;
        if (!best || diffs.length < best.diffs.length || (diffs.length === best.diffs.length && (t.accepted || t.count > best.t.count))) best = { t, diffs };
      }
      if (best) candidates.push({ entry: s, established: best.t, diffs: best.diffs, status: "candidate" });
    }
    candidates.sort((a, b) => KIND_ORDER.indexOf(a.entry.kind) - KIND_ORDER.indexOf(b.entry.kind) || a.diffs.length - b.diffs.length);
    // Keep earlier judgements of the same pair.
    for (const c of candidates) {
      const prev = this.candidates.find((p) => p.entry.id === c.entry.id && p.established.id === c.established.id);
      if (prev) Object.assign(c, { status: prev.status, issueId: prev.issueId, reason: prev.reason });
    }
    this.candidates = candidates;
    return { styles, candidates };
  }

  /**
   * Ask the model about each candidate (at most `max`), with the two crops side by side. Drift
   * becomes a design issue citing the measured differences; a variant is kept as intended.
   */
  async judge(brain: Brain, log: DesignLog, opts: { max?: number; deadlineAt: number; emit?(e: Record<string, unknown> & { type: string }): void }): Promise<DesignIssue[]> {
    const { candidates } = this.analyse();
    const issues: DesignIssue[] = [];
    let asked = 0;
    for (const c of candidates) {
      if (c.status !== "candidate") continue;
      if (asked >= (opts.max ?? 8) || Date.now() >= opts.deadlineAt) break;
      const ex = c.entry.examples.find((x) => x.crop) ?? c.entry.examples[0];
      const ref = c.established.examples.find((x) => x.crop) ?? c.established.examples[0];
      const images = [ref?.crop, ex?.crop].flatMap((rel) => {
        if (!rel) return [];
        try {
          return [{ mime: "image/png" as const, base64: fs.readFileSync(path.join(this.opts.storeRoot, rel)).toString("base64") }];
        } catch {
          return [];
        }
      });
      if (images.length !== 2) {
        // The question is "do these two look like the same thing?": without both pictures the
        // model would be judging numbers alone (it did, 18 Dec). It stays a listed candidate.
        c.reason = "Not judged: a picture of one of the two was not taken.";
        continue;
      }
      asked++;
      const res = await brain.run({
        ...componentDriftTask({
          kind: c.entry.kind,
          established: { pages: c.established.pages, count: c.established.count, text: ref?.text ?? "", style: styleLine(c.established.style) },
          candidate: { page: c.entry.pages.join(", "), count: c.entry.count, text: ex?.text ?? "", style: styleLine(c.entry.style) },
          differences: c.diffs.map((d) => d.text),
          images,
        }),
        deadlineAt: opts.deadlineAt,
      });
      c.status = res.ok ? res.value.verdict : "unsure";
      c.reason = res.value.reason || undefined;
      if (c.status === "variant") {
        this.intended.add(c.entry.id);
        continue;
      }
      if (c.status !== "drift" || !ex) continue;
      const fact: DesignFact = {
        id: `C${asked}`,
        kind: "component-drift",
        message: `${c.entry.kind} "${ex.text}" on ${ex.page} differs from the ${c.entry.kind} used on ${c.established.pages.slice(0, 4).join(", ")}: ${c.diffs.map((d) => d.text).join("; ")}`,
        value: c.diffs.map((d) => d.value).join(", "),
        expected: c.diffs.map((d) => d.expected).join(", "),
        basis: c.established.accepted ? "tokens" : "page",
        selector: ex.selector,
        sample: ex.text,
        boxes: [ex.box],
        count: c.entry.count,
      };
      const issue = log.add({
        title: res.value.title || `${KIND_NAME[c.entry.kind].replace(/s$/, "")} on ${ex.page} drifts from the one used elsewhere`,
        severity: c.entry.kind === "button" || c.entry.kind === "input" || c.diffs.some((d) => d.prop === "font") ? "medium" : "low",
        basis: "measured",
        why: res.value.reason || c.diffs.map((d) => d.text).join("; "),
        fix: res.value.fix || `Use the established style: ${styleLine(c.established.style)}.`,
        url: ex.url,
        viewports: [],
        facts: [fact],
        crop: ex.crop ?? null,
        shot: null,
        compare: { crop: ref?.crop ?? null, url: ref?.url ?? "", label: `${c.entry.kind} as used on ${c.established.pages.slice(0, 3).join(", ")}` },
      });
      c.issueId = issue.id;
      issues.push(issue);
      opts.emit?.({ type: "design.issue", issue });
    }
    log.write();
    return issues;
  }

  /** The learned system: tokens, variants, drift and one-offs. */
  learned(): LearnedSystem {
    const { styles, candidates } = this.candidates.length ? { styles: this.styles(), candidates: this.candidates } : this.analyse();
    for (const s of styles) if (this.intended.has(s.id)) s.intended = true;
    const driftIds = new Set(candidates.filter((c) => c.status !== "variant").map((c) => c.entry.id));
    const counters = new Map<ComponentKind, number>();
    const names = new Map<string, string>();
    const variants: LearnedSystem["variants"] = [];
    for (const s of styles) {
      if (driftIds.has(s.id)) continue;
      if (!DesignSystemLearner.established(s) && !s.intended) continue;
      const n = (counters.get(s.kind) ?? 0) + 1;
      counters.set(s.kind, n);
      const name = `${s.kind}-${n}`;
      names.set(s.id, name);
      variants.push({
        kind: s.kind, name, style: s.style, count: s.count, pages: s.pages, example: s.examples[0]?.text ?? "",
        ...(s.examples.find((x) => x.crop)?.crop ? { crop: s.examples.find((x) => x.crop)!.crop } : {}),
        ...(s.accepted ? { accepted: true } : {}),
      });
    }
    variants.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
    const drift: LearnedSystem["drift"] = candidates.filter((c) => c.status !== "variant").map((c) => ({
      kind: c.entry.kind, status: c.status, page: c.entry.pages.join(", "), text: c.entry.examples[0]?.text ?? "",
      style: c.entry.style, pages: c.entry.pages, diffs: c.diffs.map((d) => d.text),
      established: { name: names.get(c.established.id) ?? c.established.id, pages: c.established.pages },
      ...(c.entry.examples[0]?.crop ? { crop: c.entry.examples[0].crop } : {}),
      ...(c.established.examples.find((x) => x.crop)?.crop ? { compareCrop: c.established.examples.find((x) => x.crop)!.crop } : {}),
      ...(c.issueId ? { issueId: c.issueId } : {}),
      ...(c.reason ? { reason: c.reason } : {}),
    }));
    const oneOffs = styles
      .filter((s) => !DesignSystemLearner.established(s) && !s.intended && !driftIds.has(s.id) && s.count > 0)
      .slice(0, 30)
      .map((s) => ({ kind: s.kind, page: s.pages.join(", "), text: s.examples[0]?.text ?? "", style: s.style, ...(s.examples[0]?.crop ? { crop: s.examples[0].crop } : {}) }));
    return { learnedAt: new Date().toISOString(), screens: this.sampled.size, tokens: tokensOf(styles), variants, drift, oneOffs };
  }

  /** Write design-system.json and DESIGN.md to the run folder, and the latest copy to .gremlin. */
  write(extra: Pick<LearnedSystem, "reference" | "tokenContrast"> = {}): LearnedSystem {
    const system: LearnedSystem = { ...this.learned(), ...(extra.reference ? { reference: extra.reference } : {}), ...(extra.tokenContrast ? { tokenContrast: extra.tokenContrast } : {}) };
    const json = JSON.stringify(system, null, 2) + "\n";
    const md = designMarkdown(system, { cropBase: "" });
    fs.writeFileSync(path.join(this.opts.storeRoot, "design-system.json"), json);
    fs.writeFileSync(path.join(this.opts.storeRoot, DESIGN_MD), md);
    try {
      fs.writeFileSync(path.join(this.opts.baseDir, "design-system.json"), json);
    } catch {
      /* the run folder copy is what counts */
    }
    return system;
  }
}

/** Tally tokens from every style, colours under ΔE 1 merged (W3C design-tokens shape). */
export function tokensOf(styles: StyleEntry[]): Tokens {
  const colours: { hex: string; uses: number; roles: Set<string> }[] = [];
  const addColour = (hex: string, uses: number, role: string) => {
    if (!/^#[0-9a-f]{6}$/i.test(hex)) return;
    const same = colours.find((c) => deltaE(c.hex, hex) < SAME_COLOUR);
    if (same) {
      same.uses += uses;
      same.roles.add(role);
    } else colours.push({ hex, uses, roles: new Set([role]) });
  };
  const tally = (m: Map<string | number, number>, k: string | number, n: number) => m.set(k, (m.get(k) ?? 0) + n);
  const fonts = new Map<string | number, number>();
  const sizes = new Map<string | number, number>();
  const weights = new Map<string | number, number>();
  const radii = new Map<string | number, number>();
  for (const s of styles) {
    const n = Math.max(1, s.count);
    addColour(s.style.bg, n, "background");
    addColour(s.style.fg, n, "text");
    const border = /(#[0-9a-f]{6})$/i.exec(s.style.border)?.[1];
    if (border) addColour(border, n, "border");
    if (s.style.font) tally(fonts, s.style.font, n);
    tally(sizes, s.style.size, n);
    tally(weights, s.style.weight, n);
    if (s.style.radius) tally(radii, s.style.radius, n);
  }
  const group = (entries: [string | number, number][], type: string, prefix: string, value: (k: string | number) => string | number): TokenGroup =>
    Object.fromEntries(entries.map(([k, uses], i) => [`${prefix}-${i + 1}`, { $type: type, $value: value(k), $extensions: { gremlin: { uses } } }]));
  const byUse = (m: Map<string | number, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]);
  const bySize = (m: Map<string | number, number>) => [...m.entries()].sort((a, b) => Number(a[0]) - Number(b[0]));
  colours.sort((a, b) => b.uses - a.uses);
  return {
    color: Object.fromEntries(colours.slice(0, 40).map((c, i) => [`color-${i + 1}`, { $type: "color", $value: c.hex, $extensions: { gremlin: { uses: c.uses, roles: [...c.roles] } } }])),
    fontFamily: group(byUse(fonts), "fontFamily", "font", (k) => String(k)),
    fontSize: group(bySize(sizes), "dimension", "size", (k) => `${k}px`),
    fontWeight: group(bySize(weights), "fontWeight", "weight", (k) => Number(k)),
    radius: group(bySize(radii), "dimension", "radius", (k) => `${k}px`),
  };
}

/** DESIGN.md: tokens, each component's variants, and do's and don'ts that point at the drift. */
export function designMarkdown(system: LearnedSystem, opts: { cropBase: string; accepted?: boolean }): string {
  const vals = (g: TokenGroup) => Object.values(g).map((t) => `\`${t.$value}\` (${t.$extensions.gremlin.uses})`).join(", ");
  const crop = (rel?: string) => (rel ? ` ![](${(opts.cropBase + rel).replace(/\\/g, "/")})` : "");
  const lines: string[] = [];
  lines.push(`# Design system`);
  lines.push("");
  lines.push(
    opts.accepted
      ? `Accepted from what Gremlin learned on ${system.screens} screen(s) of the running app (${system.learnedAt.slice(0, 10)}). Build new screens from these values and components; Gremlin reports drift from them on every run.`
      : `Learned by Gremlin from ${system.screens} screen(s) of the running app (${system.learnedAt.slice(0, 10)}). A draft: accept it with gremlin_design_system (accept: true) to make it the project's design reference.`,
  );
  lines.push("");
  lines.push("## Tokens");
  lines.push("");
  lines.push(`- Colours (uses): ${Object.values(system.tokens.color).slice(0, 16).map((t) => `\`${t.$value}\` ${(t.$extensions.gremlin.roles ?? []).join("/")} (${t.$extensions.gremlin.uses})`).join(", ") || "none"}`);
  lines.push(`- Typefaces: ${vals(system.tokens.fontFamily) || "none"}`);
  lines.push(`- Type sizes: ${vals(system.tokens.fontSize) || "none"}`);
  lines.push(`- Weights: ${vals(system.tokens.fontWeight) || "none"}`);
  lines.push(`- Corner radii: ${vals(system.tokens.radius) || "none"}`);
  lines.push("");
  if (system.tokenContrast?.length) {
    lines.push("## Token contrast");
    lines.push("");
    lines.push(`Text tokens on surface tokens under WCAG AA (4.5:1 for body text, 3:1 for large text), from ${system.reference?.sources.join(", ") || "the token files"}. Fix the token and every use of it follows.`);
    lines.push("");
    for (const t of system.tokenContrast) {
      lines.push(`- \`${t.text}\` (${t.textValue}) on \`${t.surface}\` (${t.surfaceValue}): ${t.ratio.toFixed(2)}:1, ${t.fails === "all" ? "fails for any text" : "large text only"}${t.seenOn.length ? `; measured on ${t.seenOn.slice(0, 4).join(", ")}` : ""}.`);
    }
    lines.push("");
  }
  lines.push("## Components");
  for (const kind of KIND_ORDER) {
    const vs = system.variants.filter((v) => v.kind === kind);
    if (!vs.length) continue;
    lines.push("");
    lines.push(`### ${KIND_NAME[kind]}`);
    lines.push("");
    for (const v of vs) {
      lines.push(`- **${v.name}**: ${styleLine(v.style)}. Used ${v.count}× on ${v.pages.slice(0, 5).join(", ")}${v.example ? `, e.g. "${v.example}"` : ""}.${crop(v.crop)}`);
    }
  }
  const drift = system.drift.filter((d) => d.status === "drift" || d.status === "candidate" || d.status === "unsure");
  if (drift.length) {
    lines.push("");
    lines.push("## Do and don't");
    lines.push("");
    for (const d of drift) {
      const label = d.status === "drift" ? "Don't" : "Check";
      lines.push(`- ${label}: the ${d.kind} "${d.text}" on ${d.page} has ${d.diffs.join("; ")}. Do: use ${d.established.name} as on ${d.established.pages.slice(0, 3).join(", ")}.${d.issueId ? ` (${d.issueId})` : ""}${crop(d.crop)}${crop(d.compareCrop)}`);
    }
  }
  if (system.oneOffs.length) {
    lines.push("");
    lines.push("## Seen once (not yet part of the system)");
    lines.push("");
    for (const o of system.oneOffs.slice(0, 12)) lines.push(`- ${o.kind} "${o.text}" on ${o.page}: ${styleLine(o.style)}`);
  }
  return lines.join("\n") + "\n";
}

/** Accept a learned system into the project: gremlin.design.json and DESIGN.md. */
export function acceptSystem(projectRoot: string, system: LearnedSystem, cropBase: string): { files: string[] } {
  const accepted: AcceptedSystem = {
    version: 1,
    acceptedAt: new Date().toISOString(),
    tokens: system.tokens,
    components: system.variants.map((v) => ({ kind: v.kind, name: v.name, style: v.style, pages: v.pages })),
  };
  fs.writeFileSync(path.join(projectRoot, DESIGN_SYSTEM_FILE), JSON.stringify(accepted, null, 2) + "\n");
  fs.writeFileSync(path.join(projectRoot, DESIGN_MD), designMarkdown(system, { cropBase, accepted: true }));
  return { files: [DESIGN_SYSTEM_FILE, DESIGN_MD] };
}

/** Add a drift issue's style to the accepted system as an intended variant. */
export function acceptVariant(projectRoot: string, system: LearnedSystem, issueId: string): boolean {
  const found = system.drift.find((d) => d.issueId === issueId);
  if (!found) return false;
  const current = loadAccepted(projectRoot) ?? { version: 1 as const, acceptedAt: new Date().toISOString(), tokens: system.tokens, components: [] };
  const n = current.components.filter((c) => c.kind === found.kind).length + 1;
  current.components.push({ kind: found.kind, name: `${found.kind}-${n}`, style: found.style, pages: found.pages });
  fs.writeFileSync(path.join(projectRoot, DESIGN_SYSTEM_FILE), JSON.stringify(current, null, 2) + "\n");
  return true;
}
