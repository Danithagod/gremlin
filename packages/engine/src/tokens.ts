/**
 * The project's named tokens in design review (decision, 19 Dec 2026).
 *
 * A token file says `--text-light: #9a988e`. Kept with its name, a measurement can say which
 * token it is near ("#a09ea3 text on #ffffff, near --text-light on --surface"), contrast
 * failures with the same token pair are one problem however many elements and pages show
 * them, and the token file itself is checked: every text token on every surface token, by
 * code, before any page is drawn with them.
 */

import type { DesignFact, DesignReference } from "@gremlin/core";
import { deltaE } from "./design-system.js";

export type NamedToken = NonNullable<DesignReference["named"]>[number];

/** WCAG 2 contrast ratio of two #rrggbb colours (NaN when either is not one). */
export function contrastRatio(a: string, b: string): number {
  const lum = (hex: string): number => {
    const m = /^#([0-9a-f]{6})$/i.exec(hex);
    if (!m) return Number.NaN;
    const n = Number.parseInt(m[1]!, 16);
    const lin = (c: number) => {
      const v = c / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  };
  const x = lum(a);
  const y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/**
 * The colour token nearest a colour, within ΔE2000 5 (a difference most people barely see).
 * Tokens that share the value are all named, shortest first: "--border / --text-main".
 */
export function nearestColorToken(named: NamedToken[], hex: string, max = 5): { name: string; value: string; dE: number } | null {
  const colors = named.filter((t) => t.kind === "color");
  let best: { value: string; dE: number } | null = null;
  for (const t of colors) {
    const dE = deltaE(t.value, hex.toLowerCase());
    if (dE <= max && (!best || dE < best.dE)) best = { value: t.value, dE };
  }
  if (!best) return null;
  const names = colors.filter((t) => t.value === best!.value).map((t) => t.name).sort((a, b) => a.length - b.length || a.localeCompare(b));
  return { name: names.slice(0, 2).join(" / "), value: best.value, dE: best.dE };
}

/**
 * Note on each fact the tokens it is near. A contrast fact whose text colour is a token gets
 * `token` = "<text token> on <surface token or colour>", which also makes failures of one
 * token pair a single issue (factKey). A colour off the palette gets its nearest token named.
 */
export function nameFacts(facts: DesignFact[], named: NamedToken[] | undefined): void {
  if (!named?.some((t) => t.kind === "color")) return;
  for (const f of facts) {
    if (f.kind === "contrast") {
      // The text token comes from the colour the CSS sets: read off the screen, small text is
      // anti-aliased into its background and drifts ΔE 6–10 from its token (seen on Voice-router).
      // The surface comes from the screen, where a fill is exact and may be painted by another layer.
      const m = /(#[0-9a-f]{6}) text on (#[0-9a-f]{6})/i.exec(f.message);
      const fgHex = f.css?.fg ?? m?.[1];
      const bgHex = m?.[2] ?? f.css?.bg;
      if (!fgHex || !bgHex) continue;
      const fg = nearestColorToken(named, fgHex, f.css ? 2 : 5);
      if (!fg) continue;
      const bg = nearestColorToken(named, bgHex, 2);
      const pair = `${fg.name} on ${bg ? bg.name : bgHex.toLowerCase()}`;
      // When the colours as set pass, the text is faded (opacity or a translucent colour): the
      // tokens are not what to fix, so the pair is said but not blamed (Voice-router: white on
      // --text-main at 19:1 measured 3:1 on screen).
      const need = Number.parseFloat(f.expected) || 4.5;
      if (contrastRatio(fg.value, bg?.value ?? bgHex) >= need) {
        f.message += ` (the tokens ${pair} pass at ${contrastRatio(fg.value, bg?.value ?? bgHex).toFixed(1)}:1; the text is faded by opacity or a translucent colour)`;
        continue;
      }
      f.token = pair;
      f.message += ` (tokens: ${f.token})`;
    } else if (f.kind === "color-outlier" && /^#[0-9a-f]{6}$/i.test(f.value)) {
      const near = nearestColorToken(named, f.value, 12);
      if (!near) continue;
      f.token = near.name;
      f.message += ` (nearest token: ${near.name} ${near.value})`;
    }
  }
}

const TEXT_WORDS = new Set(["text", "ink", "fg", "foreground", "copy", "body", "heading", "title", "label", "muted", "subtle"]);
const SURFACE_WORDS = new Set(["bg", "background", "surface", "card", "paper", "canvas", "base", "panel", "page", "popover", "sheet", "hover", "elevated"]);
const STRONG_TEXT = new Set(["text", "ink", "fg", "foreground"]);
/** Colours that are drawn as lines, marks or patterns, not filled behind text (React Flow's dot grid, 19 Dec). */
const NOT_A_FILL = new Set(["pattern", "dot", "dots", "handle", "border", "shadow", "ring", "outline", "stroke", "edge", "line", "grid", "divider", "separator", "scrollbar", "track", "thumb", "selection", "focus"]);
const INVERSE = new Set(["inverse", "inverted", "reverse", "reversed"]);
/** Fills behind the app's own surfaces (the frame around the page, the dim layer under a dialog): no text is set on them directly (Port's --outer-background, 19 Dec). */
const BACKDROP = new Set(["outer", "backdrop", "scrim", "overlay"]);
const isBackdrop = (name: string) => name.toLowerCase().split(/[-_.]+/).some((w) => BACKDROP.has(w));
const isInverse = (name: string) => name.toLowerCase().split(/[-_.]+/).some((w) => INVERSE.has(w));

function roleOf(name: string): "text" | "surface" | null {
  const words = name.replace(/^-+/, "").toLowerCase().split(/[-_.]/);
  if (words.some((w) => NOT_A_FILL.has(w))) return null;
  if (words.some((w) => STRONG_TEXT.has(w))) return "text";
  if (words.some((w) => SURFACE_WORDS.has(w))) return "surface";
  if (words.some((w) => TEXT_WORDS.has(w))) return "text";
  return null;
}

export interface TokenPairAudit {
  text: string;
  textValue: string;
  surface: string;
  surfaceValue: string;
  ratio: number;
  /** "body" fails 4.5:1 but passes 3:1 (fine for large text only); "all" fails 3:1 too */
  fails: "body" | "all";
}

/**
 * Text tokens on surface tokens under WCAG AA (4.5:1), worst first, from the token names. A
 * text token named for a base token ("card-foreground" with "card") is checked on that base
 * only, as shadcn and similar systems pair them; any other text token on every surface.
 */
export function tokenContrastAudit(named: NamedToken[] | undefined, limit = 12): TokenPairAudit[] {
  const colors = (named ?? []).filter((t) => t.kind === "color");
  const bareOf = (t: NamedToken) => t.name.replace(/^-+/, "").toLowerCase();
  const byName = new Map(colors.map((t) => [bareOf(t), t]));
  const baseOf = (t: NamedToken) => {
    const base = /^(.+)[-_.](?:foreground|fg|text|ink)$/.exec(bareOf(t))?.[1];
    return base && byName.has(base) ? base : null;
  };
  // A token with a foreground partner ("muted" beside "muted-foreground") is a surface for
  // that partner only, whatever its name suggests.
  const partnered = new Set(colors.flatMap((t) => baseOf(t) ?? []));
  const text = colors.filter((t) => roleOf(t.name) === "text" && !partnered.has(bareOf(t)));
  const surfaces = colors.filter((t) => roleOf(t.name) === "surface" && !partnered.has(bareOf(t)));
  const out: TokenPairAudit[] = [];
  for (const t of text) {
    const base = baseOf(t);
    // Inverse text belongs on inverse (dark-on-light's opposite) surfaces, and only there; a
    // backdrop takes only a foreground named for it.
    const pairs = base ? [byName.get(base)!] : surfaces.filter((s) => !isBackdrop(s.name) && isInverse(s.name) === isInverse(t.name));
    for (const s of pairs) {
      if (s.name === t.name) continue;
      const ratio = contrastRatio(t.value, s.value);
      if (!(ratio < 4.5)) continue;
      out.push({ text: t.name, textValue: t.value, surface: s.name, surfaceValue: s.value, ratio: Math.round(ratio * 100) / 100, fails: ratio < 3 ? "all" : "body" });
    }
  }
  return out.sort((a, b) => a.ratio - b.ratio || a.text.localeCompare(b.text) || a.surface.localeCompare(b.surface)).slice(0, limit);
}
