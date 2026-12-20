/**
 * A project's .env may hold Gremlin settings, the key above all. A project's files are not the
 * user's, though: a cloned repository can commit a .env. So a project's .env may not change
 * where model requests go, which origins may be tested, or which OpenCode provider is used;
 * those come only from the user's own environment (security audit, 21 Dec 2026).
 */
export const SHELL_ONLY_VARIABLES = [
  "GREMLIN_LLM_BASE_URL",
  "GREMLIN_ALLOW_ORIGINS",
  "GREMLIN_LLM_OPENCODE_MODEL",
  "GREMLIN_PRIVATE",
] as const;

export interface ProjectEnv {
  /** Variables to set: GREMLIN_ only, and only those the environment does not already set. */
  set: Record<string, string>;
  /** GREMLIN_ variables the file sets that only the user's environment may set. */
  ignored: string[];
}

export function readProjectEnv(text: string, env: Record<string, string | undefined>): ProjectEnv {
  const set: Record<string, string> = {};
  const ignored: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?(GREMLIN_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    const name = m[1]!;
    if ((SHELL_ONLY_VARIABLES as readonly string[]).includes(name)) {
      if (!ignored.includes(name)) ignored.push(name);
      continue;
    }
    if (env[name] !== undefined || name in set) continue;
    set[name] = m[2]!.replace(/^(['"])(.*)\1$/, "$2");
  }
  return { set, ignored };
}
