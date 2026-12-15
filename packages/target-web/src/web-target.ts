/**
 * The web Target (PRD 7.1, 8.2). Owns Chromium, observation, action enumeration and
 * performance. The engine sees only the generic Target interface.
 */

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import {
  capSnapshot,
  fingerprint,
  type Action,
  type Observation,
  type RunEvent,
  type Signal,
  type Surface,
  type Target,
  type TargetConfig,
  type WebActionPayload,
  type WebSurfacePayload,
} from "@gremlin/core";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { enumerateActions, type EnumerateOptions } from "./actions.js";
import { DetectorHost } from "./detectors.js";
import { collectDomFacts, type DomFacts } from "./domfacts.js";
import { recipeToCode, resolveLocator } from "./locator.js";
import { SETTLE_INIT_SCRIPT, SETTLE_RULES, type SettleState } from "./settle.js";

export interface WebTargetOptions {
  /** Receives every event the target wants on the run log */
  emit(event: Record<string, unknown> & { type: string }): void;
  /** Run folder, for video, trace and per-step screenshots */
  storeDir: string;
  /** Persist a surface snapshot file (wired to the run store by the engine) */
  writeSurface(id: string, text: string): void;
}

export class WebTarget implements Target {
  readonly kind = "web" as const;
  private opts: WebTargetOptions;
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private detectors = new DetectorHost();
  private config: TargetConfig | null = null;
  private startUrl = "";
  private startAt = Date.now();

  private byFingerprint = new Map<string, string>();
  private factsBySurface = new Map<string, DomFacts>();
  private currentSurfaceId = "";
  private lastUrl = "";
  private lastDomNodes = -1;
  private lastTextLength = -1;
  private axeInjected = false;
  private a11yChecked = new Set<string>();
  private cdp: import("playwright").CDPSession | null = null;

  constructor(opts: WebTargetOptions) {
    this.opts = opts;
  }

  private log(message: string): void {
    this.opts.emit({ type: "log", level: "info", message });
  }

  async open(config: TargetConfig): Promise<void> {
    this.config = config;
    this.startUrl = config.url;
    this.startAt = Date.now();
    this.detectors.setOrigins(config.allowedOrigins);

    this.browser = await chromium.launch({ headless: !config.headed });
    this.context = await this.browser.newContext({
      viewport: { width: 1280, height: 800 },
      recordVideo: { dir: path.join(this.opts.storeDir, "video"), size: { width: 1280, height: 800 } },
      ignoreHTTPSErrors: true,
      ...(config.authFile ? { storageState: config.authFile } : {}),
    });
    await this.context.addInitScript(SETTLE_INIT_SCRIPT);
    await this.context.tracing.start({ screenshots: true, snapshots: true, sources: false });

    this.page = await this.context.newPage();
    this.detectors.attach(this.page, (m) => this.log(m));

    // New tabs are captured and closed after observation (PRD 7.1).
    this.context.on("page", (page) => {
      void this.handleNewTab(page);
    });

    await this.page.goto(config.url, { waitUntil: "load", timeout: 30_000 });
    await this.settle();
  }

  private async handleNewTab(page: Page): Promise<void> {
    this.log("A new tab opened; it was observed and closed");
    try {
      await page.waitForLoadState("load", { timeout: 5000 });
      await page.close();
    } catch {
      /* ignore */
    }
  }

  private async settle(): Promise<{ settleMs: number; capped: boolean; state: SettleState }> {
    const page = this.page!;
    const t0 = Date.now();
    // Give handlers a moment to start the request the action caused, so a fetch that
    // begins a few milliseconds later is not mistaken for a quiet page.
    await page.waitForTimeout(60);
    let state: SettleState = {
      inflight: 0,
      sinceMutationMs: 999,
      longTaskTotalMs: 0,
      layoutShift: 0,
      interactions: [],
      domNodes: 0,
      textLength: 0,
    };
    let quietSince = 0;
    for (;;) {
      const elapsed = Date.now() - t0;
      if (elapsed >= SETTLE_RULES.capMs) {
        return { settleMs: elapsed, capped: true, state };
      }
      try {
        const raw = (await page.evaluate(() => {
          const g = window as unknown as { __gremlinSettleState?: () => SettleState };
          return g.__gremlinSettleState ? g.__gremlinSettleState() : null;
        })) as SettleState | null;
        if (!raw) throw new Error("settle state unavailable");
        state = raw;
      } catch {
        await page.waitForTimeout(SETTLE_RULES.pollMs);
        continue;
      }
      const now = Date.now();
      if (state.inflight > 0) {
        quietSince = 0;
      } else if (quietSince === 0) {
        quietSince = now;
      }
      const quietRequests = quietSince > 0 && now - quietSince >= SETTLE_RULES.quietRequestsMs;
      if (quietRequests && state.sinceMutationMs >= SETTLE_RULES.quietDomMs) {
        return { settleMs: Date.now() - t0, capped: false, state };
      }
      await page.waitForTimeout(SETTLE_RULES.pollMs);
    }
  }

