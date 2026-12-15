/**
 * Detectors (PRD 10) — code only. M1 ships the first five:
 * js.exception, console.error, net.5xx, net.failed, nav.404.
 * Later detectors (axe, layout, soak) register here the same way.
 */

import { randomUUID } from "node:crypto";
import type { Category, Signal } from "@gremlin/core";
import type { Page } from "playwright";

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
  /** Non-GET requests seen during the current step, by method+url, for duplicate-submit checks */
  private writesByStep = new Map<string, number>();
  ignores: IgnoreRules = DEFAULT_IGNORES;
  private originSet = new Set<string>();

  setOrigins(origins: string[]): void {
    this.originSet = new Set(origins);
  }

  /** Subscribe to a page's lifetime events. Call once per page. */
  attach(page: Page, onLog: (message: string) => void): void {
    page.on("request", (req) => {
      const method = req.method();
      if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;
      if (!this.sameOrigin(req.url())) return;
      const key = `${method} ${req.url()}`;
      this.writesByStep.set(key, (this.writesByStep.get(key) ?? 0) + 1);
    });
    page.on("pageerror", (err) => {
      this.push("js.exception", "error", 0.8, `Uncaught exception: ${err.message}`, { stack: err.stack?.slice(0, 2000) });
    });
    page.on("console", (msg) => {
      if (msg.type() !== "error") return;
      const text = msg.text();
      if (isIgnored(text, this.ignores)) return;
      if (this.seenMessages.has(text)) return;
      this.seenMessages.add(text);
      this.push("console.error", "error", 0.4, `Console error: ${text.slice(0, 300)}`);
    });
    page.on("response", (res) => {
      const req = res.request();
      const url = res.url();
      if (!this.sameOrigin(url)) return;
      const status = res.status();
      if (status >= 500) {
        this.push("net.5xx", "network", 0.8, `${url} responded ${status} ${res.statusText()}`, { url, status });
      } else if (status === 404 && req.isNavigationRequest()) {
        this.push("nav.404", "navigation", 0.6, `Internal link led to a not-found page: ${url}`, { url, status });
      }
    });
    page.on("requestfailed", (req) => {
      if (!this.sameOrigin(req.url())) return;
      const failure = req.failure();
      if (!failure) return;
      // Aborts caused by our own navigation are normal.
      if (failure.errorText === "net::ERR_ABORTED") return;
      this.push("net.failed", "network", 0.6, `${req.url()} failed: ${failure.errorText}`, {
        url: req.url(),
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
    this.pending.push({ detector, category, weight, message, data });
  }

  beginStep(stepId: string): void {
    this.stepId = stepId;
    this.writesByStep.clear();
  }

  /** Called after settle: a non-idempotent request sent twice in one step is a duplicate submit. */
  checkDuplicateWrites(): void {
    for (const [key, count] of this.writesByStep) {
      if (count >= 2) {
        this.push("form.duplicate-submit", "form", 0.7, `Submitting once sent the same request ${count} times: ${key}`, { request: key, count });
      }
    }
  }

  /** Forget buffered events without emitting them (used before a step resets buffers). */
  discardPending(): void {
    this.pending = [];
  }

  drain(atMs: number): Signal[] {
    const out = this.pending.map((e) => ({
      id: `sig_${randomUUID().slice(0, 8)}`,
      detector: e.detector,
      category: e.category,
      weight: e.weight,
      message: e.message,
      data: e.data ?? null,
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
