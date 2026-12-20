/**
 * Redaction (PRD 7.2, 13). Every stored artifact and every log line passes through here so a
 * key can never reach disk or the terminal.
 */

const KEY_PATTERN = /fw_[A-Za-z0-9_-]+/g;

export function redact(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return scrubPrivate(text.replace(KEY_PATTERN, "fw_<redacted>"));
}

// ---------------------------------------------------------------- private values

/**
 * Values the agent typed into password fields (PRD 13, decisions 20 Dec 2026): kept in this
 * process's memory only, by run. Actions, events, steps and repro scripts carry a token,
 * "[private 1]"; the browser types the value, and a replay gets it through its environment.
 */
const PRIVATE = new Map<string, string[]>();
export const PRIVATE_TOKEN = /^\[private (\d+)\]$/;

/** The token for a value typed in a run; the same value gets the same token. */
export function privateToken(runId: string, value: string): string {
  const list = PRIVATE.get(runId) ?? [];
  let i = list.indexOf(value);
  if (i < 0) {
    list.push(value);
    i = list.length - 1;
    PRIVATE.set(runId, list);
  }
  return `[private ${i + 1}]`;
}

/** What to type for a fill value: a token's value when this process has it, else the text. */
export function privateValueOf(runId: string, value: string): string {
  const m = PRIVATE_TOKEN.exec(value);
  return m ? (PRIVATE.get(runId)?.[Number(m[1]) - 1] ?? value) : value;
}

/** A run's private values in token order, for a replay's environment (never for a file). */
export function privateValues(runId: string): string[] {
  return [...(PRIVATE.get(runId) ?? [])];
}

/** Belt and braces: a private value that reaches any stored text is replaced. */
function scrubPrivate(text: string): string {
  let out = text;
  for (const list of PRIVATE.values()) {
    for (const v of list) if (v.length >= 4 && out.includes(v)) out = out.split(v).join("<redacted-value>");
  }
  return out;
}

/** Deep-redact strings inside an object before it is written to an event or a file. */
export function redactDeep<T>(value: T): T {
  if (typeof value === "string") return redact(value) as unknown as T;
  if (Array.isArray(value)) return value.map((v) => redactDeep(v)) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[redact(k)] = redactDeep(v);
    return out as T;
  }
  return value;
}

/** Values typed into password fields must never be stored. */
export function scrubSecretValues(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) {
    if (s.length > 0) out = out.split(s).join("<redacted-value>");
  }
  return out;
}