  async observe(): Promise<Surface> {
    const page = this.page!;
    const facts = await collectDomFacts(page);
    let snapshotText: string;
    try {
      snapshotText = await page.locator("body").ariaSnapshot();
    } catch {
      snapshotText = "(aria snapshot unavailable)";
    }
    const capped = capSnapshot(snapshotText, 6000);

    const entries = facts.elements
      .filter((e) => e.role === "heading" || e.role === "listitem" || !["generic", "option"].includes(e.role))
      .map((e) => ({ role: e.role, name: e.name }));
    const flags = [facts.hasDialog ? "dialog" : "", facts.hasMenu ? "menu" : ""].filter(Boolean);
    const fp = fingerprint({ url: facts.url, entries, flags });

    let surfaceId = this.byFingerprint.get(fp);
    if (!surfaceId) {
      surfaceId = `s${this.byFingerprint.size + 1}`;
      this.byFingerprint.set(fp, surfaceId);
      this.factsBySurface.set(surfaceId, facts);
      this.opts.writeSurface(surfaceId, capped);
      this.opts.emit({
        type: "surface.discovered",
        surfaceId,
        fingerprint: fp,
        url: facts.url,
        depth: -1,
        summary: capped.slice(0, 400),
      });
    }
    this.currentSurfaceId = surfaceId;
    return {
      id: surfaceId,
      fingerprint: fp,
      summary: capped,
      payload: {
        url: facts.url,
        title: facts.title,
        hasDialog: facts.hasDialog,
        hasMenu: facts.hasMenu,
      } satisfies WebSurfacePayload,
    };
  }

  async actions(surface: Surface): Promise<Action[]> {
    const facts = this.factsBySurface.get(surface.id) ?? (await collectDomFacts(this.page!));
    this.factsBySurface.set(surface.id, facts);
    const cfg = this.config!;
    const opts: EnumerateOptions = {
      allowedOrigins: cfg.allowedOrigins,
      allowDestructive: cfg.allowDestructive,
      cap: cfg.perSurfaceActionCap,
      hasDialog: facts.hasDialog,
    };
    return enumerateActions(facts, opts);
  }

