/** Budget, cache and ledger shared by all model tasks (PRD 11.3). */

import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { redact, stableHash, type ModelCall } from "@gremlin/core";
import { emptyBudgetState, type Brain, type BrainResult, type BrainTask, type BudgetState, type PhaseShare } from "./brain.js";

/** One adapter call. Kept separate from the Brain so the Brain owns budget, cache and ledger. */
export interface ModelAdapter {
  readonly name: string;
  /** False when the adapter cannot send pictures (OpenCode's CLI); the Brain then never claims it did. */
  readonly vision?: boolean;
  /** Returns the raw text answer plus what the response said about the turn. */
  complete(req: {
    system: string;
    user: string;
    maxTokens: number;
    timeoutMs: number;
    /** OpenAI-style reasoning_effort; "none" turns reasoning off where the endpoint allows */
    reasoningEffort?: "none";
    signal?: AbortSignal;
    /** Images sent with the user message (adapters that cannot send images ignore them) */
    images?: { mime: string; base64: string }[];
    /** Groups requests that share a prompt prefix, for the provider's prompt cache */
    cacheKey?: string;
  }): Promise<{
    text: string;
    servedModel: string | null;
    promptTokens: number | null;
    completionTokens: number | null;
    generationMs: number | null;
    /** Why generation stopped ("stop", "length", ...), when the provider says */
    finishReason?: string | null;
    /** Length of a separate reasoning field, if the served model returned one (never parsed as the answer) */
    reasoningChars?: number | null;
    /** Prompt tokens served from the provider's prefix cache */
    cachedPromptTokens?: number | null;
  }>;
}

export interface BrainOptions {
  totalCalls: number;
  cacheDir?: string;
  adapter?: ModelAdapter | null;
  onCall?: (call: ModelCall) => void;
  /** A request is about to go out (not for cached answers): which task, and whether a screenshot goes with it. */
  onCallStart?: (start: { id: string; task: string; vision: boolean; phase: string }) => void;
  log?: (level: "info" | "warn" | "error", message: string) => void;
}

export class GremlinBrain implements Brain {
  private state: BudgetState;
  private calls: ModelCall[] = [];
  private adapter: ModelAdapter | null;
  private cacheDir: string | null;
  private onCall?: (call: ModelCall) => void;
  private onCallStart?: BrainOptions["onCallStart"];
  private log: (level: "info" | "warn" | "error", message: string) => void;
  private inFlight = 0;
  private readonly queue: (() => void)[] = [];
  private readonly cancellation = new AbortController();
  private deadlineAt = Infinity;
  private warnedNoVision = false;

  constructor(opts: BrainOptions) {
    this.state = emptyBudgetState(Number.isFinite(opts.totalCalls) ? Math.max(0, Math.floor(opts.totalCalls)) : 0);
    this.adapter = opts.adapter ?? null;
    this.cacheDir = opts.cacheDir ?? null;
    this.onCall = opts.onCall;
    this.onCallStart = opts.onCallStart;
    this.log = opts.log ?? (() => {});
    if (!this.adapter) {
      this.state.off = true;
      this.state.offReason = "no model adapter configured";
    }
    if (this.cacheDir) fs.mkdirSync(this.cacheDir, { recursive: true });
  }

  budget(): BudgetState {
    return this.state;
  }

  ledger(): ModelCall[] {
    return this.calls;
  }

  disable(reason: string): void {
    if (this.state.off) return;
    this.state.off = true;
    this.cancellation.abort();
    reason = redact(reason);
    this.state.offReason = reason;
    this.log("warn", `Model turned off for the rest of the run: ${reason}. Continuing code-only.`);
  }

