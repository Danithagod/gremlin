/** The `direct` adapter (PRD 7.2): OpenAI-compatible Chat Completions to Fireworks. */

import type { ModelAdapter } from "../gremlin-brain.js";

export function createDirectAdapter(env: NodeJS.ProcessEnv = process.env): ModelAdapter | null {
  const key = env.GREMLIN_LLM_API_KEY;
  if (!key) return null;
  const base = env.GREMLIN_LLM_BASE_URL || "https://api.fireworks.ai/inference/v1";
  const model = env.GREMLIN_LLM_MODEL || "auto";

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
              { role: "user", content: req.user },
            ],
            max_tokens: req.maxTokens,
            temperature: 0.2,
          }),
        });
        if (!res.ok) {
          // Do not surface provider bodies, which may echo the original request.
          const paused = /quota|allowance|rate.?limit|insufficient/i.test(await res.text());
          throw new Error(`HTTP ${res.status}${paused ? " (quota exhausted)" : ""}`);
        }
        const body = (await res.json()) as {
          model?: string;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
          choices?: { finish_reason?: string; message?: { content?: string; reasoning_content?: string } }[];
        };
        const choice = body.choices?.[0];
        return {
          text: (choice?.message?.content ?? "").replaceAll(key, "[redacted]"),
          finishReason: choice?.finish_reason ?? null,
          reasoningChars: choice?.message?.reasoning_content?.length ?? null,
          servedModel: body.model?.replaceAll(key, "[redacted]") ?? null,
          promptTokens: body.usage?.prompt_tokens ?? null,
          completionTokens: body.usage?.completion_tokens ?? null,
          generationMs: Date.now() - t0,
        };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
