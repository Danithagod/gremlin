/**
 * The web Target (PRD 7.1, 8.2). Owns Chromium, observation, action enumeration and
 * performance. The engine sees only the generic Target interface.
 */

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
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
    let state: SettleState = {
      inflight: 0,
      sinceMutationMs: 999,
      longTaskTotalMs: 0,
      layoutShift: 0,
      interactions: [],
      domNodes: 0,
      textLength: 0,
    };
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
      if (state.inflight === 0 && state.sinceMutationMs >= SETTLE_RULES.quietDomMs) {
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

    const signals: Signal[] = this.detectors.drain(Date.now() - this.startAt);
    for (const s of signals) this.opts.emit({ type: "signal.raised", signal: s });

    const after = await this.observe();
    const interactionMs = state.interactions.length ? Math.max(...state.interactions.map((i) => i.duration)) : null;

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
        if (payload.key === "reload") await page.reload({ waitUntil: "load", timeout: 15_000 });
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
}

/** Creates the web target. Kept as a function so the engine stays decoupled. */
export function createWebTarget(opts: WebTargetOptions): WebTarget {
  return new WebTarget(opts);
}
