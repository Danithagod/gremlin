/**
 * The project's design reference (gremlin.config.json → "design"): token files the user named
 * at init (CSS variables, a Tailwind config, a JSON token file, a taste canvas), pictures of how
 * it should look, and notes. Read from the files each time, so edits apply to the next review.
 */

import fs from "node:fs";
import path from "node:path";
import type { DesignReference } from "@gremlin/core";

export interface DesignConfig {
  tokens?: string[];
  references?: string[];
  notes?: string;
}

export const CONFIG_FILE = "gremlin.config.json";

export function readProjectConfig(projectRoot: string): { design?: DesignConfig } & Record<string, unknown> {
  const file = path.join(projectRoot, CONFIG_FILE);
  if (!fs.existsSync(file)) return {};
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as { design?: DesignConfig };
  } catch {
    return {};
  }
}

export function writeDesignConfig(projectRoot: string, design: DesignConfig): void {
  const file = path.join(projectRoot, CONFIG_FILE);
  const current = readProjectConfig(projectRoot);
  const clean: DesignConfig = {
    tokens: [...new Set((design.tokens ?? []).map((t) => t.trim()).filter(Boolean))],
    references: [...new Set((design.references ?? []).map((t) => t.trim()).filter(Boolean))],
    notes: (design.notes ?? "").trim(),
  };
  fs.writeFileSync(file, JSON.stringify({ ...current, design: clean }, null, 2) + "\n");
}

const IMAGE = /\.(png|jpe?g|webp)$/i;

/** Files in a project that usually hold its design tokens, for init to suggest. */
export function suggestTokenFiles(projectRoot: string): string[] {
  const out: string[] = [];
  const tryFile = (rel: string) => {
    if (fs.existsSync(path.join(projectRoot, rel))) out.push(rel);
  };
  for (const name of ["tailwind.config.ts", "tailwind.config.js", "tailwind.config.mjs", "tailwind.config.cjs", "tokens.json", "design-tokens.json", "theme.json"]) tryFile(name);
  for (const dir of ["src", "app", "src/app", "styles", "src/styles", "assets", "src/assets"]) {
    for (const name of ["globals.css", "global.css", "index.css", "app.css", "theme.css", "tokens.css", "variables.css"]) tryFile(path.join(dir, name).replace(/\\/g, "/"));
  }
  const taste = path.join(projectRoot, "taste");
  if (fs.existsSync(taste)) {
    for (const d of fs.readdirSync(taste)) {
      const rel = `taste/${d}/index.html`;
      tryFile(rel);
    }
  }
  // Any other stylesheet that declares a set of variables on :root is a token file by another
  // name (Voice-router keeps its tokens in src/styles.css, which the names above missed).
  for (const rel of cssWithRootVariables(projectRoot)) if (!out.includes(rel)) out.push(rel);
  return out.slice(0, 8);
}

/** How many custom properties a stylesheet declares on :root. */
function rootVariableCount(text: string): number {
  return [...text.matchAll(/:root\s*\{([^}]*)\}/g)].reduce((n, m) => n + (m[1]!.match(/--[\w-]+\s*:/g)?.length ?? 0), 0);
}

/**
 * Token files to use when the project set none (decision, 19 Dec 2026): what init would
 * suggest, keeping a stylesheet only when it really declares tokens (six or more variables on
 * :root), so a plain index.css does not turn every colour in it into a "token".
 */
export function autoTokenFiles(projectRoot: string): string[] {
  return suggestTokenFiles(projectRoot).filter((rel) => {
    if (!/\.(css|scss)$/i.test(rel)) return true;
    try {
      return rootVariableCount(fs.readFileSync(path.join(projectRoot, rel), "utf8").slice(0, 200_000)) >= 6;
    } catch {
      return false;
    }
  });
}

