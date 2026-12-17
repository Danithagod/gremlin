// Install test (PRD §15.4): install the packed tarball into a fresh folder with npm and with Bun,
// then drive the installed binary as an agent would: MCP over stdio, a run against the demo shop
// with no model calls, wait, findings, replay, report, the Studio page, and stop.
//
// Usage: node scripts/pack.mjs && node scripts/install-test.mjs [npm|bun]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const version = JSON.parse(fs.readFileSync(path.join(ROOT, "apps", "cli", "package.json"), "utf8")).version;
const TGZ = path.join(ROOT, ".pack", `gremlin-test-${version}.tgz`);
const SHOP_PORT = 4388;
const managers = process.argv[2] ? [process.argv[2]] : ["npm", "bun"];

if (!fs.existsSync(TGZ)) throw new Error(`No ${TGZ}. Run: node scripts/pack.mjs`);
// No key in this test: the run uses detectors only.
const env = { ...process.env, GREMLIN_LLM_API_KEY: "" };
delete env.GREMLIN_LLM_API_KEY;

const sh = (cmd, cwd) => execSync(cmd, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "  ok  " : "  FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) failures += 1;
};

const shop = spawn(process.execPath, [path.join(ROOT, "apps", "buggy-shop", "server.mjs")], {
  env: { ...env, PORT: String(SHOP_PORT), BUGS: "on" },
  stdio: ["ignore", "pipe", "ignore"],
  windowsHide: true,
});
await new Promise((r) => shop.stdout.once("data", r));

try {
  for (const pm of managers) {
    console.log(`\n${pm}: installing ${path.basename(TGZ)}`);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `gremlin-install-${pm}-`));
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "my-app", version: "1.0.0", private: true }));
    const t0 = Date.now();
    sh(pm === "bun" ? `bun add "${TGZ}"` : `npm install --no-audit --no-fund "${TGZ}"`, dir);
    check("install", true, `${((Date.now() - t0) / 1000).toFixed(0)} s`);

    const bin = path.join(dir, "node_modules", "gremlin-test", "dist", "index.js");
    check("version", sh(`node "${bin}" --version`, dir).trim() === version);
    const init = sh(`node "${bin}" init --print`, dir);
    check("init prints the OpenCode command", init.includes("opencode mcp add gremlin -- npx gremlin-test mcp"));

    const client = new Client({ name: "install-test", version: "1" });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [bin, "mcp"], cwd: dir, env, stderr: "ignore" }));
    try {
      const { tools } = await client.listTools();
      check("ten tools with output schemas", tools.length === 10 && tools.every((t) => t.outputSchema), `${tools.length}`);

      const callTool = async (name, args) => {
        const r = await client.callTool({ name, arguments: args });
        if (r.isError) throw new Error(`${name}: ${r.content?.[0]?.text}`);
        return r.structuredContent;
      };
      const run = await callTool("gremlin_run", { url: `http://127.0.0.1:${SHOP_PORT}`, modes: ["explore", "chaos"], minutes: 1, steps: 30, modelCalls: 0 });
      check("run started", Boolean(run.runId), run.runId);

      const page = await fetch(run.studioUrl).then((r) => r.text());
      check("the Studio serves the run's page", page.includes('name="gremlin-token"'));

      let status;
      do status = await callTool("gremlin_wait", { runId: run.runId, timeoutSeconds: 45 });
      while (status.timedOut);
      check("run completed", status.state === "completed", `${status.budgets.steps.used} steps, ${status.findings.total} findings`);

      const { findings } = await callTool("gremlin_findings", { runId: run.runId, status: "confirmed" });
      check("confirmed findings", findings.length > 0, `${findings.length}`);
      if (findings.length) {
        const detail = await callTool("gremlin_finding", { runId: run.runId, findingId: findings[0].id });
        check("repro script on disk", fs.existsSync(detail.reproScript));
        const replay = await callTool("gremlin_replay", { runId: run.runId, findingId: findings[0].id });
        check("replay from the installed package", replay.result === "still-broken", `${replay.reproduced}/${replay.attempts}`);
      }
      const report = await callTool("gremlin_report", { runId: run.runId });
      check("report written", fs.existsSync(report.htmlPath));
    } finally {
      await client.close();
    }
    const stopped = sh(`node "${bin}" stop`, dir);
    check("server stopped", stopped.startsWith("Stopped"), stopped.trim());
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
} finally {
  shop.kill();
}
console.log(failures ? `\n${failures} checks failed` : "\nAll checks passed");
process.exitCode = failures ? 1 : 0;
