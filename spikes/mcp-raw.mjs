import { spawn } from "node:child_process";
const child = spawn(process.execPath, ["../apps/cli/dist/index.js", "mcp"], { stdio: ["pipe", "pipe", "pipe"] });
child.stderr.on("data", (d) => console.log("[stderr]", String(d).slice(0, 500)));
child.stdout.on("data", (d) => console.log("[stdout]", String(d).slice(0, 800)));
child.on("exit", (c) => console.log("[exit]", c));
setTimeout(() => {
  console.log("sending initialize…");
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "smoke", version: "1" } } }) + "\n");
}, 800);
setTimeout(() => { child.kill(); }, 5000);
