// MCP smoke part 2: with the demo app running, verify gremlin_run (default modes),
// a runId-scoped verdict (needs-info), and a runId-scoped replay that reproduces.
// Usage: node spikes/mcp-check3.mjs <runId> <findingId>
import { spawn } from "node:child_process";
import process from "node:process";

const runId = process.argv[2] ?? "2026-12-16T10-14-20-918Z-72decc";
const findingId = process.argv[3] ?? "GR-014";
const PORT = 4399;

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
console.log("buggy-shop up on", PORT);

const child = spawn(process.execPath, ["apps/cli/dist/index.js", "mcp"], { stdio: ["pipe", "pipe", "pipe"] });
let buf = "";
child.stdout.on("data", (d) => (buf += d));
child.stderr.on("data", (d) => process.stderr.write(d));
const send = (o) => child.stdin.write(JSON.stringify(o) + "\n");
const wait = (id, ms = 90_000) => new Promise((resolve) => {
  const started = Date.now();
  const t = setInterval(() => {
    for (const line of buf.split("\n")) {
      if (!line.trim()) continue;
      try { const m = JSON.parse(line); if (m.id === id) { clearInterval(t); resolve(m); } } catch {}
    }
    if (Date.now() - started > ms) { clearInterval(t); resolve({ timeout: true }); }
  }, 40);
});
let next = 0;
const call = async (name, args, ms) => {
  const id = ++next;
  send({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
  const reply = await wait(id, ms);
  if (reply.timeout || reply.error) return `FAIL ${name}: ${JSON.stringify(reply).slice(0, 200)}`;
  return reply.result?.content?.[0]?.text ?? "";
};

send({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "smoke", version: "1" } } });
await wait(0);
send({ jsonrpc: "2.0", method: "notifications/initialized" });

// 1. A tiny run through the agent loop, default modes (explore, chaos, soak).
const started = await call("gremlin_run", { url: `http://127.0.0.1:${PORT}/`, steps: 12, time: 1 });
console.log("\n-- run --\n" + started);
const newRunId = /Run started: (\S+)/.exec(started)?.[1];
let status = "";
for (let i = 0; i < 30; i++) {
  await new Promise((r) => setTimeout(r, 4000));
  status = await call("gremlin_status", { runId: newRunId });
  if (/completed|stopped|failed/.test(status)) break;
}
console.log("\n-- status (new run) --\n" + status);

// 2. A runId-scoped agent verdict (needs-info: not binary, so precision is untouched).
console.log("\n-- verdict (runId-scoped) --\n" + (await call("gremlin_verdict", { findingId, decision: "needs-info", note: "smoke", runId })));

// 3. A runId-scoped replay against the running app: this must reproduce.
console.log("\n-- replay (runId-scoped, app running) --\n" + (await call("gremlin_replay", { findingId, runId })));

child.kill();
shop.kill();
