// Spikes S1, S3, S4 — direct calls to Nexus Auto over the OpenAI-compatible endpoint.
// Usage:  GREMLIN_LLM_API_KEY=fw_... node spikes/s1s3s4-direct.mjs
// Never prints the key; redacts anything matching fw_... in output.
import fs from "node:fs";

const key = process.env.GREMLIN_LLM_API_KEY;
const base = process.env.GREMLIN_LLM_BASE_URL || "https://api.fireworks.ai/inference/v1";
const model = process.env.GREMLIN_LLM_MODEL || "auto";
const redact = (s) => String(s).replace(/fw_[A-Za-z0-9]+/g, "fw_<redacted>");

if (!key) {
  console.log("S1/S3/S4 BLOCKED: GREMLIN_LLM_API_KEY is not set.");
  process.exit(0);
}

async function chat(body) {
  const t0 = Date.now();
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const latencyMs = Date.now() - t0;
  const text = await res.text();
  return { status: res.status, latencyMs, text, headers: res.headers };
}

// ---------- S1: one request, does it succeed, which model served it ----------
{
  console.log("=== S1: single request ===");
  const r = await chat({
    model,
    messages: [{ role: "user", content: "Say pong in one word." }],
  });
  console.log(`status=${r.status} latency=${r.latencyMs}ms`);
  console.log(redact(r.text.slice(0, 600)));
  try {
    const j = JSON.parse(r.text);
    console.log(`SERVED_MODEL=${j.model ?? "(none in response)"}`);
    console.log(`USAGE=${JSON.stringify(j.usage ?? null)}`);
  } catch {
    console.log("response was not JSON");
  }
}

// ---------- S3: 20 small JSON requests, with vs without structured output ----------
{
  console.log("=== S3: JSON reliability, 20 runs each ===");
  const sys = "You are a JSON generator. Output JSON only, no prose, no code fences.";
  const user = 'Return {"ok": true, "n": 3, "label": "three"} with n as a number.';
  const schema = {
    type: "object",
    properties: { ok: { type: "boolean" }, n: { type: "number" }, label: { type: "string" } },
    required: ["ok", "n", "label"],
    additionalProperties: false,
  };
  const judge = (content) => {
    try {
      const v = JSON.parse(content);
      return typeof v.ok === "boolean" && v.n === 3 && typeof v.label === "string";
    } catch {
      return false;
    }
  };
  const extract = (content) => {
    const m = content.match(/\{[\s\S]*\}/);
    return m ? m[0] : content;
  };

  for (const mode of ["plain", "structured"]) {
    let ok = 0;
    let latencySum = 0;
    const samples = [];
    for (let i = 0; i < 20; i++) {
      const body = {
        model,
        messages: [
          { role: "system", content: sys },
          { role: "user", content: user },
        ],
        max_tokens: 100,
      };
      if (mode === "structured") body.response_format = { type: "json_schema", json_schema: { name: "probe", strict: true, schema } };
      const r = await chat(body);
      latencySum += r.latencyMs;
      if (r.status !== 200) {
        samples.push(`HTTP ${r.status}`);
        continue;
      }
      const j = JSON.parse(r.text);
      const content = j.choices?.[0]?.message?.content ?? "";
      const good = judge(mode === "structured" ? content : extract(content));
      if (good) ok++;
      else samples.push(redact(content.slice(0, 120)));
    }
    console.log(`${mode}: ${ok}/20 valid, avg ${(latencySum / 20).toFixed(0)}ms`);
    if (samples.length) console.log(`  failures: ${JSON.stringify(samples.slice(0, 5), null, 1)}`);
  }
}

// ---------- S4: one small image, 5 times ----------
{
  console.log("=== S4: vision probe (5 runs) ===");
  // 1x1 red PNG
  const b64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  let ok = 0;
  for (let i = 0; i < 5; i++) {
    const r = await chat({
      model,
      max_tokens: 50,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "What colour is this image? One word." },
            { type: "image_url", image_url: { url: `data:image/png;base64,${b64}` } },
          ],
        },
      ],
    });
    if (r.status === 200) {
      const j = JSON.parse(r.text);
      const c = j.choices?.[0]?.message?.content ?? "";
      if (/red/i.test(c)) ok++;
      console.log(`  run ${i + 1}: served=${j.model} answer=${redact(c).slice(0, 60)}`);
    } else {
      console.log(`  run ${i + 1}: HTTP ${r.status} ${redact(r.text.slice(0, 200))}`);
    }
  }
  console.log(`S4 result: ${ok}/5 answered "red"`);
}
