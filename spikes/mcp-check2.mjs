// MCP smoke: exercise all six tools against a completed run, with runId scoping.
// Usage: node spikes/mcp-check2.mjs <runId> <findingId>
import { spawn } from "node:child_process";

const runId = process.argv[2] ?? "2026-12-16T10-14-20-918Z-72decc";
const findingId = process.argv[3] ?? "GR-014";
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
const init = await wait(0);
console.log("server:", init.result?.serverInfo?.name, init.result?.serverInfo?.version);
send({ jsonrpc: "2.0", method: "notifications/initialized" });
send({ jsonrpc: "2.0", id: 100, method: "tools/list" });
const tools = await wait(100);
console.log("tools:", (tools.result?.tools ?? []).map((t) => t.name).join(", "));

console.log("\n-- status --\n" + (await call("gremlin_status", { runId })));
console.log("\n-- findings (confirmed) --\n" + (await call("gremlin_findings", { runId, status: "confirmed" })).slice(0, 700));
console.log("\n-- finding detail (runId-scoped) --\n" + (await call("gremlin_finding", { findingId, runId })).slice(0, 700));
console.log("\n-- finding detail (wrong run) --\n" + (await call("gremlin_finding", { findingId, runId: "does-not-exist" })));
console.log("\n-- replay (runId-scoped) --\n" + (await call("gremlin_replay", { findingId, runId })));
child.kill();
