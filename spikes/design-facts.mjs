// Design facts through the real web target (no model): two measurements, the drawn-font check, a crop.
// Usage: node spikes/design-facts.mjs <url> [outDir]
import fs from "node:fs";
import path from "node:path";
import { createWebTarget } from "../packages/target-web/dist/index.js";
const url = process.argv[2] ?? "http://127.0.0.1:4319/";
const out = path.resolve(process.argv[3] ?? "spikes/out/design");
fs.mkdirSync(out, { recursive: true });
const origin = new URL(url).origin;
const target = createWebTarget({ storeDir: out, emit: () => {}, writeSurface: () => {} });
await target.open({ url, allowedOrigins: [origin], headed: false, vision: false, allowDestructive: false, perSurfaceActionCap: 20 });
const t0 = Date.now();
const facts = await target.designFacts(null);
console.log(`${facts.url} ${facts.viewport.width}x${facts.viewport.height}: ${facts.facts.length} fact(s) in ${Date.now() - t0} ms; grid ${facts.system.spacingGrid}`);
console.log("fonts:", facts.system.fonts.map((f) => `${f.family} → ${f.rendered} ×${f.count}`).join(" | "));
for (const f of facts.facts) console.log(`- ${f.id} [${f.kind}/${f.basis}] ${f.message} @ ${f.selector}`);
if (facts.facts[0]) console.log("crop:", await target.designCrop(facts.facts[0].boxes, `${facts.facts[0].id} · ${facts.facts[0].kind}`, path.join(out, "crop.png")));
console.log("shot:", await target.designShot(path.join(out, "shot.png")));
await target.close();