  /**
   * The answer cache key: the exact question, except that the address of an app running on
   * this machine is ignored. The model still sees the real address; the same app started
   * on another port asks the same question, so it gets the same answer.
   */
  private cacheKey(task: BrainTask<unknown>): string {
    const text = `${task.name}|v${task.promptVersion}|${task.system}|${task.user}`.replace(LOCAL_ORIGIN, "http://local-app");
    const pictures = task.imagesInKey && task.images?.length
      ? `|img:${task.images.map((img) => stableHash(img.base64)).join(",")}` : "";
    return stableHash(text + pictures);
  }

  setDeadline(deadlineAt: number): void {
    this.deadlineAt = deadlineAt;
  }

  // Transfer the slot directly to a waiting task, so new arrivals cannot jump the queue.
  private async acquire(): Promise<void> {
    if (this.inFlight < 8) this.inFlight++;
    else await new Promise<void>((resolve) => this.queue.push(resolve));
  }

  private release(): void {
    const next = this.queue.shift();
    if (next) next();
    else this.inFlight--;
  }

  private reserve(phase: PhaseShare): boolean {
    const share = this.state.shares[phase];
    if (this.state.off || this.state.remaining <= 0 || share.used >= share.total) return false;
    this.state.used++;
    this.state.remaining--;
    share.used++;
    return true;
  }