/** Stylesheets under the usual source folders with at least six custom properties on :root, most first. */
function cssWithRootVariables(projectRoot: string): string[] {
  const found: { rel: string; vars: number }[] = [];
  const visit = (dir: string, depth: number) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(path.join(projectRoot, dir), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (depth < 3 && !e.name.startsWith(".") && !["node_modules", "dist", "build", "out", "coverage"].includes(e.name)) visit(rel, depth + 1);
      } else if (/\.(css|scss)$/i.test(e.name)) {
        try {
          const vars = rootVariableCount(fs.readFileSync(path.join(projectRoot, rel), "utf8").slice(0, 200_000));
          if (vars >= 6) found.push({ rel, vars });
        } catch {
          /* unreadable: skip */
        }
      }
    }
  };
  for (const dir of ["src", "app", "styles", "assets"]) visit(dir, 1);
  return found.sort((a, b) => b.vars - a.vars || a.rel.localeCompare(b.rel)).map((f) => f.rel);
}

/**
 * The project's design reference. With `auto` and nothing set, the token files the project
 * evidently has (autoTokenFiles) stand in, marked `auto` so reports can say where they came from.
 */
export function loadDesignReference(projectRoot: string, opts: { auto?: boolean } = {}): DesignReference | null {
  const design = readProjectConfig(projectRoot).design ?? {};
  // An accepted learned system (gremlin_design_system accept, PRD §15.6) is a reference too.
  const accepted = path.join(projectRoot, "gremlin.design.json");
  const hasAccepted = fs.existsSync(accepted);
  let files = [...(design.tokens ?? []), ...(design.references ?? [])];
  let auto = false;
  if (!hasAccepted && !files.length && !design.notes) {
    if (!opts.auto) return null;
    files = autoTokenFiles(projectRoot);
    if (!files.length) return null;
    auto = true;
  }
  const ref: DesignReference = { sources: [], fonts: [], colors: [], spacing: [], radii: [], images: [], notes: design.notes ?? "", named: [] };
  if (hasAccepted) {
    try {
      const sys = JSON.parse(fs.readFileSync(accepted, "utf8")) as { tokens?: Record<string, Record<string, { $value?: unknown }>> };
      const values = (g: string) => Object.values(sys.tokens?.[g] ?? {}).map((t) => t.$value);
      for (const v of values("color")) if (typeof v === "string") ref.colors.push(v.toLowerCase());
      for (const v of values("fontFamily")) if (typeof v === "string") ref.fonts.push(v);
      for (const v of values("radius")) {
        const px = typeof v === "string" ? lengthPx(v) : null;
        if (px !== null) ref.radii.push(px);
      }
      ref.sources.push("gremlin.design.json");
    } catch {
      /* unreadable: the configured files still count */
    }
  }
  for (const rel of files) {
    const file = path.resolve(projectRoot, rel);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
    ref.sources.push(rel);
    if (IMAGE.test(file)) {
      ref.images.push(file);
      continue;
    }
    const text = fs.readFileSync(file, "utf8").slice(0, 400_000);
    if (/\.json$/i.test(file)) readJsonTokens(text, ref);
    else readCssLike(text, ref);
    // A taste canvas (extract-taste) states its rules in a header comment.
    const rules = /Feels:[\s\S]{0,1600}?Avoid:[^\n]*/.exec(text)?.[0];
    if (rules) ref.notes = [ref.notes, rules.replace(/\s+\n/g, "\n").trim()].filter(Boolean).join("\n\n");
  }
  ref.fonts = unique(ref.fonts.map((f) => f.toLowerCase())).filter((f) => !GENERIC.has(f)).slice(0, 12);
  ref.colors = unique(ref.colors).slice(0, 80);
  ref.spacing = unique(ref.spacing).sort((a, b) => a - b).slice(0, 40);
  ref.radii = unique(ref.radii).sort((a, b) => a - b).slice(0, 20);
  const seen = new Set<string>();
  ref.named = ref.named!.filter((t) => !seen.has(t.name) && seen.add(t.name)).slice(0, 160);
  if (auto) {
    if (!ref.colors.length && !ref.fonts.length) return null;
    ref.auto = true;
  }
  return ref;
}

