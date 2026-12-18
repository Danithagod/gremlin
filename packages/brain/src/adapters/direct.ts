/** The `direct` adapter (PRD 7.2): OpenAI-compatible Chat Completions to Fireworks. */

import type { ModelAdapter } from "../gremlin-brain.js";

export function createDirectAdapter(env: NodeJS.ProcessEnv = process.env): ModelAdapter | null {
  const key = env.GREMLIN_LLM_API_KEY;
  if (!key) return null;
  const base = env.GREMLIN_LLM_BASE_URL || "https://api.fireworks.ai/inference/v1";
  const model = env.GREMLIN_LLM_MODEL || "auto";
  // Determinism (decisions, 18 Dec 2026): temperature 0 and a fixed seed. The Nexus plan
  // serves open models only through its router, so the model cannot be pinned; the seed and
  // the answer cache keep a repeated question on one answer.
  const seed = Number.parseInt(env.GREMLIN_LLM_SEED ?? "", 10);

  return {
    name: "direct",
    async complete(req) {
      const t0 = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), req.timeoutMs);
      try {
        const res = await fetch(`${base}/chat/completions`, {
          method: "POST",
          signal: req.signal ? AbortSignal.any([req.signal, controller.signal]) : controller.signal,
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
            // Never send Anthropic or OpenAI credentials here: Auto must stay on open models.
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: req.system },
              {
                role: "user",
                content: req.images?.length
                  ? [
                      { type: "text", text: req.user },
                      ...req.images.map((img) => ({ type: "image_url", image_url: { url: `data:${img.mime};base64,${img.base64}` } })),
                    ]
                  : req.user,
              },
            ],
            // Fireworks prompt caching is on by default; this key routes requests that share
            // a prompt prefix (one task's instructions) together, so more of it is reused.
            ...(req.cacheKey ? { prompt_cache_key: req.cacheKey } : {}),
            max_tokens: req.maxTokens,
            temperature: 0,
            seed: Number.isFinite(seed) ? seed : 7,
            // Every task answers with one JSON object. Without JSON mode a routed model sometimes
            // answered in prose or left content empty (7 of 16 judge-step calls, 18 Dec); checked
            // live that auto honours it, with and without a screenshot.
            response_format: { type: "json_object" },
            ...(req.reasoningEffort ? { reasoning_effort: req.reasoningEffort } : {}),
          }),
        });
        if (!res.ok) {
          // Do not surface provider bodies, which may echo the original request.
          const paused = /quota|allowance|rate.?limit|insufficient/i.test(await res.text());
          throw new Error(`HTTP ${res.status}${paused ? " (quota exhausted)" : ""}`);
        }
        const body = (await res.json()) as {
          model?: string;
          usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
          choices?: { finish_reason?: string; message?: { content?: string; reasoning_content?: string } }[];
        };
        const choice = body.choices?.[0];
        // Some reasoning models occasionally return the answer only in reasoning_content
        // with content null. Take the last complete JSON object there; the task schema and
        // the checker's grounding still decide whether it is usable.
        const content = choice?.message?.content || trailingJson(choice?.message?.reasoning_content ?? "");
        return {
          text: content.replaceAll(key, "[redacted]"),
          finishReason: choice?.finish_reason ?? null,
          reasoningChars: choice?.message?.reasoning_content?.length ?? null,
          servedModel: body.model?.replaceAll(key, "[redacted]") ?? null,
          promptTokens: body.usage?.prompt_tokens ?? null,
          completionTokens: body.usage?.completion_tokens ?? null,
          cachedPromptTokens: body.usage?.prompt_tokens_details?.cached_tokens ?? null,
          generationMs: Date.now() - t0,
        };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/** The last balanced top-level {...} in a text, or "" (string-aware brace matching). */
export function trailingJson(text: string): string {
  const end = text.lastIndexOf("}");
  if (end < 0) return "";
  let depth = 0;
  let inString = false;
  // Scan backwards for the matching open brace, then confirm it parses.
  for (let i = end; i >= 0; i--) {
    const ch = text[i];
    if (ch === '"' && text[i - 1] !== "\\") inString = !inString;
    if (inString) continue;
    if (ch === "}") depth++;
    else if (ch === "{" && --depth === 0) {
      const candidate = text.slice(i, end + 1);
      try {
        JSON.parse(candidate);
        return candidate;
      } catch {
        return "";
      }
    }
  }
  return "";
}
