// Feedback-loop check: record a not-a-bug verdict with ignoreSimilar via MCP, verify the
// verdict row has detectors+origin, ignore.json is written, and the next run suppresses
// the finding. Restores verdicts.jsonl / ignore.json afterwards so test data stays out
// of the real eval set. Uses the code-only brain for deterministic dedupe keys.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const repo = process.cwd();
const PORT = 4321;
const baseDir = path.join(repo, ".gremlin");
const verdicts = path.join(baseDir, "evals", "verdicts.jsonl");
const ignoreFile = path.join(baseDir, "ignore.json");
const verdictBackup = fs.existsSync(verdicts) ? fs.readFileSync(verdicts, "utf8") : null;
const ignoreBackup = fs.existsSync(ignoreFile) ? fs.readFileSync(ignoreFile, "utf8") : null;

const restore = () => {
  if (verdictBackup == null) fs.rmSync(verdicts, { force: true });
  else fs.writeFileSync(verdicts, verdictBackup);
  if (ignoreBackup == null) fs.rmSync(ignoreFile, { force: true });
  else fs.writeFileSync(ignoreFile, ignoreBackup);
};

const shop = spawn(process.execPath, ["apps/buggy-shop/server.mjs"], {
  env: { ...process.env, PORT: String(PORT), BUGS: "on" },
  stdio: ["ignore", "pipe", "ignore"],
  windowsHide: true,
});
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("shop startup timeout")), 8000);
  shop.stdout.once("data", () => { clearTimeout(timer); resolve(); });
  shop.once("exit", () => { clearTimeout(timer); reject(new Error("shop exited")); });
});

const runOnce = (label) => {
  const out = spawnSync(process.execPath, [
    "apps/cli/dist/index.js", "run", `http://127.0.0.1:${PORT}/`,
    "--mode", "explore", "--steps", "45", "--time", "2m",
  ], { cwd: repo, env: { ...process.env, GREMLIN_BRAIN: "off" }, encoding: "utf8" });
  const m = /Run folder: (.+)$/m.exec(out.stdout ?? "");
  if (!m) throw new Error(`${label}: no run folder in output:\n${(out.stdout ?? "").slice(-800)}${out.stderr ?? ""}`);
  const folder = m[1].trim();
  const runId = path.basename(folder);
  const findings = JSON.parse(fs.readFileSync(path.join(folder, "findings.json"), "utf8")).findings;
  console.log(`${label}: run ${runId}, ${findings.length} findings`);
  return { runId, findings };
};

const callMcpVerdict = async (args) => {
  const child = spawn(process.execPath, ["apps/cli/dist/index.js", "mcp"], { stdio: ["pipe", "pipe", "pipe"] });
  let buf = "";
  child.stdout.on("data", (d) => (buf += d));
  const send = (o) => child.stdin.write(JSON.stringify(o) + "\n");
  const wait = (id, ms = 15000) => new Promise((resolve) => {
    const started = Date.now();
    const t = setInterval(() => {
      for (const line of buf.split("\n")) {
        if (!line.trim()) continue;
        try { const m = JSON.parse(line); if (m.id === id) { clearInterval(t); resolve(m); } } catch {}
      }
      if (Date.now() - started > ms) { clearInterval(t); resolve({ timeout: true }); }
    }, 40);
  });
  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "feedback", version: "1" } } });
  await wait(1);
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "gremlin_verdict", arguments: args } });
  const reply = await wait(2);
  child.kill();
  return reply.result?.content?.[0]?.text ?? JSON.stringify(reply).slice(0, 200);
};

let ok = false;
try {
  const first = runOnce("run 1");
  // Pick the broken-image finding (its code-only dedupe key is stable run to run).
  const target = first.findings.find((f) => f.detectors?.includes("layout.broken-image")) ?? first.findings[0];
  if (!target) throw new Error("run 1 produced no findings to review");
  console.log(`target: ${target.id} ${target.dedupeKey} — ${target.title}`);

  const recorded = await callMcpVerdict({
    findingId: target.id, runId: first.runId, decision: "not-a-bug", note: "feedback smoke", ignoreSimilar: true,
  });
  console.log("MCP verdict:", recorded);

  const last = JSON.parse(fs.readFileSync(verdicts, "utf8").trimEnd().split("\n").at(-1));
  const rowOk = Array.isArray(last.detectors) && last.detectors.length > 0 && last.origin === `http://127.0.0.1:${PORT}` && last.ignoreSimilar === true;
  console.log("verdict row detectors/origin/ignoreSimilar:", rowOk ? "OK" : "FAIL", JSON.stringify({ detectors: last.detectors, origin: last.origin, ignoreSimilar: last.ignoreSimilar }));

  const rules = fs.existsSync(ignoreFile) ? JSON.parse(fs.readFileSync(ignoreFile, "utf8")) : { keys: [], messages: [] };
  const ignoreOk = rules.keys.includes(target.dedupeKey);
  console.log("ignore.json written:", ignoreOk ? "OK" : "FAIL", JSON.stringify(rules).slice(0, 220));

  const second = runOnce("run 2");
  const stillThere = second.findings.some((f) => f.dedupeKey === target.dedupeKey);
  console.log("suppressed on next run:", !stillThere ? "OK" : "FAIL", `(${first.findings.length} -> ${second.findings.length} findings)`);

  ok = rowOk && ignoreOk && !stillThere;
} finally {
  restore();
  shop.kill();
  console.log("eval set restored");
}
console.log(ok ? "FEEDBACK LOOP OK" : "FEEDBACK LOOP FAILED");
process.exit(ok ? 0 : 1);