const GENERIC = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-sans-serif", "ui-serif", "ui-monospace", "-apple-system", "blinkmacsystemfont", "inherit", "initial", "var"]);
const unique = <T>(a: T[]) => [...new Set(a)];

function familiesIn(value: string): string[] {
  return value
    .split(",")
    .map((f) => f.trim().replace(/^["']|["']$/g, "").replace(/\s*!important$/, ""))
    .filter((f) => f && !f.startsWith("var(") && !/^\d/.test(f));
}

function lengthPx(value: string): number | null {
  const m = /^(-?[\d.]+)(px|rem)?$/.exec(value.trim());
  if (!m) return null;
  const n = Number(m[1]) * (m[2] === "rem" ? 16 : 1);
  return Number.isFinite(n) && n >= 0 && n < 400 ? Math.round(n * 100) / 100 : null;
}

function readCssLike(text: string, ref: DesignReference): void {
  // CSS custom properties, Tailwind v4 @theme, and `--name: value` lines in a taste canvas.
  // The first declaration of a name wins (:root before dark-mode overrides); an alias
  // (`--border: var(--ink)`) takes the value it points at.
  const raw = new Map<string, string>();
  for (const m of text.matchAll(/--([\w-]+)\s*:\s*([^;}\n]+)/g)) {
    const name = m[1]!.toLowerCase();
    if (!raw.has(name)) raw.set(name, m[2]!.trim());
  }
  const resolve = (value: string, hops = 0): string => {
    const alias = /^var\(\s*--([\w-]+)\s*(?:,[^)]*)?\)$/.exec(value);
    if (!alias || hops > 3) return value;
    const target = raw.get(alias[1]!.toLowerCase());
    return target === undefined ? value : resolve(target, hops + 1);
  };
  for (const [name, rawValue] of raw) {
    const value = resolve(rawValue);
    const color = toHex(value);
    // Tailwind v4 exposes each token again as a utility colour (`--color-card: var(--card)`):
    // the same token under a second name, which would double every pair the audit reports
    // (Port, 19 Dec). A role alias (`--card-foreground: var(--foreground)`) stays.
    const sameToken = /^var\(\s*--([\w-]+)\s*\)$/.exec(rawValue)?.[1]?.toLowerCase();
    if (color && sameToken && name === `color-${sameToken}` && raw.has(sameToken)) {
      ref.colors.push(color);
      continue;
    }
    if (color) {
      ref.colors.push(color);
      ref.named!.push({ name: `--${name}`, value: color, kind: "color" });
    } else if (/font|family|sans|serif|mono/.test(name) && !/size|weight|leading|tracking|feature/.test(name)) {
      const families = familiesIn(value);
      ref.fonts.push(...families);
      if (families[0]) ref.named!.push({ name: `--${name}`, value: families[0].toLowerCase(), kind: "font" });
    } else if (/radius|rounded/.test(name)) {
      const px = lengthPx(value);
      if (px !== null) {
        ref.radii.push(px);
        ref.named!.push({ name: `--${name}`, value: `${px}px`, kind: "radius" });
      }
    } else if (/space|spacing|gap|gutter|pad/.test(name)) {
      const px = lengthPx(value);
      if (px) {
        ref.spacing.push(px);
        ref.named!.push({ name: `--${name}`, value: `${px}px`, kind: "spacing" });
      }
    }
  }
  for (const m of text.matchAll(/font-family\s*:\s*([^;}\n]+)/g)) ref.fonts.push(...familiesIn(m[1]!));
  // Tailwind config: fontFamily { sans: ["Inter", ...] }, colours as literals, borderRadius.
  const fontBlock = /fontFamily\s*:\s*\{([\s\S]*?)\}\s*,?/.exec(text)?.[1];
  if (fontBlock) for (const m of fontBlock.matchAll(/["']([^"']+)["']/g)) ref.fonts.push(m[1]!);
  for (const m of text.matchAll(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g)) {
    const color = toHex(m[0]);
    if (color) ref.colors.push(color);
  }
  const radiusBlock = /borderRadius\s*:\s*\{([\s\S]*?)\}/.exec(text)?.[1];
  if (radiusBlock) for (const m of radiusBlock.matchAll(/["']([\d.]+(?:px|rem))["']/g)) {
    const px = lengthPx(m[1]!);
    if (px !== null) ref.radii.push(px);
  }
}

function readJsonTokens(text: string, ref: DesignReference): void {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return;
  }
  const walk = (node: unknown, key: string) => {
    if (node && typeof node === "object") {
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) walk(v, `${key}.${k}`.toLowerCase());
      return;
    }
    if (typeof node !== "string" && typeof node !== "number") return;
    const value = String(node);
    const color = toHex(value);
    const name = key.replace(/^\./, "").replace(/\.\$value$/, "");
    if (color) {
      ref.colors.push(color);
      ref.named?.push({ name, value: color, kind: "color" });
    } else if (/font|family/.test(key) && !/size|weight/.test(key)) ref.fonts.push(...familiesIn(value));
    else if (/radius/.test(key)) {
      const px = lengthPx(typeof node === "number" ? `${node}px` : value);
      if (px !== null) ref.radii.push(px);
    } else if (/space|spacing|gap/.test(key)) {
      const px = lengthPx(typeof node === "number" ? `${node}px` : value);
      if (px) ref.spacing.push(px);
    }
  };
  walk(data, "");
}

