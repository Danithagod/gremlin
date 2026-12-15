/**
 * Brain implementation with budget, cache and ledger (PRD 11.3).
 *
 * M1 ships the `off` adapter and the machinery around it. The `direct` and `opencode`
 * adapters plug in behind `ModelAdapter` in M2, once spike S1 says which one is default.
 */

import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { stableHash, type ModelCall } from "@gremlin/core";
import { emptyBudgetState, type Brain, type BrainResult, type BrainTask, type BudgetState, type PhaseShare } from "./brain.js";

/** One adapter call. Kept separate from the Brain so the Brain owns budget, cache and ledger. */
export interface ModelAdapter {
  readonly name: string;
  /** Returns the raw text answer plus what the response said about the turn. */
  complete(req: {
    system: string;
    user: string;
    maxTokens: number;
    timeoutMs: number;
  }): Promise<{
    text: string;
    servedModel: string | null;
    promptTokens: number | null;
    completionTokens: number | null;
    generationMs: number | null;
  }>;
}

export interface BrainOptions {
  totalCalls: number;
  cacheDir?: string;
  adapter?: ModelAdapter | null;
  onCall?: (call: ModelCall) => void;
  log?: (level: "info" | "warn" | "error", message: string) => void;
}

export class GremlinBrain implements Brain {
  private state: BudgetState;
  private calls: ModelCall[] = [];
  private adapter: ModelAdapter | null;
  private cacheDir: string | null;
  private onCall?: (call: ModelCall) => void;
  private log: (level: "info" | "warn" | "error", message: string) => void;
  private inFlight = 0;

  constructor(opts: BrainOptions) {
    this.state = emptyBudgetState(opts.totalCalls);
    this.adapter = opts.adapter ?? null;
    this.cacheDir = opts.cacheDir ?? null;
    this.onCall = opts.onCall;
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
    this.state.offReason = reason;
    this.log("warn", `Model turned off for the rest of the run: ${reason}. Continuing code-only.`);
  }

  private cacheKey(task: BrainTask<unknown>): string {
    return stableHash(`${task.name}|v${task.promptVersion}|${task.system}|${task.user}`);
  }

  private canSpend(phase: PhaseShare): boolean {
    if (this.state.off) return false;
    if (this.state.used >= this.state.total) return false;
    const share = this.state.shares[phase];
    if (share && share.used >= share.total) return false;
    return true;
  }

  async run<T>(task: BrainTask<T>): Promise<BrainResult<T>> {
    const started = Date.now();
    const key = this.cacheKey(task as BrainTask<unknown>);

    // Cache first: a cached answer costs nothing and is allowed even when the model is off.
    if (this.cacheDir) {
      const file = path.join(this.cacheDir, `${key}.json`);
      if (fs.existsSync(file)) {
        try {
          const cached = JSON.parse(fs.readFileSync(file, "utf8")) as { value: T };
          const parsed = task.schema.safeParse(cached.value);
          if (parsed.success) {
            const call: ModelCall = {
              id: `mc_${randomUUID().slice(0, 8)}`,
              task: task.name,
              servedModel: null,
              promptTokens: 0,
              completionTokens: 0,
              latencyMs: Date.now() - started,
              tokensPerSec: null,
              cached: true,
              ok: true,
            };
            this.record(call);
            return { ok: true, value: parsed.data, cached: true, call };
          }
        } catch {
          /* corrupt cache entry: fall through and call the model */
        }
      }
    }

    if (!this.canSpend(task.phase)) {
      const call: ModelCall = {
        id: `mc_${randomUUID().slice(0, 8)}`,
        task: task.name,
        servedModel: null,
        promptTokens: null,
        completionTokens: null,
        latencyMs: Date.now() - started,
        tokensPerSec: null,
        cached: false,
        ok: true,
        error: this.state.off ? "model off" : "budget spent",
      };
      return { ok: false, value: task.fallback(), cached: false, call };
    }

    const attempt = async (user: string) => {
      const res = await this.adapter!.complete({ system: task.system, user, maxTokens: 900, timeoutMs: 20_000 });
      return res;
    };

    let lastError = "";
    for (let i = 0; i < 2; i++) {
      this.inFlight++;
      try {
        const user = i === 0 ? task.user : `${task.user}\n\nYour previous answer was rejected: ${lastError}\nReturn only valid JSON matching the schema.`;
        const res = await attempt(user);
        const cleaned = extractJson(res.text);
        const parsed = task.schema.safeParse(cleaned);
        const latencyMs = Date.now() - started;
        const call: ModelCall = {
          id: `mc_${randomUUID().slice(0, 8)}`,
          task: task.name,
          servedModel: res.servedModel,
          promptTokens: res.promptTokens,
          completionTokens: res.completionTokens,
          latencyMs,
          tokensPerSec:
            res.completionTokens && res.generationMs ? Number((res.completionTokens / (res.generationMs / 1000)).toFixed(1)) : null,
          cached: false,
          ok: parsed.success,
        };
        this.record(call, task.phase);
        if (parsed.success) {
          if (this.cacheDir) {
            fs.writeFileSync(path.join(this.cacheDir, `${key}.json`), JSON.stringify({ value: parsed.data }));
          }
          return { ok: true, value: parsed.data, cached: false, call };
        }
        lastError = parsed.error.issues.map((e) => `${e.path.join(".")}: ${e.message}`).join("; ");
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        const call: ModelCall = {
          id: `mc_${randomUUID().slice(0, 8)}`,
          task: task.name,
          servedModel: null,
          promptTokens: null,
          completionTokens: null,
          latencyMs: Date.now() - started,
          tokensPerSec: null,
          cached: false,
          ok: false,
          error: lastError.slice(0, 200),
        };
        this.record(call, task.phase);
        if (/429|quota|allowance|rate.?limit|insufficient/i.test(lastError)) {
          this.disable("allowance exhausted or rate limited");
          break;
        }
      } finally {
        this.inFlight--;
      }
    }

    const call: ModelCall = {
      id: `mc_${randomUUID().slice(0, 8)}`,
      task: task.name,
      servedModel: null,
      promptTokens: null,
      completionTokens: null,
      latencyMs: Date.now() - started,
      tokensPerSec: null,
      cached: false,
      ok: false,
      error: lastError.slice(0, 200),
    };
    return { ok: false, value: task.fallback(), cached: false, call };
  }

  private record(call: ModelCall, phase?: PhaseShare): void {
    this.calls.push(call);
    this.state.used += 1;
    this.state.remaining = Math.max(0, this.state.total - this.state.used);
    if (phase && this.state.shares[phase]) this.state.shares[phase]!.used += 1;
    this.onCall?.(call);
  }
}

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
