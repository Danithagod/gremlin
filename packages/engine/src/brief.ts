/**
 * The agent brief (PRD §12.1, decisions 18 Dec 2026): what a coding agent needs to fix a finding,
 * in the order that helps most. Research on agent bug fixing: location cues and a runnable check
 * raise fix rates most, long prose lowers them. This module adds the location cues (suspect
 * files) and a one-line hypothesis, labelled as a guess, to each finding.
 *
 * Suspects come from code, never from the model: the error's stack frames mapped to project
 * files, then project source files containing the acted-on control's label, the request's path
 * or the route's last segment.
 */

import fs from "node:fs";
import path from "node:path";
import type { Finding, Signal } from "@gremlin/core";
import type { StepLog } from "./steps.js";

const SKIP_DIRS = new Set(["node_modules", ".git", ".gremlin", "dist", "build", "out", "coverage", ".next", ".turbo", ".cache", ".svelte-kit", ".vercel", "reports", "research_notes"]);
const SOURCE = /\.(tsx?|jsx?|mjs|cjs|vue|svelte|astro|html?)$/i;
const MAX_FILES = 4000;
const MAX_BYTES = 300_000;

/** The project's source files, read once (paths relative to the project root, with /). */
export class SourceIndex {
  private files: string[] | null = null;
  private text = new Map<string, string>();

  constructor(private root: string) {}

  list(): string[] {
    if (this.files) return this.files;
    const out: string[] = [];
    const walk = (dir: string, depth: number) => {
      if (out.length >= MAX_FILES || depth > 8) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (out.length >= MAX_FILES) return;
        if (e.isDirectory()) {
          if (!SKIP_DIRS.has(e.name) && !e.name.startsWith(".")) walk(path.join(dir, e.name), depth + 1);
        } else if (SOURCE.test(e.name) && !/\.(test|spec)\.|\.d\.ts$|\.min\./.test(e.name)) {
          out.push(path.relative(this.root, path.join(dir, e.name)).replace(/\\/g, "/"));
        }
      }
    };
    walk(this.root, 0);
    this.files = out;
    return out;
  }

  read(rel: string): string {
    let t = this.text.get(rel);
    if (t === undefined) {
      try {
        const file = path.join(this.root, rel);
        t = fs.statSync(file).size <= MAX_BYTES ? fs.readFileSync(file, "utf8") : "";
      } catch {
        t = "";
      }
      this.text.set(rel, t);
    }
    return t;
  }

  /** Files containing the text, with the first line it is on. */
  find(needle: string, limit = 5): { file: string; line: number }[] {
    if (needle.trim().length < 3) return [];
    const out: { file: string; line: number }[] = [];
    for (const rel of this.list()) {
      const t = this.read(rel);
      const i = t.indexOf(needle);
      if (i < 0) continue;
      out.push({ file: rel, line: t.slice(0, i).split("\n").length });
      if (out.length >= limit) break;
    }
    return out;
  }

  /** The project file a served URL path most likely came from ("/src/App.tsx" → "src/App.tsx"). */
  fileFor(servedPath: string): string | null {
    const clean = decodeURIComponent(servedPath.split(/[?#]/)[0] ?? "").replace(/^\/+/, "").replace(/^@fs\//, "");
    if (!clean || /(^|\/)(node_modules|@vite|@react-refresh|\.vite|_next\/static)(\/|$)|chunk-[\w-]+\.js$/.test(clean)) return null;
    const hits = this.list().filter((f) => f === clean || f.endsWith(`/${clean}`));
    if (!hits.length) return null;
    // Shortest match: the file nearest the project root that ends with the served path.
    return hits.sort((a, b) => a.length - b.length)[0]!;
  }
}

/** Stack frames as {path, line} from a V8 stack ("at f (http://host/src/a.ts:12:5)"). */
export function stackFrames(stack: string): { path: string; line: number }[] {
  const out: { path: string; line: number }[] = [];
  for (const m of stack.matchAll(/(https?:\/\/[^\s)]+?):(\d+):\d+/g)) {
    try {
      out.push({ path: new URL(m[1]!).pathname, line: Number(m[2]) });
    } catch { /* not a URL */ }
  }
  return out;
}

/** The quoted part of an action label: 'Click "Apply coupon"' → "Apply coupon". */
export function labelText(label: string): string {
  const q = /"([^"]{3,80})"/.exec(label)?.[1];
  return (q ?? label.replace(/^(click|fill|select|press|open|check|uncheck)\s+/i, "")).trim();
}

