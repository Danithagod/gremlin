// Install test (PRD §15.4): install the packed tarball into a fresh folder with npm and with Bun,
// then drive the installed binary as an agent would, over MCP on stdio.
//  - Always: the tool list, the design reference tool, and that runs refuse to start without a
//    model (Gremlin never runs without one).
//  - With GREMLIN_LLM_API_KEY set: an agent session against the demo shop (open, observe, act,
//    flag, design, finish), wait, findings, replay, report, the Studio page, and stop.
//
// Usage: node scripts/pack.mjs && node --env-file=.env scripts/install-test.mjs [npm|bun]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const version = JSON.parse(fs.readFileSync(path.join(ROOT, "apps", "cli", "package.json"), "utf8")).version;
const TGZ = path.join(ROOT, ".pack", `gremlin-tester-${version}.tgz`);
const SHOP_PORT = 4388;
const managers = process.argv[2] ? [process.argv[2]] : ["npm", "bun"];

if (!fs.existsSync(TGZ)) throw new Error(`No ${TGZ}. Run: node scripts/pack.mjs`);
const keyed = Boolean(process.env.GREMLIN_LLM_API_KEY) && process.env.GREMLIN_BRAIN?.toLowerCase() !== "off";
const env = { ...process.env };
const noKey = { ...process.env };
delete noKey.GREMLIN_LLM_API_KEY;
// No OpenCode server either (it is a model too): point its state folder somewhere empty.
noKey.XDG_STATE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-nomodel-"));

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

    const bin = path.join(dir, "node_modules", "gremlin-tester", "dist", "index.js");
    check("version", sh(`node "${bin}" --version`, dir).trim() === version);
    const init = sh(`node "${bin}" init --print`, dir);
    // A project install is pinned to its exact version (security audit, 21 Dec 2026).
    check("init prints the OpenCode command", init.includes(`opencode mcp add gremlin -- npx -y gremlin-tester@${version} mcp`));

    const shop = `http://127.0.0.1:${SHOP_PORT}`;
    const connect = async (childEnv) => {
      const client = new Client({ name: "install-test", version: "1" });
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [bin, "mcp"], cwd: dir, env: childEnv, stderr: "ignore" }));
      return client;
    };
    const tool = (client) => async (name, args) => {
      const r = await client.callTool({ name, arguments: args });
      if (r.isError) throw new Error(`${name}: ${r.content?.[0]?.text}`);
      return r;
    };

    // Without a key: the tools are there, and nothing runs.
    let client = await connect(noKey);
    try {
      const { tools } = await client.listTools();
      check("twenty-one tools with output schemas", tools.length === 21 && tools.every((t) => t.outputSchema), `${tools.length}`);
      const refused = await client.callTool({ name: "gremlin_open", arguments: { url: shop } });
      check("no model, no session", refused.isError && /no-model/.test(refused.content?.[0]?.text ?? ""), refused.content?.[0]?.text?.slice(0, 60));
      const ref = (await tool(client)("gremlin_design_reference", { notes: "Inter for text; 8px grid" })).structuredContent;
      check("design reference saved", ref.configured && fs.existsSync(path.join(dir, "gremlin.config.json")));
    } finally {
      await client.close();
    }
    sh(`node "${bin}" stop`, dir);

    if (!keyed) {
      console.log("  --   no GREMLIN_LLM_API_KEY: skipped the agent session (run with node --env-file=.env)");
    } else {
      client = await connect(env);
      try {
        const call = tool(client);
        const open = (await call("gremlin_open", { url: shop, minutes: 5 })).structuredContent;
        check("session opened", Boolean(open.runId), open.runId);
        const runId = open.runId;
        const page = await fetch(open.studioUrl).then((r) => r.text()).catch(() => "");
        check("the Studio serves the session's page", page.includes('name="gremlin-token"'));
        const search = open.actions.find((a) => a.kind === "fill" && /search/i.test(a.label));
        await call("gremlin_act", { runId, actionId: search.id, value: "aurora" });
        await call("gremlin_flag", {
          runId, title: "Lower-case search finds nothing", expected: "aurora lists the Aurora Lamp", actual: "No products",
          check: { kind: "text", text: "Aurora Lamp", shouldBe: "visible" },
        });
        await call("gremlin_act", { runId, goto: "/" });
        const design = await call("gremlin_design", { runId });
        check("design review", design.structuredContent.factsMeasured > 0 && design.content.some((c) => c.type === "image"),
          `${design.structuredContent.issues.length} issue(s), model ${design.structuredContent.modelReviewed ? "reviewed" : "gave no answer"}`);
        await call("gremlin_finish", { runId });
        let status;
        do status = (await call("gremlin_wait", { runId, timeoutSeconds: 45 })).structuredContent;
        while (status.timedOut);
        check("session completed", status.state === "completed", `${status.budgets.steps.used} steps, ${status.findings.total} findings`);
        const { findings } = (await call("gremlin_findings", { runId, status: "confirmed" })).structuredContent;
        const flagged = findings.find((f) => f.title === "Lower-case search finds nothing");
        check("the flagged bug was confirmed", Boolean(flagged), `${findings.length} confirmed`);
        if (flagged) {
          const detail = (await call("gremlin_finding", { runId, findingId: flagged.id })).structuredContent;
          check("repro script on disk", fs.existsSync(detail.reproScript));
          const replay = (await call("gremlin_replay", { runId, findingId: flagged.id })).structuredContent;
          check("replay from the installed package", replay.result === "still-broken", `${replay.reproduced}/${replay.attempts}`);
        }
        const report = (await call("gremlin_report", { runId })).structuredContent;
        check("report written, with a design section", fs.existsSync(report.htmlPath) && fs.readFileSync(report.htmlPath, "utf8").includes("<h2>Design</h2>"));
      } finally {
        await client.close();
      }
      const stopped = sh(`node "${bin}" stop`, dir);
      check("server stopped", stopped.startsWith("Stopped"), stopped.trim());
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
} finally {
  shop.kill();
}
console.log(failures ? `\n${failures} checks failed` : "\nAll checks passed");
process.exitCode = failures ? 1 : 0;