  async perform(action: Action, stepId = `st_${randomUUID().slice(0, 8)}`): Promise<Observation> {
    const page = this.page!;
    const beforeSurfaceId = this.currentSurfaceId;
    this.detectors.beginStep(stepId);

    const stepDir = path.join(this.opts.storeDir, "steps", stepId);
    fs.mkdirSync(stepDir, { recursive: true });
    await page.screenshot({ path: path.join(stepDir, "before.png") });
    await page.evaluate(() => {
      const g = window as unknown as { __gremlinResetStep?: () => void };
      g.__gremlinResetStep?.();
    });

    const payload = action.payload as WebActionPayload;
    const t0 = Date.now();
    let actError: string | null = null;
    try {
      await this.dispatch(action, payload);
    } catch (err) {
      actError = err instanceof Error ? err.message : String(err);
      this.detectors.push(
        "control.timeout",
        "dead-control",
        0.5,
        `The action "${action.label}" did not complete: ${actError.slice(0, 160)}`,
        { action: action.id, error: actError.slice(0, 400) },
      );
    }

    const { settleMs, capped, state } = await this.settle();
    await page.screenshot({ path: path.join(stepDir, "after.png") });

    if (state.textLength < 40 && !state.inflight) {
      this.detectors.push("nav.blank", "navigation", 0.7, "The page has almost no content after settling", {
        textLength: state.textLength,
      });
    }
    if (capped) {
      this.detectors.push("nav.stuck-loading", "navigation", 0.6, "The page never settled; still loading after 5s", {
        inflight: state.inflight,
      });
    }

    // Detectors that need the settled state and the DOM facts.
    const afterFacts = await collectDomFacts(page);
    const interactionMs = state.interactions.length ? Math.max(...state.interactions.map((i) => i.duration)) : null;

    if (interactionMs != null && interactionMs > 200) {
      const high = interactionMs > 500;
      this.detectors.push(
        "perf.slow-interaction",
        "performance",
        high ? 0.7 : 0.4,
        `The page took ${interactionMs} ms to respond to the input${high ? " (very slow)" : ""}`,
        { interactionMs },
      );
    }
    if (state.longTaskTotalMs > 300) {
      this.detectors.push("perf.long-task", "performance", 0.4, `Main thread busy for ${state.longTaskTotalMs} ms in one step`, {
        longTaskTotalMs: state.longTaskTotalMs,
      });
    }
    if (afterFacts.overflowX) {
      this.detectors.push("layout.overflow-x", "layout", 0.5, "The page scrolls sideways; content is wider than the window", {
        viewport: `${page.viewportSize()?.width}x${page.viewportSize()?.height}`,
      });
    }
    if (afterFacts.brokenImages > 0) {
      this.detectors.push("layout.broken-image", "layout", 0.3, `${afterFacts.brokenImages} image(s) failed to load`, {
        brokenImages: afterFacts.brokenImages,
      });
    }
    if (state.invalidSubmit) {
      this.detectors.push("form.accepts-invalid", "form", 0.5, "The form was submitted while a field was invalid", {
        action: action.label,
      });
    }
    try {
      const reflected = await page.evaluate(() => document.querySelectorAll("[data-gremlin-marker]").length);
      if (reflected > 0) {
        this.detectors.push("form.unescaped-reflection", "form", 0.8, "Text typed into the app was rendered as HTML instead of text", {
          elements: reflected,
        });
      }
    } catch {
      /* page may be navigating */
    }
    this.detectors.checkDuplicateWrites();

    // Dead control: an enabled clickable produced no change at all. Links are excluded:
    // clicking a link to the page you are already on is navigation, not a dead control.
    const clickRole = (action.payload as { elementRole?: string }).elementRole;
    if (action.kind === "click" && !actError && (clickRole === "button" || clickRole === "switch" || clickRole === "checkbox" || clickRole === "tab" || clickRole === "menuitem")) {
      // A submit button whose form fails native constraint validation is not a dead
      // control: the browser blocked submission on purpose and showed a validation hint.
      let blockedByValidation = false;
      if (payload.locator) {
        try {
          // Short timeout: after a click the element may be gone (dialog closed, navigated),
          // and the default 30 s wait here would stall every such step.
          blockedByValidation = await resolveLocator(page, payload.locator)
            .evaluate(
              (el) => {
                const button = el as HTMLButtonElement;
                return Boolean(button.form && typeof button.form.checkValidity === "function" && !button.form.checkValidity());
              },
              undefined,
              { timeout: 500 },
            )
            .catch(() => false);
        } catch {
          /* element gone or not a form control */
        }
      }
      const urlNow = page.url();
      const beforeText = this.lastTextLength ?? -1;
      const beforeDom = this.lastDomNodes ?? -1;
      const noChange =
        !blockedByValidation &&
        urlNow === this.lastUrl &&
        state.domNodes === beforeDom &&
        state.textLength === beforeText &&
        state.inflight === 0 &&
        this.detectors.pendingCount === 0;
      if (noChange && settleMs < 1200) {
        this.detectors.push("control.dead", "dead-control", 0.3, `Clicking "${action.label.replace(/^Click "|"$/g, "")}" did nothing`, {
          action: action.label,
        });
      }
    }
    this.lastUrl = page.url();
    this.lastDomNodes = state.domNodes;
    this.lastTextLength = state.textLength;

    // Loading indicators that persist after settling (B13-style).
    try {
      const stuck = await page.evaluate(() => {
        const candidates = Array.from(document.querySelectorAll('[role="status"], [aria-busy="true"], .spinner, .loading'));
        return candidates.filter((el) => {
          const r = el.getBoundingClientRect();
          const st = getComputedStyle(el);
          return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
        }).length;
      });
      if (stuck > 0 && !capped) {
        this.detectors.push("nav.stuck-loading", "navigation", 0.6, "A loading indicator is still on screen after the page settled", {
          indicators: stuck,
        });
      }
    } catch {
      /* ignore */
    }

    // Observe first so axe checks the screen the step landed on, and run it before the
    // drain so accessibility signals belong to this step's observation (not just events).
    const after = await this.observe();
    await this.runA11yChecks();

    const signals: Signal[] = this.detectors.drain(Date.now() - this.startAt);
    for (const s of signals) this.opts.emit({ type: "signal.raised", signal: s });

    return {
      stepId,
      before: beforeSurfaceId,
      after: after.id,
      durationMs: Date.now() - t0,
      settleMs,
      settleCapped: capped,
      signals,
      evidence: [
        { kind: "screenshot", path: path.join("steps", stepId, "before.png"), note: "before" },
        { kind: "screenshot", path: path.join("steps", stepId, "after.png"), note: "after" },
      ],
      interactionMs,
      actionError: actError ?? undefined,
    };
  }

