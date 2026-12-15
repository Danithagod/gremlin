import { GremlinBrain } from "./gremlin-brain.js";
import type { ModelAdapter } from "./gremlin-brain.js";

export * from "./brain.js";
export * from "./gremlin-brain.js";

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

/**
 * Build the Brain. M1 has no adapters yet, so a request for direct/opencode yields a
 * Brain in `off` state with a clear reason, and the run still completes.
 */
export function createBrain(opts: {
  totalCalls: number;
  cacheDir?: string;
  adapter?: ModelAdapter | null;
  onCall?: ConstructorParameters<typeof GremlinBrain>[0]["onCall"];
  log?: ConstructorParameters<typeof GremlinBrain>[0]["log"];
  env?: NodeJS.ProcessEnv;
}): GremlinBrain {
  const kind = resolveBrainKind(opts.env ?? process.env);
  const log = opts.log ?? (() => {});
  if (kind !== "off" && !opts.adapter) {
    log("warn", `GREMLIN_BRAIN=${kind} but no adapter is wired yet (M2). Running code-only.`);
    return new GremlinBrain({ ...opts, adapter: null });
  }
  return new GremlinBrain({ ...opts, adapter: opts.adapter ?? null });
}
