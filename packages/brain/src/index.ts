import { GremlinBrain } from "./gremlin-brain.js";
import { redact } from "@gremlin/core";
import type { ModelAdapter } from "./gremlin-brain.js";
import { createDirectAdapter } from "./adapters/direct.js";
import { createOpencodeAdapter } from "./adapters/opencode.js";
import { findOpencodeService } from "./adapters/opencode-server.js";

export * from "./brain.js";
export * from "./gremlin-brain.js";
export * from "./tasks.js";
export * from "./oracle-tasks.js";
export { findOpencodeService } from "./adapters/opencode-server.js";

export type BrainKind = "direct" | "opencode" | "off";

/** Which adapter to use, from GREMLIN_BRAIN (PRD 7.2). */
export function resolveBrainKind(env = process.env): BrainKind {
  const raw = (env.GREMLIN_BRAIN ?? "").toLowerCase();
  if (raw === "off") return "off";
  if (raw === "opencode") return "opencode";
  if (raw === "direct") return "direct";
  // Unset: direct when a key is present, else OpenCode when its background server is running
  // (it brings the user's own login), else none.
  if (env.GREMLIN_LLM_API_KEY) return "direct";
  return findOpencodeService(env) ? "opencode" : "off";
}

/** True when Gremlin has a model to ask: a key for direct, or OpenCode. Gremlin never runs without one. */
export function modelConfigured(env = process.env): boolean {
  const kind = resolveBrainKind(env);
  return kind === "opencode" || (kind === "direct" && Boolean(env.GREMLIN_LLM_API_KEY));
}

/** What to tell someone who has no model set up. */
export const NO_MODEL_HELP =
  "Gremlin needs a model. Either start OpenCode's background server (opencode service start) with an open-model provider such as nexus-fireworks/auto, or put GREMLIN_LLM_API_KEY=... in this project's .env (keep .env out of git).";

export interface CreateBrainOptions {
  totalCalls: number;
  cacheDir?: string;
  adapter?: ModelAdapter | null;
  onCall?: ConstructorParameters<typeof GremlinBrain>[0]["onCall"];
  onCallStart?: ConstructorParameters<typeof GremlinBrain>[0]["onCallStart"];
  log?: ConstructorParameters<typeof GremlinBrain>[0]["log"];
  env?: NodeJS.ProcessEnv;
}

export function createBrain(opts: CreateBrainOptions): GremlinBrain {
  const env = opts.env ?? process.env;
  const kind = resolveBrainKind(env);
  const log = opts.log ?? (() => {});

  let adapter = env.GREMLIN_BRAIN?.toLowerCase() === "off" ? null : opts.adapter ?? null;
  if (!adapter && kind === "direct") adapter = createDirectAdapter(env);
  if (!adapter && kind === "opencode") adapter = createOpencodeAdapter(env);

  if (kind !== "off" && !adapter) {
    log("warn", `GREMLIN_BRAIN=${kind} but no adapter could be created. Running code-only.`);
  }
  if (adapter) log("info", `Brain adapter: ${adapter.name}`);
  return new GremlinBrain({ ...opts, adapter });
}

/** Doctor performs a single minimal probe without reading or exposing credentials elsewhere. */
export async function checkBrainConnection(env = process.env) {
  const kind = resolveBrainKind(env);
  const status: { kind: BrainKind; keySet: boolean; ok: boolean; servedModel: string | null; via?: string; error?: string } = {
    kind, keySet: Boolean(env.GREMLIN_LLM_API_KEY), ok: false, servedModel: null,
  };
  const adapter = kind === "off" ? null : kind === "direct" ? createDirectAdapter(env) : createOpencodeAdapter(env);
  if (!adapter) {
    status.error = kind === "off" ? NO_MODEL_HELP : "Set GREMLIN_LLM_API_KEY for direct access";
    return status;
  }
  if (kind === "opencode") {
    const service = findOpencodeService(env);
    status.via = service ? `OpenCode server at ${service.url}` : "OpenCode CLI (no background server found)";
  }
  try {
    const result = await adapter.complete({
      system: "Reply with ok.", user: "Ready?", maxTokens: 1, timeoutMs: 20_000,
    });
    status.servedModel = result.servedModel ? redact(result.servedModel) : null;
    status.ok = Boolean(status.servedModel || result.text.trim());
    if (!status.ok) status.error = "No response from model";
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    const code = /^HTTP \d{3}/.exec(message)?.[0];
    status.error = code ?? (/^OpenCode /.test(message) ? redact(message) : "Connection failed. Check the adapter settings and network.");
  }
  return status;
}
export * from "./design-tasks.js";
export * from "./plan-tasks.js";