  private async dispatch(action: Action, payload: WebActionPayload): Promise<void> {
    const page = this.page!;
    switch (action.kind) {
      case "click": {
        if (payload.href) return; // external: recorded, never followed
        const loc = resolveLocator(page, payload.locator);
        if (payload.doubleClick) {
          // Chaos double-submit: a real double-click fires two click events back to back.
          await loc.dblclick({ timeout: 5000 });
          return;
        }
        await loc.click({ timeout: 5000 });
        return;
      }
      case "fill": {
        const loc = resolveLocator(page, payload.locator);
        await loc.fill(payload.value ?? "", { timeout: 5000 });
        return;
      }
      case "select": {
        if (payload.option == null) return;
        const loc = resolveLocator(page, payload.locator);
        try {
          await loc.selectOption(payload.option, { timeout: 5000 });
        } catch {
          // Stored options may be labels when the value attribute is empty.
          await loc.selectOption({ label: payload.option }, { timeout: 5000 });
        }
        return;
      }
      case "press": {
        await page.keyboard.press(payload.key ?? "Escape");
        return;
      }
      case "navigate": {
        if (payload.key === "reload") {
          const vp = (payload as { viewport?: { width: number; height: number } }).viewport;
          if (vp) await page.setViewportSize(vp);
          await page.reload({ waitUntil: "load", timeout: 15_000 });
        }
        return;
      }
    }
  }

  async reset(): Promise<void> {
    const page = this.page!;
    await page.goto(this.startUrl, { waitUntil: "load", timeout: 30_000 });
    await this.settle();
    await this.observe();
  }

  /** Human-readable recipe for reports and generated repro scripts. */
  describeAction(action: Action): string {
    const payload = action.payload as WebActionPayload;
    return `${action.label} [${recipeToCode(payload.locator)}]`;
  }

  async close(): Promise<void> {
    try {
      if (this.context) {
        await this.context.tracing.stop({ path: path.join(this.opts.storeDir, "trace", "trace.zip") });
        await this.context.close();
      }
      await this.browser?.close();
    } catch {
      /* closing a crashed browser is fine */
    }
  }

  factsFor(surfaceId: string): DomFacts | undefined {
    return this.factsBySurface.get(surfaceId);
  }

  // -------------------------------------------------------------------------
  // Capabilities used by soak and chaos modes. Optional on the Target interface.
  // -------------------------------------------------------------------------

  currentUrl(): string {
    return this.page?.url() ?? "";
  }

  async setViewport(width: number, height: number): Promise<void> {
    await this.page!.setViewportSize({ width, height });
    await this.settle();
  }

  async goBack(): Promise<boolean> {
    const res = await this.page!.goBack({ waitUntil: "load", timeout: 15_000 }).catch(() => null);
    await this.settle();
    return Boolean(res);
  }