  async run<T>(task: BrainTask<T>): Promise<BrainResult<T>> {
    const started = Date.now();
    const newCall = (): ModelCall => ({
      id: `mc_${randomUUID().slice(0, 8)}`, task: task.name, servedModel: null,
      promptTokens: null, completionTokens: null, latencyMs: 0, tokensPerSec: null, cached: false, ok: false,
    });
    const fallback = (call: ModelCall): BrainResult<T> => ({
      ok: false, value: task.fallback(), cached: false, call,
    });
    if (!this.adapter || this.state.off) return fallback({ ...newCall(), error: "model off" });

    const file = this.cacheDir ? path.join(this.cacheDir, `${this.cacheKey(task)}.json`) : null;
    if (file && fs.existsSync(file)) {
      try {
        // An answer cached for this app on another port names that port: use this run's.
        const origin = new RegExp(LOCAL_ORIGIN.source).exec(task.user)?.[0];
        let text = redact(fs.readFileSync(file, "utf8"));
        if (origin) text = text.replace(LOCAL_ORIGIN, origin);
        const cached = JSON.parse(text) as { value: unknown };
        const parsed = task.schema.safeParse(cached.value);
        if (parsed.success) {
          const call = { ...newCall(), promptTokens: 0, completionTokens: 0, cached: true, ok: true, latencyMs: Date.now() - started };
          this.record(call);
          return { ok: true, value: parsed.data, cached: true, call };
        }
      } catch {
        // Ignore unreadable or partially written cache entries.
      }
    }

    let previous: ModelCall | undefined;
    let maxTokens = task.maxTokens ?? 3000;
    let truncated = false;
    // If a request with screenshots is refused (a model behind the router may not take images),
    // the second attempt goes without them and says so; a task that needs them falls back.
    let images = task.images?.length ? task.images : undefined;
    if (images && this.adapter.vision === false) {
      if (task.imagesRequired) return fallback({ ...newCall(), error: "this model connection cannot send screenshots" });
      if (!this.warnedNoVision) {
        this.warnedNoVision = true;
        this.log("warn", `The ${this.adapter.name} connection cannot send screenshots; the model judges from the page text only.`);
      }
      images = undefined;
    }
    for (let i = 0; i < 2; i++) {
      await this.acquire();
      try {
        const t0 = Date.now();
        const timeoutMs = Math.min(task.timeoutMs ?? 20_000, Math.min(this.deadlineAt, task.deadlineAt ?? Infinity) - t0);
        // Reserve synchronously before *each* outbound call, including the repair attempt.
        if (timeoutMs <= 0 || !this.reserve(task.phase)) {
          return fallback(previous ?? { ...newCall(), error: timeoutMs <= 0 ? "deadline reached" : "budget spent" });
        }
        const call = newCall();
        // A truncated answer is a failure of the cap, not of the model: retry the same prompt
        // with double the cap. Other failures get the validation error appended.
        const user = previous && !truncated
          ? `${task.user}\n\nYour previous answer was rejected: ${previous.error}. Return valid JSON matching the schema.`
          : task.user;
        // A model that reasoned past the cap once tends to do it again on the same prompt:
        // the retry asks for the answer without reasoning (docs/spikes.md, reasoning effort).
        const reasoningEffort = truncated ? "none" as const : undefined;
        truncated = false;
        this.onCallStart?.({ id: call.id, task: task.name, vision: Boolean(images), phase: task.phase });
        try {
          const res = await this.adapter.complete({
            system: redact(task.system), user: redact(user), maxTokens, timeoutMs, reasoningEffort,
            signal: this.cancellation.signal, images, cacheKey: `gremlin-${task.name}`,
          });
          call.vision = Boolean(images);
          call.cachedPromptTokens = res.cachedPromptTokens ?? null;
          call.servedModel = res.servedModel ? redact(res.servedModel) : null;
          call.promptTokens = res.promptTokens;
          call.completionTokens = res.completionTokens;
          call.tokensPerSec = res.completionTokens && res.generationMs
            ? Number((res.completionTokens / (res.generationMs / 1000)).toFixed(1)) : null;
          const parsed = task.schema.safeParse(extractJson(redact(res.text)));
          call.ok = parsed.success;
          if (parsed.success) {
            if (file) {
              try {
                fs.writeFileSync(file, redact(JSON.stringify({ value: parsed.data })));
              } catch {
                this.log("warn", "Could not write model cache. Continuing with the validated answer.");
              }
            }
            return { ok: true, value: parsed.data, cached: false, call };
          }
          if (res.finishReason === "length") {
            truncated = true;
            call.error = `answer truncated at ${maxTokens} tokens${res.reasoningChars ? ` (${res.reasoningChars} chars of reasoning)` : ""}`;
            maxTokens *= 2;
          } else {
            call.error = redact(parsed.error.issues.map((e) => `${e.path.join(".")}: ${e.message}`).join("; ")).slice(0, 200);
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          // The ledger keeps an HTTP status, a timeout, or Gremlin's own OpenCode message; never a provider body.
          const aborted = err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError");
          call.error = /^HTTP \d{3}/.exec(message)?.[0]
            ?? (aborted ? "Model request timed out" : /^OpenCode /.test(message) ? redact(message).slice(0, 160) : "Model request failed");
          call.vision = Boolean(images);
          if (images && /^HTTP 4\d\d/.test(message) && !/429/.test(message)) {
            if (task.imagesRequired) {
              this.log("warn", `The model refused the screenshot for ${task.name} (${call.error}); this task needs it, so it is skipped.`);
              return fallback(call);
            }
            this.log("warn", `The model refused the screenshot for ${task.name} (${call.error}); asking once more without it.`);
            images = undefined;
          }
          if (this.state.off) {
            call.error = "Model request cancelled";
            return fallback(call);
          }
          if (/429|quota|allowance|rate.?limit|insufficient/i.test(message)) {
            this.disable("allowance exhausted or rate limited");
            return fallback(call);
          }
        } finally {
          call.latencyMs = Date.now() - t0;
          this.record(call);
        }
        previous = call;
      } finally {
        this.release();
      }
    }
    return fallback(previous!);
  }

  private record(call: ModelCall): void {
    this.calls.push(call);
    this.onCall?.(call);
  }
}

/** An app on this machine: localhost, 127.0.0.1, [::1] or 0.0.0.0, with any port. */
const LOCAL_ORIGIN = /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(?::\d+)?/g;

/** Pull the first JSON object/array out of a model answer that may be wrapped in prose. */
export function extractJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.search(/[[{]/);
    if (start === -1) return null;
    const open = trimmed[start];
    const close = open === "{" ? "}" : "]";
    const end = trimmed.lastIndexOf(close);
    if (end <= start) return null;
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}