const HYPOTHESES: Record<string, (c: { label: string; message: string; where: string; request: string }) => string> = {
  "js.exception": (c) => `The code that runs on ${c.label || "this step"} throws ("${c.message.slice(0, 120)}")${c.where ? ` at ${c.where}` : ""}, likely reading a value that is missing for this item or state.`,
  "page.crash": () => "The page's renderer crashed on this step: a runaway loop, unbounded memory or a native crash in a page script.",
  "net.5xx": (c) => `The server handler for ${c.request || "the request"} fails on what this step sent; its input validation or error handling is the first place to look.`,
  "net.4xx": (c) => `The page sends a request the server rejects (${c.request || "see the network evidence"}): a wrong URL, method or payload.`,
  "net.failed": (c) => `A request on this step never got a response (${c.request || "see the network evidence"}): a wrong host or port, or a request blocked by the browser.`,
  "control.dead": (c) => `${c.label || "The control"} has no working handler: clicking it changed nothing on the page, in the URL or on the network.`,
  "form.accepts-invalid": () => "The form submits without validating the field that was given an invalid value (no constraint in the markup and no check in the submit handler).",
  "form.duplicate-submit": () => "The submit handler sends a second request while the first is pending: the button is not disabled and the request is not deduplicated.",
  "form.silent-failure": () => "The submit fails on the server but the page shows nothing: the error branch of the submit handler does not update the UI.",
  "form.unescaped-reflection": () => "User input is written into the page as HTML (innerHTML or an unescaped template) instead of as text.",
  "nav.404": (c) => `A link or route on this step points to a page that does not exist${c.label ? ` (${c.label})` : ""}.`,
  "nav.back-broken": () => "The page does not rebuild its state on history navigation (Back): state is kept only in memory or the route has no handler for returning.",
  "nav.blank": () => "The route renders nothing: a render error swallowed by the framework or a missing route component.",
  "nav.stuck-loading": () => "A loading state is never cleared: the data request for this view never resolves, or its empty or error case is not handled.",
  "nav.mission-stuck": () => "A user could not complete this goal from what the screens offer: a missing or hidden control, or a step that leads nowhere.",
  "layout.overflow-x": () => "An element is wider than the window at this size: a fixed width or long unbreakable text without wrapping or a max-width.",
  "layout.broken-image": () => "An image's source does not load: a wrong path or a missing file.",
  "layout.clipped-text": () => "Text is cut off by a fixed height or overflow: hidden on its container.",
  "layout.overlap": () => "Two elements are drawn on top of each other: absolute positioning or a negative margin without room reserved.",
  "a11y.violation": () => "A control has no accessible name or another accessibility rule fails: add visible text, aria-label or the missing attribute.",
  "soak.dom": () => "Something added on each open is not removed on close: nodes or listeners accumulate across repetitions.",
  "soak.listeners": () => "Event listeners are added on each open and never removed.",
};

/**
 * Add suspects and a hypothesis to each finding (in place). Suspects are marked as suspects,
 * the hypothesis as a guess; neither changes the finding's status.
 */
export function attachBriefs(findings: Finding[], ctx: { projectRoot: string; steps: StepLog; signals: Signal[] }): void {
  const index = new SourceIndex(ctx.projectRoot);
  for (const f of findings) {
    const signals = ctx.signals.filter((s) => f.signalIds.includes(s.id));
    const data = (f.repro?.check?.data ?? signals[0]?.data ?? null) as { stack?: string; url?: string; method?: string; status?: number } | null;
    const step = ctx.steps.get(f.stepIds[0] ?? "");
    const label = step ? labelText(step.action.label) : "";
    const suspects: NonNullable<Finding["suspects"]> = [];
    const add = (file: string, line: number | undefined, why: string) => {
      if (suspects.length < 5 && !suspects.some((s) => s.file === file)) suspects.push({ file, ...(line ? { line } : {}), why });
    };
    const stack = data?.stack ?? signals.map((s) => (s.data as { stack?: string } | null)?.stack).find(Boolean) ?? "";
    let where = "";
    for (const fr of stackFrames(stack)) {
      const file = index.fileFor(fr.path);
      if (!file) continue;
      where ||= `${file}:${fr.line}`;
      add(file, fr.line, "a frame of the error's stack (line as served by the dev server)");
    }
    if (label) for (const hit of index.find(label, 3)) add(hit.file, hit.line, `contains the control's label "${label}"`);
    let request = "";
    if (data?.url) {
      try {
        const u = new URL(data.url);
        request = `${data.method ?? ""} ${u.pathname}`.trim();
        // The path without ids: "/api/cart/items/3" → "/api/cart/items".
        const route = u.pathname.replace(/\/\d+(?=\/|$)/g, "").replace(/\/$/, "");
        if (route.length > 3) for (const hit of index.find(route, 2)) add(hit.file, hit.line, `handles or calls ${route}`);
      } catch { /* not a URL */ }
    }
    if (suspects.length) f.suspects = suspects;
    const detector = f.detectors.find((d) => HYPOTHESES[d]) ?? "";
    const message = signals.find((s) => s.detector === detector)?.message.replace(/^Uncaught exception:\s*/, "") ?? f.actual;
    if (detector) f.hypothesis = HYPOTHESES[detector]!({ label: label ? `"${label}"` : "", message, where, request });
  }
}
