/** Page event detectors and per-step evidence (PRD 10, 13). */

import { createHash, randomUUID } from "node:crypto";
import { isScreenLevel, redact, redactDeep, type Category, type Signal } from "@gremlin/core";
import type { Page } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { networkEntry, publicUrl, writeHar, type NetworkEntry } from "./evidence.js";

export interface IgnoreRules {
  /** Substrings that mark known-noisy messages, from .gremlin/ignore.json */
  messages: string[];
}

export const DEFAULT_IGNORES: IgnoreRules = { messages: [] };

export function isIgnored(message: string, rules: IgnoreRules): boolean {
  return rules.messages.some((m) => message.includes(m));
}

interface RawEvent {
  detector: string;
  category: Category;
  weight: number;
  message: string;
  data?: unknown;
}

/**
 * Buffers raw detector events and stamps them with the current step id when drained.
 * The engine calls `beginStep` before an action and `drain` after settle.
 */
export class DetectorHost {
  private pending: RawEvent[] = [];
  private stepId = "";
  private seenMessages = new Set<string>();
  /** Successful writes in this step, grouped by method, URL and body digest. */
  private writesByStep = new Map<string, number>();
  ignores: IgnoreRules = DEFAULT_IGNORES;
  private originSet = new Set<string>();
  private network: NetworkEntry[] = [];
  private networkStart = 0;
  private submissionFailure?: NetworkEntry;
  private consoleLines: string[] = [];
  private normalAction = true;
  private requests = 0;
  /** Same-origin write requests (POST, PUT, PATCH, DELETE) answered in this step. */
  private writeLog: { method: string; url: string; status: number }[] = [];

  get requested(): boolean { return this.requests > 0; }

  get writes(): { method: string; url: string; status: number }[] {
    return [...this.writeLog];
  }

  get failedSubmission(): NetworkEntry | undefined {
    return this.submissionFailure;
  }

  get acceptedWrite(): boolean {
    return this.writesByStep.size > 0;
  }

  saveStep(dir: string): void {
    fs.writeFileSync(path.join(dir, "network.json"), JSON.stringify(this.network.slice(this.networkStart), null, 2));
    fs.writeFileSync(path.join(dir, "console.txt"), this.consoleLines.join("\n"));
    this.networkStart = this.network.length;
    this.consoleLines = [];
  }

  saveHar(folder: string): void { writeHar(folder, this.network); }

  setOrigins(origins: string[]): void {
    this.originSet = new Set(origins);
  }

