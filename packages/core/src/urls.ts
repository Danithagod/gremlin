/**
 * Which addresses Gremlin may test or probe: local ones always, anything else only when
 * its origin is listed in GREMLIN_ALLOW_ORIGINS (AGENTS.md: only apps Danish owns).
 * Shared by the MCP tools and the server's /api/check.
 */

export type TargetCheck = { ok: true; url: URL } | { ok: false; code: "invalid-url" | "not-allowed"; reason: string };

export function parseTargetUrl(raw: string, env: { GREMLIN_ALLOW_ORIGINS?: string } = process.env): TargetCheck {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, code: "invalid-url", reason: "That is not a full address. Start it with http:// or https://." };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, code: "invalid-url", reason: "Use an http:// or https:// address." };
  const local = ["localhost", "127.0.0.1", "[::1]", "0.0.0.0"].includes(url.hostname) || url.hostname.endsWith(".localhost");
  const allowed = (env.GREMLIN_ALLOW_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim().replace(/\/$/, ""))
    .filter(Boolean);
  if (!local && !allowed.includes(url.origin)) {
    return {
      ok: false,
      code: "not-allowed",
      reason: `Gremlin only tests apps you own. ${url.origin} is not a local address; to allow it, add it to GREMLIN_ALLOW_ORIGINS.`,
    };
  }
  return { ok: true, url };
}
