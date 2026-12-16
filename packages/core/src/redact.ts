/**
 * Redaction (PRD 7.2, 13). Every stored artifact and every log line passes through here so a
 * key can never reach disk or the terminal.
 */

const KEY_PATTERN = /fw_[A-Za-z0-9_-]+/g;

export function redact(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.replace(KEY_PATTERN, "fw_<redacted>");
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