  async setOffline(offline: boolean): Promise<void> {
    const page = this.page!;
    if (!this.cdp) this.cdp = await this.context!.newCDPSession(page);
    await this.cdp.send("Network.enable");
    await this.cdp.send("Network.emulateNetworkConditions", {
      offline,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
  }

  async setCPUThrottle(rate: number): Promise<void> {
    const page = this.page!;
    if (!this.cdp) this.cdp = await this.context!.newCDPSession(page);
    await this.cdp.send("Emulation.setCPUThrottlingRate", { rate });
  }

  /** Heap, DOM nodes, listeners and layout count, after a forced GC (PRD 9.8). */
  async sampleMetrics(): Promise<Record<string, number>> {
    const page = this.page!;
    if (!this.cdp) this.cdp = await this.context!.newCDPSession(page);
    try {
      await this.cdp.send("Performance.enable");
      await this.cdp.send("HeapProfiler.enable");
      // Collect garbage first (a few ms) so detached-but-unreachable DOM nodes and their
      // listeners are not mistaken for a leak. Real leaks stay reachable and still count.
      await this.cdp.send("HeapProfiler.collectGarbage");
    } catch {
      /* metrics may be unavailable mid-navigation */
    }
    let metrics: { name: string; value: number }[] = [];
    try {
      const result = await Promise.race([
        this.cdp.send("Performance.getMetrics").then((r) => r as { metrics: { name: string; value: number }[] }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000)),
      ]);
      if (result) metrics = result.metrics;
    } catch {
      /* ignore */
    }
    const pick = (name: string) => metrics.find((m) => m.name === name)?.value ?? 0;
    const domNodes = metrics.length ? pick("Nodes") : await page.evaluate(() => document.querySelectorAll("*").length).catch(() => 0);
    return {
      heapMB: Number((pick("JSHeapUsedSize") / 1048576).toFixed(2)),
      domNodes,
      listeners: pick("JSEventListeners"),
      layoutCount: pick("LayoutCount"),
    };
  }

  /** axe-core, serious and critical rules only, once per surface (PRD 10). */
  private async runA11yChecks(): Promise<void> {
    const page = this.page!;
    const surface = this.currentSurfaceId;
    if (this.a11yChecked.has(surface)) return;
    this.a11yChecked.add(surface);
    try {
      if (!this.axeInjected) {
        const source = readAxeSource();
        if (!source) return;
        await page.addScriptTag({ content: source });
        this.axeInjected = true;
      }
      const violations = (await page.evaluate(async () => {
        const axe = (window as unknown as { axe?: { run: (ctx: Document, opts: unknown) => Promise<{ violations: unknown[] }> } }).axe;
        if (!axe) return [];
        const result = await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] } });
        return result.violations.map((v) => {
          const violation = v as { id: string; impact: string | null; help: string; nodes: { html: string }[] };
          return { id: violation.id, impact: violation.impact, help: violation.help, sample: violation.nodes[0]?.html?.slice(0, 160) ?? "" };
        });
      })) as { id: string; impact: string | null; help: string; sample: string }[];
      for (const v of violations) {
        if (v.impact !== "serious" && v.impact !== "critical") continue;
        this.detectors.push(
          "a11y.violation",
          "accessibility",
          v.impact === "critical" ? 0.5 : 0.3,
          `Accessibility (${v.impact}): ${v.help} — ${v.sample}`,
          v,
        );
      }
      // axe accepts a symbol-only label like "★" as a name; a control with no letters,
      // digits, aria-label, title or alt text is still unusable with a screen reader.
      const iconOnly = (await page.evaluate(() => {
        const els = Array.from(document.querySelectorAll('button, a[href], [role="button"], [role="link"]'));
        const bad: { sample: string }[] = [];
        for (const el of els) {
          const html = el as HTMLElement;
          const r = html.getBoundingClientRect();
          const st = getComputedStyle(html);
          if (!r.width || !r.height || st.visibility === "hidden" || st.display === "none") continue;
          if ((html.getAttribute("aria-label") || "").trim() || (html.getAttribute("aria-labelledby") || "").trim() || (html.getAttribute("title") || "").trim()) continue;
          const text = (html.innerText || html.textContent || "").trim();
          if (/[\p{L}\p{N}]/u.test(text)) continue;
          if (html.querySelector("img[alt]:not([alt='']), svg title")) continue;
          bad.push({ sample: html.outerHTML.slice(0, 160) });
        }
        return bad;
      })) as { sample: string }[];
      for (const b of iconOnly) {
        this.detectors.push(
          "a11y.violation",
          "accessibility",
          0.3,
          `Accessibility (serious): Control has no accessible name — ${b.sample}`,
          { id: "button-name", impact: "serious", sample: b.sample },
        );
      }
    } catch {
      /* axe failed on this page; carry on */
    }
  }
}

/** axe-core ships a browser build we can inject as a script. */
function readAxeSource(): string | null {
  try {
    const require = createRequire(import.meta.url);
    const axePath = require.resolve("axe-core/axe.min.js");
    return fs.readFileSync(axePath, "utf8");
  } catch {
    return null;
  }
}

/** Creates the web target. Kept as a function so the engine stays decoupled. */
export function createWebTarget(opts: WebTargetOptions): WebTarget {
  return new WebTarget(opts);
}
