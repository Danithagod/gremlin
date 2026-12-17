// Does the model behind GREMLIN_LLM_MODEL really read images? Renders a random code into a PNG
// (the code never appears in the text) and asks the model to read it back. Never prints the key.
import { chromium } from "playwright";
import { createDirectAdapter } from "../packages/brain/dist/adapters/direct.js";
const models = process.argv.slice(2).length ? process.argv.slice(2) : ["auto"];
const code = Math.random().toString(36).slice(2, 8).toUpperCase();
const colors = ["red", "blue", "green", "orange", "purple"];
const color = colors[Math.floor(Math.random() * colors.length)];
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 640, height: 360 } });
await p.setContent(`<body style="margin:0;display:flex;gap:40px;align-items:center;justify-content:center;height:100vh;font:700 64px Arial;background:#fff"><div style="width:120px;height:120px;background:${color}"></div><div>${code}</div></body>`);
const base64 = (await p.screenshot()).toString("base64");
await b.close();
for (const model of models) {
  const adapter = createDirectAdapter({ ...process.env, GREMLIN_LLM_MODEL: model });
  if (!adapter) { console.log("no key set"); process.exit(1); }
  try {
    const res = await adapter.complete({
      system: "You read images exactly. Reply with JSON only.",
      user: 'The attached image shows a coloured square and a short code. Return {"code": "<the code exactly>", "color": "<the square colour, one word>"}. If you cannot see an image, return {"code": null, "color": null}.',
      images: [{ mime: "image/png", base64 }], maxTokens: 400, timeoutMs: 40000, reasoningEffort: "none",
    });
    const got = res.text.replace(/\s+/g, " ").slice(0, 160);
    const ok = got.toUpperCase().includes(code) && got.toLowerCase().includes(color);
    console.log(`${model}: ${ok ? "READS IMAGES" : "DID NOT READ"} | served ${res.servedModel} | expected ${code}/${color} | got ${got}`);
  } catch (e) { console.log(`${model}: error ${String(e.message).slice(0, 80)}`); }
}
