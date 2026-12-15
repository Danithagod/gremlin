import { GremlinBrain } from "./gremlin-brain.js";
import type { ModelAdapter } from "./gremlin-brain.js";
import { createDirectAdapter } from "./adapters/direct.js";
import { createOpencodeAdapter } from "./adapters/opencode.js";

export * from "./brain.js";
export * from "./gremlin-brain.js";
export * from "./tasks.js";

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
  log?: ConstructorParameters<typeof GremlinBrain>[0]["log"];
  env?: NodeJS.ProcessEnv;
}

export function createBrain(opts: CreateBrainOptions): GremlinBrain {
  const env = opts.env ?? process.env;
  const kind = resolveBrainKind(env);
  const log = opts.log ?? (() => {});

  let adapter = opts.adapter ?? null;
  if (!adapter && kind === "direct") adapter = createDirectAdapter(env);
  if (!adapter && kind === "opencode") adapter = createOpencodeAdapter(env);

  if (kind !== "off" && !adapter) {
    log("warn", `GREMLIN_BRAIN=${kind} but no adapter could be created. Running code-only.`);
  }
  if (adapter) log("info", `Brain adapter: ${adapter.name}`);
  return new GremlinBrain({ ...opts, adapter });
}
