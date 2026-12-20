/**
 * The web Target (PRD 7.1, 8.2). Owns Chromium, observation, action enumeration and
 * performance. The engine sees only the generic Target interface.
 */

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import {
  privateValueOf,
  capSnapshot,
  fingerprint,
  normalizeUrl,
  PathTemplates,
  redact,
  redactDeep,
  type Action,
  type Observation,
  type Signal,
  type Surface,
  type Target,
  type TargetConfig,
  type WebActionPayload,
  type WebSurfacePayload,
  type DesignBox,
  type DesignTokens,
  type DesignFactKind,
  type DesignFacts,
  type ComponentSamples,
  type ReproScripts,
  type SkeletonEntry,
} from "@gremlin/core";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { enumerateActions, skippedActions, type EnumerateOptions } from "./actions.js";
import { inspectLayout } from "./layout.js";
import { SelfChange, countNames, readTransient } from "./motion.js";
import { measureDesign, settleForDesign, drawOverlay, clearOverlay, DEV_TOOLS_SELECTOR } from "./design.js";
import { sampleComponents } from "./components.js";
import { decodePng, readInk } from "./pixels.js";
import { Recording, publicUrl } from "./evidence.js";
import { scriptsFor, webScripts } from "./repro.js";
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
  /**
   * Live view: receives the main page as a stream of JPEG frames (base64) while the run
   * goes on, from Chromium's screencast. Frames are shown live and never stored.
   */
  onFrame?(jpegBase64: string): void;
}


/** The click target is under another element; nothing was clicked. */
export class CoveredError extends Error {}

export class WebTarget implements Target {
  /** Repro script generators; a run that signed in gets replays that sign in the same way. */
  get scripts(): ReproScripts {
    return this.config ? scriptsFor({ loginFile: this.config.loginFile, authFile: this.config.authFile }) : webScripts;
  }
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
  private recording = new Recording();
  private skipped = new Set<string>();
  private a11yChecked = new Set<string>();
  /** Controls (route and label) whose click changed the page: clicking one again may rightly
   *  change nothing (a preset already applied, a sample already loaded). */
  private workedControls = new Set<string>();
  private cdp: import("playwright").CDPSession | null = null;
  /** Full (uncapped, redacted) snapshot and URL from the last observe, for the checker */
  private lastFullSnapshot = "";
  private templates = new PathTemplates();
  private lastFullUrl = "";
  /** Parts of a page that change while Gremlin does nothing (motion.ts) */
  private selfChange = new SelfChange();
  /** canvas, video: seen on some page while observing */
  private mediaSeen = new Set<string>();
  private selfChangeLogged = new Set<string>();
  private lastEntryNames = new Map<string, number>();
  /** True from an observe until anything acts on the page: a second look then sees only the page itself */
  private quietSinceObserve = false;
  /** What each screen was told apart by, so a screen can be matched again once its moving parts are known */
  private shapes = new Map<string, { route: string; url: string; entries: SkeletonEntry[]; flags: string[]; pathTemplate?: string }>();
  /** Short-lived signals already seen to persist on a route, raised without a second look */
  private stableSignals = new Set<string>();
  private motion: "reduce" | "no-preference" = "reduce";

  constructor(opts: WebTargetOptions) {
    this.opts = opts;
  }

  private log(message: string): void {
    this.opts.emit({ type: "log", level: "info", message: redact(message) });
  }

  private skip(label: string, reason: string): void {
    const key = reason + "/" + label;
    if (this.skipped.has(key)) return;
    this.skipped.add(key);
    this.opts.emit({ type: "action.skipped", label: redact(label), reason });
  }

  private watchDownloads(page: Page): void {
    page.on("download", (download) => {
      this.skip("Download from " + publicUrl(download.url()), "download cancelled");
      void download.cancel().catch(() => undefined);
    });
  }