/** #rgb, #rrggbb, rgb(), hsl() and oklch() to #rrggbb; anything else is not a colour here. */
export function toHex(value: string): string | null {
  const v = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(v);
  if (hex) {
    const h = hex[1]!;
    return h.length === 3 ? `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}` : `#${h}`;
  }
  const nums = (s: string) => s.split(/[\s,/]+/).filter(Boolean);
  const out = (r: number, g: number, b: number) =>
    "#" + [r, g, b].map((c) => Math.round(Math.max(0, Math.min(255, c))).toString(16).padStart(2, "0")).join("");
  let m = /^rgba?\(([^)]+)\)$/.exec(v);
  if (m) {
    const [r, g, b, a] = nums(m[1]!);
    if (a !== undefined && Number.parseFloat(a) < 0.99 && !a.endsWith("%")) return null;
    const ch = (x: string) => (x.endsWith("%") ? (Number.parseFloat(x) / 100) * 255 : Number.parseFloat(x));
    return out(ch(r!), ch(g!), ch(b!));
  }
  m = /^hsla?\(([^)]+)\)$/.exec(v);
  if (m) {
    const [hRaw, sRaw, lRaw] = nums(m[1]!);
    const h = Number.parseFloat(hRaw!) / 360;
    const s = Number.parseFloat(sRaw!) / 100;
    const l = Number.parseFloat(lRaw!) / 100;
    const f = (n: number) => {
      const k = (n + h * 12) % 12;
      const a = s * Math.min(l, 1 - l);
      return (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255;
    };
    return out(f(0), f(8), f(4));
  }
  m = /^oklch\(([^)]+)\)$/.exec(v);
  if (m) {
    const [lRaw, cRaw, hRaw, alpha] = nums(m[1]!);
    if (alpha !== undefined && Number.parseFloat(alpha) < 0.99) return null;
    const L = lRaw!.endsWith("%") ? Number.parseFloat(lRaw!) / 100 : Number.parseFloat(lRaw!);
    const C = Number.parseFloat(cRaw!);
    const H = ((Number.parseFloat(hRaw ?? "0") || 0) * Math.PI) / 180;
    const a = C * Math.cos(H);
    const b = C * Math.sin(H);
    const l_ = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m_ = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s_ = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const lin = [
      4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
      -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
      -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
    ];
    const gamma = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055) * 255;
    if ([L, C].some((n) => !Number.isFinite(n))) return null;
    return out(gamma(lin[0]!), gamma(lin[1]!), gamma(lin[2]!));
  }
  return null;
}
