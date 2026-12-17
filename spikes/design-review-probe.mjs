// One real design review (one model call) of a page: facts, the model's issues, opinions, intentional.
// Usage: node --env-file=.env spikes/design-review-probe.mjs <url>
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createWebTarget } from "../packages/target-web/dist/index.js";
import { createBrain } from "../packages/brain/dist/index.js";
import { DesignLog, reviewDesign } from "../packages/engine/dist/index.js";
const url = process.argv[2] ?? "http://127.0.0.1:4319/";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-design-probe-"));
const target = createWebTarget({ storeDir: dir, emit: () => {}, writeSurface: () => {} });
await target.open({ url, allowedOrigins: [new URL(url).origin], headed: false, vision: true, allowDestructive: false, perSurfaceActionCap: 20 });
const brain = createBrain({ cacheDir: path.join(dir, "cache"), totalCalls: 40 });
const t0 = Date.now();
const r = await reviewDesign({ target, brain, log: new DesignLog(dir), storeRoot: dir, reference: null, emit: () => {} });
console.log(`${r.factsMeasured} facts, model used: ${r.usedModel}, ${Date.now() - t0} ms`);
for (const i of r.issues) console.log(`ISSUE ${i.id} [${i.severity}] ${i.title}\n   cites ${i.facts.map((f) => f.id).join(",")}; fix: ${i.fix}`);
for (const o of r.opinions) console.log(`OPINION ${o.title} — ${o.why}`);
for (const i of r.intentional) console.log(`INTENTIONAL ${i.fact.id}: ${i.reason}`);
for (const c of brain.ledger()) console.log(`call ${c.task} ok=${c.ok} vision=${c.vision} model=${c.servedModel} ${c.latencyMs}ms ${c.error ?? ""}`);
await target.close();