  async open(config: TargetConfig): Promise<void> {
    this.config = config;
    this.startUrl = config.url;
    this.startAt = Date.now();
    this.detectors.setOrigins(config.allowedOrigins);

    this.browser = await chromium.launch({ headless: !config.headed });
    this.context = await this.browser.newContext({
      viewport: { width: 1280, height: 800 },
      acceptDownloads: false,
      serviceWorkers: "block",
      // A person's browser lets a page write to the clipboard after a click; headless Chromium
      // refuses unless granted, and a working copy button then looks dead (seen live, 18 Dec).
      permissions: ["clipboard-read", "clipboard-write"],
      ...(!config.authFile && !config.loginFile ? {
        recordVideo: { dir: path.join(this.opts.storeDir, "video"), size: { width: 1280, height: 800 } },
      } : {}),
      ignoreHTTPSErrors: true,
      ...(config.authFile ? { storageState: config.authFile } : {}),
      // Carousels, tickers and intro animations hold still, so a screen looks the same twice
      // (decision, 19 Dec 2026). The design review switches to real motion (ensureMotion).
      reducedMotion: "reduce",
    });
    await this.context.addInitScript(SETTLE_INIT_SCRIPT);
    // Keep call timings but exclude raw network payloads and unmasked page snapshots.
    this.recording.sensitive = Boolean(config.authFile || config.loginFile);
    if (!this.recording.sensitive) {
      await this.context.tracing.start({ screenshots: false, snapshots: false, sources: false });
    }
    // Context routes also see the first request of a popup.
    await this.context.route("**/*", async (route, request) => {
      if (request.isNavigationRequest() && !config.allowedOrigins.includes(new URL(request.url()).origin)) {
        this.skip("Navigate to " + publicUrl(request.url()), "leaves the allowed origins");
        await route.abort("blockedbyclient");
        return;
      }
      await route.continue();
    });

    this.page = await this.context.newPage();
    this.recording.watch(this.page);
    this.watchDownloads(this.page);
    // Playwright route callbacks only see the first hop of a redirect chain.
    const cdp = await this.context.newCDPSession(this.page);
    this.cdp = cdp;
    cdp.on("Fetch.requestPaused", ({ requestId, request }) => {
      if (!config.allowedOrigins.includes(new URL(request.url).origin)) {
        this.skip("Navigate to " + publicUrl(request.url), "leaves the allowed origins");
        void cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }).catch(() => undefined);
      } else {
        void cdp.send("Fetch.continueRequest", { requestId }).catch(() => undefined);
      }
    });
    await cdp.send("Fetch.enable", { patterns: [{ resourceType: "Document" }] });
    if (this.opts.onFrame) {
      const onFrame = this.opts.onFrame;
      // Chromium sends a frame when the page repaints and waits for an ack before more
      // than maxFramesInFlight are outstanding, so a slow viewer slows frames, not the run.
      cdp.on("Page.screencastFrame", ({ data, sessionId }) => {
        onFrame(data);
        void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => undefined);
      });
      await cdp
        .send("Page.startScreencast", { format: "jpeg", quality: 70, maxWidth: 1280, maxHeight: 800, everyNthFrame: 1 })
        .catch(() => this.log("Live view unavailable for this browser"));
    }
    this.detectors.attach(this.page, (m) => this.log(m));

    // New tabs are captured and closed after observation (PRD 7.1).
    this.context.on("page", (page) => {
      this.watchDownloads(page);
      void this.handleNewTab(page);
    });

    await this.page.goto(config.url, { waitUntil: "load", timeout: 30_000 });
    if (config.loginFile) {
      // Let the app finish its own redirects first: an app that sends a signed-out visitor to its
      // login page would otherwise interrupt the module's own navigation (marketing-os, 19 Dec).
      await this.page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
      // Trusted, user-supplied CLI fixture. Never evaluate page-provided scripts
      // or save its output. A fixture can put private data in an exception.
      const filename = path.resolve(config.loginFile);
      if (!/\.(?:c|m)?js$/i.test(filename) || !fs.statSync(filename, { throwIfNoEntry: false })?.isFile()) {
        throw new Error("The setup module must be a local .js, .mjs or .cjs file.");
      }
      try {
        const fixture = await import(pathToFileURL(filename).href);
        if (typeof fixture.default !== "function") throw new Error();
        await fixture.default(this.page);
      } catch {
        throw new Error("Page setup failed. Check the supplied module and its default export.");
      }
    }
    await this.settle();
  }

  private async handleNewTab(page: Page): Promise<void> {
    try {
      await page.waitForLoadState("load", { timeout: 5000 });
    } catch {
      /* ignore */
    } finally {
      this.log("Closing new tab at " + publicUrl(page.url()));
      await page.close().catch(() => undefined);
      await page.video()?.delete().catch(() => undefined);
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
    const facts = redactDeep(await collectDomFacts(page));
    for (const m of facts.media ?? []) this.mediaSeen.add(m);
    let snapshotText: string;
    try {
      snapshotText = await page.locator("body").ariaSnapshot({ timeout: 1000 });
    } catch {
      snapshotText = "(aria snapshot unavailable)";
    }
    if (facts.elements.some((element) => element.inputType === "password")) this.recording.sensitive = true;
    this.recording.check(snapshotText);
    const fullSnapshot = redact(snapshotText);
    // Learn URL templates from the links on screen, so instances of one page type
    // (/product/:slug) are one surface (PRD 9.2).
    for (const e of facts.elements) if (e.href) this.templates.observe(e.href, facts.url);
    // A second look at the same address with nothing done in between (a wait, a recheck):
    // whatever changed, changed on its own.
    const entries = facts.elements
      .filter((e) => !e.inLive && !e.hidden)
      .filter((e) => e.role === "heading" || e.role === "listitem" || !["generic", "option"].includes(e.role))
      .map((e) => ({ role: e.role, name: e.name }));
    const entryNames = countNames(entries.map((e) => e.name));
    if (this.quietSinceObserve && facts.url === this.lastFullUrl) {
      this.learnSelfChange(facts.url, this.lastFullSnapshot, fullSnapshot, [this.lastEntryNames, entryNames]);
    }
    this.lastFullSnapshot = fullSnapshot;
    this.lastFullUrl = facts.url;
    this.lastEntryNames = entryNames;
    const capped = redact(capSnapshot(snapshotText, 6000));

    const flags = [facts.hasDialog ? "dialog" : "", facts.hasMenu ? "menu" : ""].filter(Boolean);
    const pathTemplate = this.templates.isTemplated(facts.url) ? this.templates.templateOf(facts.url) : undefined;
    const shape = { route: this.routeOf(facts.url), url: facts.url, entries, flags, pathTemplate };
    const fp = this.fingerprintOf(shape);

    let surfaceId = this.byFingerprint.get(fp) ?? this.sameScreen(shape.route, fp);
    if (surfaceId) {
      this.byFingerprint.set(fp, surfaceId);
      // The screen as it is now: its actions come from these facts, not the first look's.
      this.factsBySurface.set(surfaceId, facts);
    }
    if (!surfaceId) {
      surfaceId = `s${this.shapes.size + 1}`;
      this.byFingerprint.set(fp, surfaceId);
      this.shapes.set(surfaceId, shape);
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
    this.quietSinceObserve = true;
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

  /** The address a fingerprint keys on: origin, path or learned template, kept query. */
  private routeOf(url: string): string {
    const u = normalizeUrl(url);
    const template = this.templates.isTemplated(url) ? this.templates.templateOf(url) : undefined;
    return `${u.origin}${template ?? u.path}${u.query ? `?${u.query}` : ""}`;
  }

  /** A screen's fingerprint, without the parts of its page that change on their own. */
  private fingerprintOf(s: { route: string; url: string; entries: SkeletonEntry[]; flags: string[]; pathTemplate?: string }): string {
    const entries = this.selfChange.has(s.route) ? s.entries.filter((e) => !this.selfChange.changes(s.route, e.name)) : s.entries;
    return fingerprint({ url: s.url, entries, flags: s.flags, pathTemplate: s.pathTemplate });
  }

  /** A screen seen before at this route that, once its moving parts are left out, is this one. */
  private sameScreen(route: string, fp: string): string | undefined {
    if (!this.selfChange.has(route)) return undefined;
    for (const [id, shape] of this.shapes) if (shape.route === route && this.fingerprintOf(shape) === fp) return id;
    return undefined;
  }

  private learnSelfChange(url: string, before: string, after: string, entries?: [Map<string, number>, Map<string, number>]): void {
    const route = this.routeOf(url);
    // The snapshot, and the elements screens are told apart by: the page can change between
    // reading one and the other, so both are compared.
    const fresh = [...this.selfChange.learn(route, before, after), ...(entries ? this.selfChange.learnCounts(route, entries[0], entries[1]) : [])];
    if (!fresh.length || this.selfChangeLogged.has(route)) return;
    this.selfChangeLogged.add(route);
    const shown = fresh.slice(0, 3).map((n) => `"${n}"`).join(", ") + (fresh.length > 3 ? ` and ${fresh.length - 3} more` : "");
    this.log(`${publicUrl(url)} changes on its own (${shown}); those parts no longer tell its screens apart`);
  }

  /** Something other than a look acted on the page: the next look is not a quiet second look. */
  private touched(): void {
    this.quietSinceObserve = false;
  }

  /** Exploration and replays run with reduced motion; the design review sees real motion. */
  private async ensureMotion(mode: "reduce" | "no-preference"): Promise<boolean> {
    if (this.motion === mode || !this.page) return false;
    this.motion = mode;
    await this.page.emulateMedia({ reducedMotion: mode }).catch(() => undefined);
    return true;
  }

  /** Before the design review measures or shoots: real motion, settled if it just came back. */
  private async realMotion(): Promise<void> {
    this.touched();
    if (await this.ensureMotion("no-preference")) await this.page!.evaluate(settleForDesign, 1500).catch(() => false);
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
      privateFields: cfg.privateFields,
    };
    for (const item of skippedActions(facts, opts)) this.skip(item.label, item.reason);
    return redactDeep(enumerateActions(facts, opts));
  }

  async perform(action: Action, stepId = `st_${randomUUID().slice(0, 8)}`): Promise<Observation> {
    const page = this.page!;
    if (action.risk === "external" || (action.risk === "destructive" && !this.config?.allowDestructive)) {
      throw new Error("Action outside this run's allowed scope");
    }
    const beforeSurfaceId = this.currentSurfaceId;
    const quiet = this.quietSinceObserve;
    this.touched();
    await this.ensureMotion("reduce");
    this.detectors.beginStep(stepId);

    const stepDir = path.join(this.opts.storeDir, "steps", stepId);
    fs.mkdirSync(stepDir, { recursive: true });
    await this.recording.screenshot(page, this.cdp!, path.join(stepDir, "before.png"), stepId);
    const before = await page.evaluate(() => {
      const g = window as unknown as { __gremlinResetStep?: () => void; __gremlinText?: string };
      g.__gremlinResetStep?.();
      g.__gremlinText = document.body?.innerText ?? "";
      const elements = Array.from(document.querySelectorAll("*"));
      return { url: location.href, dom: elements.length, focus: elements.indexOf(document.activeElement!) };
    });

    const payload = action.payload as WebActionPayload;
    // Observable state before the action (PRD v2 §10A.1).
    let beforeSnapshot = "";
    try {
      beforeSnapshot = redact(await page.locator("body").ariaSnapshot({ timeout: 1000 }));
    } catch {
      beforeSnapshot = this.lastFullSnapshot;
    }
    const beforeUrl = redact(page.url());
    // Nothing acted on the page since the last look (the model was choosing this step): what
    // changed in that time changed on its own.
    if (quiet && beforeUrl === this.lastFullUrl) this.learnSelfChange(beforeUrl, this.lastFullSnapshot, beforeSnapshot);
    let targetText: string | undefined;
    if (payload.locator && (action.kind === "click" || action.kind === "fill" || action.kind === "select")) {
      try {
        targetText = await resolveLocator(page, payload.locator).first().evaluate((el) => {
          const box = el.closest('tr, li, article, [role="row"], [role="listitem"], [role="article"]');
          const text = (box?.textContent ?? "").replace(/\s+/g, " ").trim();
          return text ? text.slice(0, 300) : undefined;
        }, undefined, { timeout: 500 });
        if (targetText) targetText = redact(targetText);
      } catch {
        targetText = undefined;
      }
    }
    // Escape is how people close modals: note the open one, to see if Escape closed it.
    const escapePress = action.kind === "press" && (payload.key ?? "Escape") === "Escape";
    const modalBefore = escapePress ? (await collectDomFacts(page).catch(() => null))?.modal ?? null : null;
    const t0 = Date.now();
    let actError: string | null = null;
    try {
      await this.dispatch(action, payload);
    } catch (err) {
      actError = redact(err instanceof Error ? err.message : String(err));
      // A control under another element (a panel, a sticky bar) is not a dead control: a person
      // could not click it either. The step stays recorded; it raises nothing.
      if (!(err instanceof CoveredError) && !/intercepts pointer events/.test(actError)) {
        this.detectors.push(
          "control.timeout",
          "dead-control",
          0.5,
          `The action "${action.label}" did not complete: ${actError.slice(0, 160)}`,
          { action: action.id, error: actError.slice(0, 400) },
        );
      }
    }

    const { settleMs, capped, state } = await this.settle();
    await this.recording.screenshot(page, this.cdp!, path.join(stepDir, "after.png"), stepId);
    const sameText = await page.evaluate(() =>
      (document.body?.innerText ?? "") === (window as unknown as { __gremlinText?: string }).__gremlinText);

    if (capped) {
      this.detectors.push("nav.stuck-loading", "navigation", 0.6, "The page never settled; still loading after 5s", {
        inflight: state.inflight,
      });
    }

    // Detectors that need the settled state and the DOM facts.
    const afterFacts = await collectDomFacts(page);
    if (modalBefore && afterFacts.modal?.css === modalBefore.css && (modalBefore.escHint || modalBefore.kind === "aria")) {
      this.detectors.push(
        "a11y.escape-not-closing",
        "accessibility",
        0.6,
        modalBefore.escHint
          ? "Escape did not close the panel, though the panel says Esc closes it"
          : "Escape did not close the dialog",
        { css: modalBefore.css, kind: modalBefore.kind, escHint: modalBefore.escHint },
      );
    }
    const interactionMs = state.interactions.length ? Math.max(...state.interactions.map((i) => i.duration)) : null;

    // A dev server compiles on demand and ships unminified code: its timings say little about
    // the built app. They are still reported, marked, at a low weight.
    const slow = (interactionMs != null && interactionMs > 200) || state.longTaskTotalMs > 300;
    const dev = slow ? await this.devServer() : null;
    const devNote = dev ? ` (on a ${dev} dev server: re-check on a production build)` : "";
    const devWeight = (w: number) => (dev ? Math.min(w, 0.3) : w);
    if (interactionMs != null && interactionMs > 200) {
      const high = interactionMs > 500;
      this.detectors.push(
        "perf.slow-interaction",
        "performance",
        devWeight(high ? 0.7 : 0.4),
        `The page took ${interactionMs} ms to respond to the input${high ? " (very slow)" : ""}${devNote}`,
        { interactionMs, ...(dev ? { devServer: dev } : {}) },
      );
    }
    if (state.longTaskTotalMs > 300) {
      this.detectors.push("perf.long-task", "performance", devWeight(0.4), `Main thread busy for ${state.longTaskTotalMs} ms in one step${devNote}`, {
        longTaskTotalMs: state.longTaskTotalMs, ...(dev ? { devServer: dev } : {}),
      });
    }
    await this.raiseTransient(page, state, capped, afterFacts.overflowX);
    if (afterFacts.brokenImages > 0) {
      this.detectors.push("layout.broken-image", "layout", 0.3, `${afterFacts.brokenImages} image(s) failed to load`, {
        brokenImages: afterFacts.brokenImages,
      });
    }
    if (state.layoutShift > 0.1) {
      this.detectors.push("perf.layout-shift", "layout", 0.3, "The layout shifted unexpectedly", { layoutShift: state.layoutShift });
    }
    const failed = this.detectors.failedSubmission;
    if (state.submitCount && failed && sameText) {
      this.detectors.push("form.silent-failure", "form", 0.5, "The form submission failed without visible feedback", failed);
    }
    if (state.invalidSubmit && this.detectors.acceptedWrite) {
      const fields = state.invalidFields ?? [];
      // The fields go in the message: it keys the cluster, so empty required fields and a
      // malformed value become separate findings, each replayed from its own trail.
      const which = fields.map((f) => `${f.field} (${f.reason})`).join(", ");
      this.detectors.push("form.accepts-invalid", "form", 0.5, `The form was submitted while a field was invalid${which ? `: ${which}` : ""}`, {
        action: action.label,
        fields,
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
    if (action.kind === "press" && payload.key === "Tab") {
      const focusIssue = await page.evaluate((previous) => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        if (Array.from(document.querySelectorAll("*")).indexOf(el) === previous) return "Tab did not move focus";
        const style = getComputedStyle(el);
        if (style.visibility === "hidden" || !el.getClientRects().length || style.opacity === "0") return "Focus moved to a hidden element";
        return null;
      }, before.focus);
      if (focusIssue) this.detectors.push("a11y.violation", "accessibility", 0.3, focusIssue, { id: "keyboard-focus" });
    }

    // Dead control: an enabled clickable produced no change at all. Links are excluded:
    // clicking a link to the page you are already on is navigation, not a dead control.
    const clickRole = (action.payload as { elementRole?: string }).elementRole;
    if (action.kind === "click" && !actError && (clickRole === "button" || clickRole === "switch" || clickRole === "checkbox" || clickRole === "tab" || clickRole === "menuitem")) {
      // A submit button whose form fails native constraint validation is not a dead
      // control: the browser blocked submission on purpose and showed a validation hint.
      // evaluateAll resolves immediately for a vanished control. Checking :invalid
      // avoids dispatching an additional invalid event into the application.
      // Nor is the item that is already current in its group (the open tab, the chosen
      // segment): clicking it rightly changes nothing. Marked by ARIA or data-state, or, in apps
      // that style it only, by being the one button whose classes differ from matching siblings
      // (marketing-os, 19 Dec: its open "General" tab was reported dead).
      const excused = payload.locator && await resolveLocator(page, payload.locator)
        .evaluateAll(([el], selectable) => {
          if (!el) return false;
          if ((el as HTMLButtonElement).type === "submit" && (el as HTMLButtonElement).form?.matches(":invalid")) return true;
          if (!selectable) return false;
          const current = el.getAttribute("aria-current");
          if ((current && current !== "false") || el.getAttribute("aria-selected") === "true" || el.getAttribute("aria-pressed") === "true") return true;
          if (/^(active|on|open|checked)$/.test(el.getAttribute("data-state") ?? "")) return true;
          const peers = Array.from(el.parentElement?.children ?? []).filter((p) => p !== el && p.tagName === el.tagName);
          return peers.length >= 2 && peers.every((p) => p.className === peers[0]!.className) && el.className !== peers[0]!.className;
        }, clickRole === "button" || clickRole === "tab" || clickRole === "menuitem");
      const unchanged =
        page.url() === before.url &&
        state.domNodes === before.dom &&
        sameText && !this.detectors.requested &&
        state.inflight === 0 &&
        !state.mutated && !state.restyled;
      // A control that already worked here, and is not a toggle, may rightly do nothing the
      // second time (Voice-router docs: the DIARIZED preset, clicked twice, was reported dead).
      // A toggle must change every time, so "works once" bugs still show.
      const worked = `${this.routeOf(before.url)}|${action.label}`;
      const toggle = clickRole !== "button" || Boolean(payload.locator && await resolveLocator(page, payload.locator)
        .evaluateAll(([el]) => Boolean(el && (el.hasAttribute("aria-pressed") || el.hasAttribute("aria-expanded")))).catch(() => true));
      if (!unchanged) this.workedControls.add(worked);
      const noChange = !excused && unchanged && !(this.workedControls.has(worked) && !toggle);
      if (noChange && settleMs < 1200) {
        this.detectors.push("control.dead", "dead-control", 0.3, `Clicking "${action.label.replace(/^Click "|"$/g, "")}" did nothing`, {
          action: action.label,
        });
      }
    }

    // Observe first so axe checks the screen the step landed on, and run it before the
    // drain so accessibility signals belong to this step's observation (not just events).
    const after = await this.observe();
    await this.runA11yChecks();

    const signals: Signal[] = this.detectors.drain(Date.now() - this.startAt, this.lastFullUrl);
    this.detectors.saveStep(stepDir);
    try {
      fs.writeFileSync(path.join(stepDir, "state-before.txt"), beforeSnapshot);
      fs.writeFileSync(path.join(stepDir, "state.txt"), this.lastFullSnapshot);
    } catch {
      /* evidence is best effort */
    }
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
        { kind: "network", path: path.join("steps", stepId, "network.json") },
        { kind: "log", path: path.join("steps", stepId, "console.txt") },
      ],
      interactionMs,
      actionError: actError ?? undefined,
      writes: this.detectors.writes,
      state: { before: beforeSnapshot, after: this.lastFullSnapshot, beforeUrl, afterUrl: this.lastFullUrl, target: targetText },
    };
  }

  /**
   * Signals a page in motion can show for a moment: almost no text while it draws, sideways
   * overflow or clipped and overlapping controls mid-animation, a loading indicator on its way
   * out. Each is looked at again once, 800 ms later, and raised only if it is still there (Port,
   * 19 Dec: an intro loader and a rotating hero). One seen to persist on a route is raised
   * straight away next time, so a lasting problem costs the wait once.
   */
  private async raiseTransient(page: Page, state: SettleState, capped: boolean, overflowX: boolean): Promise<void> {
    const noLayout = { clipped: [] as string[], overlaps: [] as string[], small: [] as string[] };
    const read = async () => {
      const t = await page.evaluate(readTransient).catch(() => null);
      return {
        blank: t ? t.textLength < 40 : false,
        overflowX: t?.overflowX ?? false,
        indicators: capped ? 0 : t?.indicators ?? 0,
        layout: await page.evaluate(inspectLayout).catch(() => noLayout),
      };
    };
    const first = { ...(await read()), blank: state.textLength < 40 && !state.inflight, overflowX };
    const route = this.routeOf(page.url());
    const key = (name: string, items: string[] = []) => `${route}|${name}|${[...items].sort().join(",")}`;
    const shown: Array<[string, boolean, string[]]> = [
      ["nav.blank", first.blank, []],
      ["layout.overflow-x", first.overflowX, []],
      ["nav.stuck-loading", first.indicators > 0, []],
      ["layout.clipped-text", first.layout.clipped.length > 0, first.layout.clipped],
      ["layout.overlap", first.layout.overlaps.length > 0, first.layout.overlaps],
      ["layout.small-target", first.layout.small.length > 0, first.layout.small],
    ];
    const unsure = shown.some(([name, on, items]) => on && !this.stableSignals.has(key(name, items)));
    let again = first;
    if (unsure) {
      await page.waitForTimeout(800);
      again = await read();
    }
    const both = (a: string[], b: string[]) => a.filter((x) => b.includes(x));
    const gone: string[] = [];
    const keep = (name: string, on: boolean, still: boolean, items: string[] = []) => {
      if (!on) return false;
      if (!still) {
        gone.push(name);
        return false;
      }
      this.stableSignals.add(key(name, items));
      return true;
    };
    if (keep("nav.blank", first.blank, again.blank)) {
      this.detectors.push("nav.blank", "navigation", 0.7, "The page has almost no content after settling", { textLength: state.textLength });
    }
    if (keep("layout.overflow-x", first.overflowX, again.overflowX)) {
      this.detectors.push("layout.overflow-x", "layout", 0.5, "The page scrolls sideways; content is wider than the window", {
        viewport: `${page.viewportSize()?.width}x${page.viewportSize()?.height}`,
      });
    }
    if (keep("nav.stuck-loading", first.indicators > 0, again.indicators > 0)) {
      this.detectors.push("nav.stuck-loading", "navigation", 0.6, "A loading indicator is still on screen after the page settled", {
        indicators: again.indicators,
      });
    }
    const clipped = both(first.layout.clipped, again.layout.clipped);
    const overlaps = both(first.layout.overlaps, again.layout.overlaps);
    const small = both(first.layout.small, again.layout.small);
    if (keep("layout.clipped-text", first.layout.clipped.length > 0, clipped.length > 0, clipped)) {
      this.detectors.push("layout.clipped-text", "layout", 0.3, "Text is clipped without scrolling or an ellipsis", { clipped });
    }
    if (keep("layout.overlap", first.layout.overlaps.length > 0, overlaps.length > 0, overlaps)) {
      this.detectors.push("layout.overlap", "layout", 0.4, "Interactive controls overlap", { overlaps });
    }
    if (keep("layout.small-target", first.layout.small.length > 0, small.length > 0, small)) {
      this.detectors.push("layout.small-target", "accessibility", 0.2, "Mobile targets are smaller than 24 CSS pixels", { small });
    }
    if (gone.length) this.log(`Looked again: ${gone.join(", ")} had cleared 800 ms later, so the page was still moving; not raised`);
  }

  /**
   * Live view: say where on screen the gremlin is about to act, so the Studio can move its
   * cursor there. Best effort and quick: it never delays or fails the action.
   */
  private async point(loc: ReturnType<typeof resolveLocator>, kind: string): Promise<void> {
    if (!this.opts.onFrame) return;
    try {
      const target = loc.first();
      await target.scrollIntoViewIfNeeded({ timeout: 800 });
      const box = await target.boundingBox({ timeout: 300 });
      const vp = this.page?.viewportSize();
      if (!box || !vp) return;
      this.opts.emit({ type: "agent.pointer", kind, x: box.x, y: box.y, w: box.width, h: box.height, vw: vp.width, vh: vp.height });
    } catch {
      // No position: the cursor stays where it was.
    }
  }

  /** The dev server the page comes from, if any, read from its hot-reload client. */
  private async devServer(): Promise<string | null> {
    return this.page!.evaluate(() => {
      const srcs = Array.from(document.scripts).map((s) => s.src).join(" ");
      if (/\/@vite\/client/.test(srcs)) return "Vite";
      const next = (window as unknown as { __NEXT_DATA__?: { buildId?: string } }).__NEXT_DATA__;
      if (/hmr-client|webpack-hmr|react-refresh/.test(srcs) || next?.buildId === "development" || document.querySelector("nextjs-portal")) {
        return /_next\//.test(srcs) || next || document.querySelector("nextjs-portal") ? "Next.js" : "webpack";
      }
      return null;
    }).catch(() => null);
  }

  /**
   * Before a click: if another element sits on top of the target's centre, scroll the target to
   * the middle of the window and look again; still covered, fail at once with CoveredError
   * instead of letting the click wait out its timeout. A target that cannot be found is left
   * to the click itself, which reports it.
   */
  private async ensureUncovered(loc: ReturnType<typeof resolveLocator>): Promise<void> {
    let cover: string | null = null;
    try {
      cover = await loc.evaluate((el) => {
        // Inside a shadow tree, ask that tree: the document would answer with the host.
        const root = el.getRootNode() as Document | ShadowRoot;
        const within = (outer: Node, inner: Node) => {
          for (let n: Node | null = inner; n; n = n.parentNode ?? (n as ShadowRoot).host ?? null) if (n === outer) return true;
          return false;
        };
        const coveredBy = () => {
          const r = el.getBoundingClientRect();
          const hit = root.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          if (!hit || within(el, hit) || within(hit, el)) return null;
          const name = (hit.getAttribute("aria-label") || (hit as HTMLElement).innerText || "").replace(/\s+/g, " ").trim().slice(0, 40);
          return `${hit.tagName.toLowerCase()}${hit.id ? `#${hit.id}` : ""}${name ? ` "${name}"` : ""}`;
        };
        el.scrollIntoView({ block: "nearest", inline: "nearest" });
        if (!coveredBy()) return null;
        el.scrollIntoView({ block: "center", inline: "center" });
        return coveredBy();
      }, undefined, { timeout: 1000 });
    } catch {
      return;
    }
    if (cover) throw new CoveredError(`covered by ${cover}: a person could not click it here`);
  }

  private async dispatch(action: Action, payload: WebActionPayload): Promise<void> {
    const page = this.page!;
    switch (action.kind) {
      case "click": {
        if (payload.href) return; // external: recorded, never followed
        if (payload.duringLoad) await page.reload({ waitUntil: "commit", timeout: 5000 });
        const loc = resolveLocator(page, payload.locator);
        await this.point(loc, "click");
        await this.ensureUncovered(loc);
        if (payload.doubleClick) {
          // Chaos double-submit: a real double-click fires two click events back to back.
          await loc.dblclick({ timeout: 5000 });
          return;
        }
        await loc.click({ timeout: 5000, clickCount: Math.max(1, Math.min(10, payload.repeat ?? 1)) });
        return;
      }
      case "fill": {
        const loc = resolveLocator(page, payload.locator);
        await this.point(loc, "type");
        // A private value is typed from memory; the action itself only carries its token.
        await loc.fill(privateValueOf(this.config?.runId ?? "", payload.value ?? ""), { timeout: 5000 });
        if (payload.elementRole === "spinbutton") await loc.blur({ timeout: 500 });
        return;
      }
      case "select": {
        if (payload.option == null) return;
        const loc = resolveLocator(page, payload.locator);
        await this.point(loc, "select");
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
        if (payload.key === "goto" && payload.url) {
          // Replay shortcut: open a known screen by its URL. Same origin as the start only.
          const dest = new URL(payload.url, this.startUrl);
          if (dest.origin !== new URL(this.startUrl).origin) return;
          await page.goto(dest.href, { waitUntil: "load", timeout: 15_000 });
          return;
        }
        if (payload.key === "reload") {
          const vp = (payload as { viewport?: { width: number; height: number } }).viewport;
          if (vp) await page.setViewportSize(vp);
          try {
            if (payload.throttle) {
              await this.setCPUThrottle(payload.throttle);
              await this.cdp!.send("Network.enable");
              await this.cdp!.send("Network.emulateNetworkConditions", {
                offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 100_000,
              });
            }
            await page.reload({ waitUntil: "load", timeout: 15_000 });
            if (payload.zoom) await page.evaluate((scale) => { document.documentElement.style.zoom = String(scale); }, payload.zoom);
          } finally {
            if (payload.throttle) {
              await this.setCPUThrottle(1);
              await this.setOffline(false);
            }
          }
        }
        return;
      }
    }
  }

  async reset(): Promise<void> {
    const page = this.page!;
    this.touched();
    await this.ensureMotion("reduce");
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
    if (this.context) {
      const file = path.join(this.opts.storeDir, "trace", "trace.zip");
      if (!this.config?.authFile && !this.config?.loginFile) {
        await this.context.tracing.stop(this.recording.sensitive ? {} : { path: file }).catch(() => this.log("Trace unavailable"));
      }
      await this.context.close().catch(() => undefined);
      if (this.page) await this.recording.finish(this.page).catch(() => this.log("Recording unavailable"));
    }
    await this.browser?.close().catch(() => undefined);
    this.detectors.saveHar(this.opts.storeDir);
  }

  /**
   * Design facts for the screen as it is now (design review). Waits for fonts and animations,
   * measures twice 700 ms apart and keeps only facts seen both times, then asks Chrome which
   * font it actually drew each declared font stack with.
   */
  async designFacts(tokens: DesignTokens | null): Promise<DesignFacts> {
    await this.realMotion();
    await this.hideDevTools(true);
    try {
      return await this.measureDesignFacts(tokens);
    } finally {
      await this.hideDevTools(false);
    }
  }

  /** The styles of the components on the current screen (learned design system, PRD §15.6). */
  async designComponents(): Promise<ComponentSamples> {
    const page = this.page!;
    await this.realMotion();
    try {
      return await page.evaluate(sampleComponents);
    } catch {
      // A navigation in progress destroys the context: nothing to sample this time.
      return { url: page.url(), viewport: page.viewportSize() ?? { width: 0, height: 0 }, components: [] };
    }
  }

  /** Dev-server overlays (Next's indicator, Vite's error overlay) hidden while design is measured or shot. */
  private async hideDevTools(hide: boolean): Promise<void> {
    await this.page!.evaluate(({ hide, selector }) => {
      document.getElementById("gremlin-hide-dev")?.remove();
      if (!hide) return;
      const style = document.createElement("style");
      style.id = "gremlin-hide-dev";
      style.textContent = `${selector} { display: none !important; }`;
      document.head.appendChild(style);
    }, { hide, selector: DEV_TOOLS_SELECTOR }).catch(() => undefined);
  }

  /**
   * Contrast candidates read off the screen: each marked element is shot with its text drawn
   * and with it transparent, and the colours come from those pixels. A fill painted by another
   * layer, or text faded by opacity, is then what a person sees. A candidate whose pixels read
   * fine, or cannot be read (a picture behind the text), is dropped; one that fails stays.
   */
  private async contrastFromPixels(facts: DesignFacts["facts"]): Promise<DesignFacts["facts"]> {
    const page = this.page!;
    const scroll = await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY })).catch(() => ({ x: 0, y: 0 }));
    const out: DesignFacts["facts"] = [];
    for (const f of facts) {
      const mark = (f as { mark?: string }).mark;
      delete (f as { mark?: string }).mark;
      if (f.kind !== "contrast" || !mark) {
        out.push(f);
        continue;
      }
      const loc = page.locator(`[data-gremlin-contrast="${mark}"]`).first();
      try {
        const shot = () => loc.screenshot({ animations: "disabled", caret: "hide", timeout: 3000 });
        const withText = decodePng(await shot());
        await loc.evaluate((el) => {
          const h = el as HTMLElement;
          h.dataset.gremlinStyle = h.getAttribute("style") ?? "";
          for (const [k, v] of [["transition", "none"], ["color", "transparent"], ["-webkit-text-fill-color", "transparent"], ["text-shadow", "none"], ["text-decoration-color", "transparent"]]) h.style.setProperty(k!, v!, "important");
        });
        let withoutText;
        try {
          withoutText = decodePng(await shot());
        } finally {
          await loc.evaluate((el) => {
            const h = el as HTMLElement;
            const before = h.dataset.gremlinStyle ?? "";
            if (before) h.setAttribute("style", before);
            else h.removeAttribute("style");
            delete h.dataset.gremlinStyle;
          });
        }
        const ink = readInk(withText, withoutText);
        const need = Number.parseFloat(f.expected);
        if (!ink || ink.ratio >= need) continue;
        out.push({
          ...f,
          message: `${ink.fg} text on ${ink.bg} (read from the screen) has contrast ${ink.ratio.toFixed(2)}:1; it needs ${need}:1 (WCAG AA)`,
          value: `${ink.ratio.toFixed(2)}:1`,
        });
      } catch {
        // No screenshot: the computed-style reading stands, where there is one.
        if (Number.isFinite(Number.parseFloat(f.value))) out.push(f);
      }
    }
    await page.evaluate(({ x, y }) => {
      document.querySelectorAll("[data-gremlin-contrast]").forEach((el) => el.removeAttribute("data-gremlin-contrast"));
      window.scrollTo(x, y);
    }, scroll).catch(() => undefined);
    return out;
  }

  private async measureDesignFacts(tokens: DesignTokens | null): Promise<DesignFacts> {
    const page = this.page!;
    await page.evaluate(settleForDesign, 3000).catch(() => false);
    const first = await page.evaluate(measureDesign, { tokens });
    await page.waitForTimeout(700);
    const raw = await page.evaluate(measureDesign, { tokens });
    const key = (f: { kind: string; selector: string; value: string }) => `${f.kind}|${f.selector}|${f.value}`;
    const seen = new Set(first.facts.map(key));
    const stable = raw.facts.filter((f) => seen.has(key(f)));

    // The face Chrome drew each stack with (CSS.getPlatformFontsForNode).
    const rendered = new Map<string, string>();
    try {
      const cdp = this.cdp!;
      await cdp.send("DOM.enable");
      await cdp.send("CSS.enable");
      const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
      for (const p of raw.fontProbes) {
        const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: `[data-gremlin-font-probe="${p.probe}"]` });
        if (!nodeId) continue;
        const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
        const top = [...fonts].sort((a, b) => b.glyphCount - a.glyphCount)[0];
        if (top) rendered.set(p.probe, top.familyName);
      }
      await cdp.send("CSS.disable").catch(() => undefined);
    } catch {
      // No CDP font data: the fallback check is skipped, the rest stands.
    } finally {
      await page.evaluate(() => document.querySelectorAll("[data-gremlin-font-probe]").forEach((el) => el.removeAttribute("data-gremlin-font-probe"))).catch(() => undefined);
    }

    const generic = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[a-z-]+|-apple-system|blinkmacsystemfont)$/i;
    const tokenFonts = (tokens?.fonts ?? []).map((f) => f.toLowerCase());
    const facts: DesignFacts["facts"] = await this.contrastFromPixels(stable.map((f) => ({ ...f, kind: f.kind as DesignFactKind, id: "" })));
    for (const p of raw.fontProbes) {
      const got = rendered.get(p.probe);
      if (!got || generic.test(p.first)) continue;
      // Only a face the page loads (@font-face) or the tokens name is a promise the page made.
      const promised = raw.webFonts.includes(p.first) || tokenFonts.includes(p.first);
      const matches = got.toLowerCase().replace(/\s+/g, "").includes(p.first.replace(/\s+/g, "")) || p.first.replace(/\s+/g, "").includes(got.toLowerCase().replace(/\s+/g, ""));
      if (promised && !matches) {
        facts.unshift({
          id: "", kind: "font-fallback", basis: tokenFonts.includes(p.first) ? "tokens" : "page",
          message: `${p.count} text element(s) ask for "${p.first}" but Chrome drew them in "${got}": the font did not load or is not installed`,
          value: got, expected: p.first, selector: p.selector, sample: p.sample, boxes: [p.box], count: p.count,
        });
      }
    }
    facts.forEach((f, i) => (f.id = `F${i + 1}`));
    return {
      url: raw.url,
      viewport: raw.viewport,
      pageHeight: raw.pageHeight,
      system: {
        fonts: raw.fontProbes.map((p) => ({ family: p.first, rendered: rendered.get(p.probe) ?? "unknown", count: p.count })),
        ...raw.system,
      },
      facts,
    };
  }

  /** A screenshot of the page from the top, at most maxHeight tall, for the design review. */
  async designShot(outFile: string, maxHeight = 2400): Promise<boolean> {
    const page = this.page!;
    await this.realMotion();
    try {
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      await this.hideDevTools(true);
      const size = await page.evaluate(() => ({ w: document.documentElement.clientWidth, h: document.documentElement.scrollHeight }));
      await page.screenshot({ path: outFile, fullPage: true, clip: { x: 0, y: 0, width: size.w, height: Math.min(size.h, maxHeight) }, timeout: 15_000 });
      return true;
    } catch {
      return false;
    } finally {
      await this.hideDevTools(false);
    }
  }

  /** Evidence crop: the boxes outlined and labelled, with some room around them. */
  async designCrop(boxes: DesignBox[], label: string, outFile: string): Promise<boolean> {
    const page = this.page!;
    if (!boxes.length) return false;
    await this.realMotion();
    try {
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      await this.hideDevTools(true);
      await page.evaluate(drawOverlay, { boxes, label });
      const size = await page.evaluate(() => ({ w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight }));
      const pad = 32;
      const x0 = Math.max(0, Math.min(...boxes.map((b) => b.x)) - pad);
      const y0 = Math.max(0, Math.min(...boxes.map((b) => b.y)) - pad - 24);
      const x1 = Math.min(size.w, Math.max(...boxes.map((b) => b.x + b.w)) + pad);
      const y1 = Math.min(size.h, Math.max(...boxes.map((b) => b.y + b.h)) + pad);
      const width = Math.max(160, Math.min(x1 - x0, 1400));
      const height = Math.max(80, Math.min(y1 - y0, 900));
      await page.screenshot({ path: outFile, fullPage: true, clip: { x: x0, y: y0, width, height }, timeout: 15_000 });
      return true;
    } catch {
      return false;
    } finally {
      await page.evaluate(clearOverlay).catch(() => undefined);
      await this.hideDevTools(false);
    }
  }

  async capture(outFile: string): Promise<boolean> {
    if (!this.page) return false;
    try {
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      await this.page.screenshot({ path: outFile, timeout: 10_000 });
      return true;
    } catch {
      return false;
    }
  }

  async clip(stepId: string, outFile: string): Promise<boolean> {
    return this.recording.clip(stepId, outFile);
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

  siteFacts(): { movingParts: boolean; media: string[] } {
    return { movingParts: this.selfChange.any(), media: [...this.mediaSeen].sort() };
  }

  async setViewport(width: number, height: number): Promise<void> {
    this.touched();
    await this.page!.setViewportSize({ width, height });
    await this.settle();
  }

  async goBack(): Promise<boolean> {
    this.touched();
    await this.ensureMotion("reduce");
    const res = await this.page!.goBack({ waitUntil: "load", timeout: 15_000 }).catch(() => null);
    await this.settle();
    return Boolean(res);
  }

  async setOffline(offline: boolean): Promise<void> {
    const page = this.page!;
    this.touched();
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
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000).unref()),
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
      if (!(await page.evaluate(() => "axe" in window))) {
        const source = readAxeSource();
        if (!source) return;
        await page.addScriptTag({ content: source });
      }
      const violations = (await page.evaluate(async () => {
        const axe = (window as unknown as { axe?: { run: (ctx: unknown, opts: unknown) => Promise<{ violations: unknown[] }> } }).axe;
        if (!axe) return [];
        // Framework devtools on a dev server are not the app (an exclude that matches nothing is fine).
        const result = await axe.run({ exclude: [".tsqd-parent-container", ".ReactQueryDevtools"] }, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] } });
        // An open menu, listbox or dialog that holds focus hides the rest of the page from screen
        // readers while it is open (Radix and others): focusable controls behind it are expected.
        const popup = document.activeElement?.closest('[role="listbox"],[role="menu"],[role="dialog"],[role="alertdialog"]') ?? null;
        const behindPopup = (v: { id: string; nodes: { target?: unknown }[] }) =>
          !!popup && v.id === "aria-hidden-focus" && v.nodes.every((n) => {
            const sel = Array.isArray(n.target) && typeof n.target[0] === "string" ? n.target[0] : null;
            const el = sel ? document.querySelector(sel) : null;
            return !el || !popup.contains(el);
          });
        return result.violations.filter((v) => !behindPopup(v as { id: string; nodes: { target?: unknown }[] })).map((v) => {
          const violation = v as { id: string; impact: string | null; help: string; nodes: { html: string; target?: unknown }[] };
          // The element's selector, so a replay can ask axe about that element and no other.
          return { id: violation.id, impact: violation.impact, help: violation.help, sample: violation.nodes[0]?.html?.slice(0, 160) ?? "", target: violation.nodes[0]?.target ?? null };
        });
      })) as { id: string; impact: string | null; help: string; sample: string; target: unknown }[];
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
