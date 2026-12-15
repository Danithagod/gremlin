import { spawn } from "node:child_process";
const child = spawn(process.execPath, ["../apps/cli/dist/index.js", "mcp"], { stdio: ["pipe", "pipe", "pipe"] });
let buf = "";
child.stdout.on("data", (d) => (buf += d));
const send = (o) => child.stdin.write(JSON.stringify(o) + "\n");
const wait = (id, ms = 8000) => new Promise((resolve) => {
  const started = Date.now();
  const t = setInterval(() => {
    for (const line of buf.split("\n")) {
      if (!line.trim()) continue;
      try { const m = JSON.parse(line); if (m.id === id) { clearInterval(t); resolve(m); } } catch {}
    }
    if (Date.now() - started > ms) { clearInterval(t); resolve({ timeout: true }); }
  }, 40);
});
send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "smoke", version: "1" } } });
const init = await wait(1);
console.log("server:", init.result?.serverInfo?.name, init.result?.serverInfo?.version);
send({ jsonrpc: "2.0", method: "notifications/initialized" });
send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
const tools = await wait(2);
console.log("tools:", (tools.result?.tools ?? []).map((t) => t.name).join(", "));
send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "gremlin_status", arguments: { runId: "nonexistent" } } });
const call = await wait(3);
console.log("gremlin_status →", call.result?.content?.[0]?.text);
child.kill();
