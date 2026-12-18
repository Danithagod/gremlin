import { GremlinBrain } from "./gremlin-brain.js";
import { redact } from "@gremlin/core";
import type { ModelAdapter } from "./gremlin-brain.js";
import { createDirectAdapter } from "./adapters/direct.js";
import { createOpencodeAdapter } from "./adapters/opencode.js";

export * from "./brain.js";
export * from "./gremlin-brain.js";
export * from "./tasks.js";
export * from "./oracle-tasks.js";

export type BrainKind = "direct" | "opencode" | "off";

/** Which adapter to use, from GREMLIN_BRAIN (PRD 7.2). */
export function resolveBrainKind(env = process.env): BrainKind {
  const raw = (env.GREMLIN_BRAIN ?? "").toLowerCase();
  if (raw === "off") return "off";
  if (raw === "opencode") return "opencode";
  if (raw === "direct") return "direct";
  // Unset: prefer direct when a key is present, otherwise run code-only.
  return env.GREMLIN_LLM_API_KEY ? "direct" : "off";
}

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
  const status: { kind: BrainKind; keySet: boolean; ok: boolean; servedModel: string | null; error?: string } = {
    kind, keySet: Boolean(env.GREMLIN_LLM_API_KEY), ok: false, servedModel: null,
  };
  const adapter = kind === "off" ? null : kind === "direct" ? createDirectAdapter(env) : createOpencodeAdapter(env);
  if (!adapter) {
    status.error = kind === "off" ? "Model adapter is off" : "Set GREMLIN_LLM_API_KEY for direct access";
    return status;
  }
  try {
    const result = await adapter.complete({
      system: "Reply with ok.", user: "Ready?", maxTokens: 1, timeoutMs: 20_000,
    });
    status.servedModel = result.servedModel ? redact(result.servedModel) : null;
    status.ok = Boolean(status.servedModel || result.text.trim());
    if (!status.ok) status.error = "No response from model";
  } catch (e) {
    const code = e instanceof Error ? /^HTTP \d{3}/.exec(e.message)?.[0] : undefined;
    status.error = code ?? "Connection failed. Check the adapter settings and network.";
  }
  return status;
}
export * from "./design-tasks.js";
export * from "./plan-tasks.js";