  /** Subscribe to a page's lifetime events. Call once per page. */
  attach(page: Page, onLog: (message: string) => void): void {
    page.on("request", (req) => {
      if (this.sameOrigin(req.url())) this.requests++;
    });
    page.on("pageerror", (err) => {
      this.consoleLines.push(redact("exception: " + err.message.slice(0, 1000)));
      this.push("js.exception", "error", 0.8, `Uncaught exception: ${err.message}`, { stack: err.stack?.slice(0, 2000) });
    });
    page.on("console", (msg) => {
      this.consoleLines.push(redact(msg.type() + ": " + msg.text().slice(0, 1000)));
      if (msg.type() !== "error") return;
      const text = msg.text();
      // The browser logs "Failed to load resource" for every failed response; the net.*
      // detectors already report the status/URL with more context, so this would only
      // duplicate the same failure as a second finding.
      if (/^Failed to load resource\b/i.test(text)) return;
      if (isIgnored(text, this.ignores)) return;
      if (this.seenMessages.has(text)) return;
      this.seenMessages.add(text);
      this.push("console.error", "error", 0.4, `Console error: ${text.slice(0, 300)}`);
    });
    page.on("response", (res) => {
      const req = res.request();
      const status = res.status();
      const entry = networkEntry(req, status);
      this.network.push(entry);
      if (!this.sameOrigin(res.url())) return;
      const { url, method, durationMs } = entry;
      if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) this.writeLog.push({ method, url, status });
      if (status >= 400 && ["fetch", "xhr", "document"].includes(req.resourceType())) {
        this.submissionFailure = entry;
      }
      if (status >= 200 && status < 300 && (method === "POST" || method === "PATCH")) {
        // Equal endpoints can legitimately receive different form values.
        const signature = createHash("sha256").update(req.url()).update(req.postDataBuffer() ?? "").digest("hex");
        const key = `${method} ${url}\n${signature}`;
        this.writesByStep.set(key, (this.writesByStep.get(key) ?? 0) + 1);
      }
      if (durationMs > 3000) {
        this.push("net.slow", "performance", 0.4, `${method} ${url} took ${durationMs} ms`, entry);
      }
      if (status >= 500) {
        this.push("net.5xx", "network", 0.8, `${url} responded ${status} ${res.statusText()}`, entry);
      } else if (status === 404 && req.isNavigationRequest()) {
        this.push("nav.404", "navigation", 0.6, `Internal link led to a not-found page: ${url}`, entry);
      } else if (this.normalAction && status >= 400 && ["fetch", "xhr"].includes(req.resourceType())) {
        this.push("net.4xx", "network", 0.3, `${method} ${url} responded ${status}`, entry);
      }
    });
    page.on("requestfailed", (req) => {
      const entry = networkEntry(req, 0);
      this.network.push(entry);
      if (!this.sameOrigin(req.url())) return;
      const failure = req.failure();
      if (!failure) return;
      // Aborts caused by our own navigation are normal.
      if (failure.errorText === "net::ERR_ABORTED") return;
      if (["fetch", "xhr", "document"].includes(req.resourceType())) this.submissionFailure = entry;
      this.push("net.failed", "network", 0.6, `${publicUrl(req.url())} failed: ${failure.errorText}`, {
        url: publicUrl(req.url()),
        error: failure.errorText,
      });
    });
    page.on("crash", () => {
      this.push("page.crash", "crash", 1.0, "The page crashed");
    });
    page.on("dialog", (dialog) => {
      onLog(`Native dialog dismissed: "${dialog.message().slice(0, 140)}"`);
      void dialog.dismiss();
    });
  }

  private sameOrigin(url: string): boolean {
    try {
      return this.originSet.has(new URL(url).origin);
    } catch {
      return false;
    }
  }

  push(detector: string, category: Category, weight: number, message: string, data?: unknown): void {
    if (isIgnored(message, this.ignores)) return;
    this.pending.push({ detector, category, weight, message: redact(message), data: redactDeep(data) });
  }

  beginStep(stepId: string): void {
    this.stepId = stepId;
    this.normalAction = !stepId.startsWith("chaos_");
    this.requests = 0;
    this.writeLog = [];
    this.submissionFailure = undefined;
    this.writesByStep.clear();
  }

  /** Called after settle: a non-idempotent request sent twice in one step is a duplicate submit. */
  checkDuplicateWrites(): void {
    for (const [signature, count] of this.writesByStep) {
      const key = signature.split("\n")[0]!;
      if (count >= 2) {
        this.push("form.duplicate-submit", "form", 0.7, `Submitting once sent the same request ${count} times: ${key}`, { request: key, count });
      }
    }
  }

  /** Forget buffered events without emitting them (used before a step resets buffers). */
  discardPending(): void {
    this.pending = [];
  }

  /** `landedUrl`: the screen the step ended on, recorded as the route of screen-level signals. */
  drain(atMs: number, landedUrl?: string): Signal[] {
    const out = this.pending.map((e) => ({
      id: `sig_${randomUUID().slice(0, 8)}`,
      detector: e.detector,
      category: e.category,
      weight: e.weight,
      message: e.message,
      data: landedUrl && isScreenLevel(e.detector) && e.data && typeof e.data === "object" && !("route" in e.data)
        ? { ...(e.data as Record<string, unknown>), route: redact(landedUrl) }
        : e.data ?? null,
      stepId: this.stepId,
      at: atMs,
    }));
    this.pending = [];
    return out;
  }

  get pendingCount(): number {
    return this.pending.length;
  }
}
