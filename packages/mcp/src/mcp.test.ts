/**
 * The MCP server end to end (PRD §15.2, §15.4): a real MCP client from the SDK, the real
 * project server on a temp folder, and the demo shop. Gremlin never runs without a model, so
 * the test server gets a stand-in adapter (tests only) that answers every request with
 * nothing usable: the brain then uses its code-only answers, and no key is needed. Checks the
 * tool list and schemas, every error code it can reach, the state rules, the run loop
 * (run → wait → findings → finding → replay → verdict → report) and an agent session
 * (open → observe → act → flag → finish → findings).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { RunManager, serveStudio, newToken, writeServerInfo, findServer } from "@gremlin/server";
import { createMcpServer, checkTargetUrl, errorCodeOf, IMAGES_PER_RUN, routeTimeoutMs, ToolError } from "./index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SHOP_PORT = 4387;
const SHOP = `http://127.0.0.1:${SHOP_PORT}`;

let baseDir: string;
let shop: ChildProcess;
let launches = 0;
const closers: (() => void)[] = [];

/** Stands in for the model in tests: every answer is empty, so tasks fall back to code. */
type ModelAdapter = NonNullable<NonNullable<ConstructorParameters<typeof RunManager>[1]>["adapter"]>;
const standIn: ModelAdapter = {
  name: "test-stand-in",
  async complete() {
    return { text: "", finishReason: "stop", servedModel: "test", promptTokens: 0, completionTokens: 0, generationMs: 1 };
  },
};

async function launch(): Promise<string> {
  launches += 1;
  const token = newToken();
  const { url, port, close } = await serveStudio(new RunManager(baseDir, { adapter: standIn }), { port: 4390, token });
  closers.push(close);
  writeServerInfo(baseDir, { url, port, pid: process.pid, version: "test", token, startedAt: new Date().toISOString() });
  return url;
}

async function connect(launchServer = launch): Promise<Client> {
  const server = createMcpServer({ baseDir, version: "test", launchServer });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(b);
  return client;
}

type Result = { isError?: boolean; structuredContent?: Record<string, unknown>; content: { type: string; text?: string }[] };
const call = (client: Client, name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args }) as Promise<Result>;
const errorCode = (r: Result) => errorCodeOf(r);

let client: Client;

beforeAll(async () => {
  // The project folder is the parent of .gremlin (gremlin.config.json is written there).
  baseDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-mcp-")), ".gremlin");
  fs.mkdirSync(baseDir);
  shop = spawn(process.execPath, [path.join(ROOT, "apps", "buggy-shop", "server.mjs")], {
    env: { ...process.env, PORT: String(SHOP_PORT), BUGS: "on" },
    stdio: ["ignore", "pipe", "ignore"],
    windowsHide: true,
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("demo shop did not start")), 10_000);
    shop.stdout!.once("data", () => {
      clearTimeout(timer);
      resolve();
    });
  });
  client = await connect();
}, 30_000);

afterAll(() => {
  for (const close of closers) close();
  shop?.kill();
});

describe("tool list", () => {
  it("lists exactly the twenty-one tools, each with input and output schemas", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "gremlin_act",
      "gremlin_app",
      "gremlin_declare",
      "gremlin_design",
      "gremlin_design_reference",
      "gremlin_design_system",
      "gremlin_finding",
      "gremlin_findings",
      "gremlin_finish",
      "gremlin_flag",
      "gremlin_observe",
      "gremlin_open",
      "gremlin_plan",
      "gremlin_replay",
      "gremlin_report",
      "gremlin_run",
      "gremlin_runs",
      "gremlin_status",
      "gremlin_stop",
      "gremlin_verdict",
      "gremlin_wait",
    ]);
    for (const tool of tools) {
      expect(tool.description?.length, tool.name).toBeGreaterThan(30);
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.outputSchema?.type, tool.name).toBe("object");
    }
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    // No url: they use the address Gremlin is pointed at (gremlin_app).
    expect(byName.gremlin_run!.inputSchema.required ?? []).toEqual([]);
    expect(byName.gremlin_app!.inputSchema.required ?? []).toEqual([]);
    expect(byName.gremlin_finding!.inputSchema.required).toEqual(["runId", "findingId"]);
    expect(byName.gremlin_verdict!.inputSchema.required).toEqual(["runId", "findingId", "decision"]);
    expect(byName.gremlin_open!.inputSchema.required ?? []).toEqual([]);
    expect(byName.gremlin_flag!.inputSchema.required).toEqual(["runId", "title", "expected", "actual", "check"]);
  });

  it("started the project server once and wrote server.json", async () => {
    await call(client, "gremlin_runs", {});
    expect(launches).toBe(1);
    expect(await findServer(baseDir)).not.toBeNull();
  });
});

describe("target addresses", () => {
  it("allows local addresses and refuses others unless listed", () => {
    expect(checkTargetUrl("http://localhost:3000").host).toBe("localhost:3000");
    expect(checkTargetUrl("http://app.localhost/").hostname).toBe("app.localhost");
    expect(() => checkTargetUrl("https://example.com", {})).toThrow(ToolError);
    expect(checkTargetUrl("https://staging.example.com/x", { GREMLIN_ALLOW_ORIGINS: "https://staging.example.com" }).pathname).toBe("/x");
    expect(() => checkTargetUrl("ftp://localhost")).toThrow(/http/);
  });

  it("gives browser-driven calls 120 s and everything else 30 s", () => {
    expect(routeTimeoutMs("/api/runs/abc/agent")).toBe(120_000);
    expect(routeTimeoutMs("/api/findings/GR-001/replay?runId=abc")).toBe(120_000);
    expect(routeTimeoutMs("/api/runs/abc")).toBe(30_000);
    expect(routeTimeoutMs("/api/runs/abc/findings")).toBe(30_000);
    expect(routeTimeoutMs("/api/runs/abc/report")).toBe(30_000);
  });

  it("says so when the running server is a different version", async () => {
    const http = await import("node:http");
    const srv = http.createServer((req, res) => {
      if (req.url === "/api/status") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ gremlin: true, tokenOk: true }));
        return;
      }
      // An older server without the route: Hono's bare 404, no code.
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("404 Not Found");
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    const port = (srv.address() as { port: number }).port;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-version-"));
    const token = newToken();
    writeServerInfo(dir, { url: `http://127.0.0.1:${port}/`, port, pid: process.pid, version: "0.0.1", token, startedAt: new Date().toISOString() });
    const server = createMcpServer({ baseDir: dir, version: "0.2.0", launchServer: async () => `http://127.0.0.1:${port}/` });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const old = new Client({ name: "test", version: "1" });
    await old.connect(b);
    try {
      const r = await call(old, "gremlin_status", { runId: "no-such-run" });
      expect(errorCode(r)).toBe("server-unavailable");
      expect(r.content[0]?.text).toMatch(/version 0\.0\.1/);
      expect(r.content[0]?.text).toMatch(/Restart it/);
    } finally {
      await old.close().catch(() => {});
      srv.close();
    }
  });
});

describe("errors", () => {
  it("returns error codes as results, never throws", async () => {
    expect(errorCode(await call(client, "gremlin_run", { url: "not a url" }))).toBe("invalid-url");
    expect(errorCode(await call(client, "gremlin_run", { url: "https://example.com" }))).toBe("not-allowed");
    expect(errorCode(await call(client, "gremlin_status", { runId: "no-such-run" }))).toBe("not-found");
    expect(errorCode(await call(client, "gremlin_finding", { runId: "no-such-run", findingId: "GR-001" }))).toBe("not-found");
    // An agent command for a run that does not exist is not-found, not a hang and not invalid-input.
    expect(errorCode(await call(client, "gremlin_observe", { runId: "no-such-run" }))).toBe("not-found");
    // A run id that would be a path is refused before it reaches the server, saying what a run id is.
    const asPath = await call(client, "gremlin_status", { runId: "../../etc" });
    expect(errorCode(asPath)).toBe("invalid-input");
    expect(JSON.stringify(asPath.content)).toMatch(/Not a run id/);
  });

  it("rejects arguments outside the schema", async () => {
    const r = await call(client, "gremlin_run", { url: SHOP, minutes: 0 });
    expect(r.isError).toBe(true);
    expect((await call(client, "gremlin_run", { url: SHOP, modelCalls: 0 })).isError).toBe(true);
  });

  it("refuses to open a session when the app does not answer", async () => {
    // The pre-start check (the same one as /api/check) fails fast instead of letting the
    // engine fail inside the browser with a worse error.
    const r = await call(client, "gremlin_open", { url: "http://127.0.0.1:9/" });
    expect(errorCode(r)).toBe("app-not-ready");
    expect(r.content[0]?.text).toMatch(/dev server|answered/i);
  }, 20_000);

  it("refuses to run without a model", async () => {
    const saved = { key: process.env.GREMLIN_LLM_API_KEY, brain: process.env.GREMLIN_BRAIN, state: process.env.XDG_STATE_HOME };
    delete process.env.GREMLIN_LLM_API_KEY;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-nomodel-"));
    // No OpenCode server either: point its state folder somewhere empty.
    process.env.XDG_STATE_HOME = dir;
    const token = newToken();
    const { url, port, close } = await serveStudio(new RunManager(dir), { port: 4392, token });
    closers.push(close);
    writeServerInfo(dir, { url, port, pid: process.pid, version: "test", token, startedAt: new Date().toISOString() });
    const server = createMcpServer({ baseDir: dir, version: "test", launchServer: async () => url });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const bare = new Client({ name: "test", version: "1" });
    await bare.connect(b);
    try {
      expect(errorCode(await call(bare, "gremlin_run", { url: SHOP }))).toBe("no-model");
      expect(errorCode(await call(bare, "gremlin_open", { url: SHOP }))).toBe("no-model");
    } finally {
      if (saved.key !== undefined) process.env.GREMLIN_LLM_API_KEY = saved.key;
      if (saved.brain !== undefined) process.env.GREMLIN_BRAIN = saved.brain;
      if (saved.state !== undefined) process.env.XDG_STATE_HOME = saved.state;
      else delete process.env.XDG_STATE_HOME;
    }
  });
});

describe("the loop", () => {
  let runId = "";

  it("starts a run and refuses a second one while it goes", async () => {
    const r = await call(client, "gremlin_run", { url: SHOP, modes: ["explore", "chaos"], minutes: 1, steps: 40 });
    expect(r.isError).toBeFalsy();
    runId = String(r.structuredContent!.runId);
    expect(String(r.structuredContent!.studioUrl)).toContain(`?run=${runId}`);
    expect(["starting", "running"]).toContain(r.structuredContent!.state);

    expect(errorCode(await call(client, "gremlin_run", { url: SHOP }))).toBe("busy");
    expect(errorCode(await call(client, "gremlin_report", { runId }))).toBe("not-finished");
    // The run's address is now where Gremlin points: the agent pointed it, the Studio follows.
    const app = await call(client, "gremlin_app", {});
    expect(app.isError, app.content[0]?.text).toBeFalsy();
    expect(app.structuredContent!.target).toMatchObject({ url: `${SHOP}/`, from: "agent" });
    expect(app.structuredContent!.toStart).toEqual([]);
    expect(app.structuredContent!.studioUrl).toBe(`${(await findServer(baseDir))!.url.replace(/\/$/, "")}/`);
    expect(errorCode(await call(client, "gremlin_verdict", { runId, findingId: "GR-001", decision: "bug" }))).toBe("not-finished");
  });

  it("is the same run the Studio sees", async () => {
    const info = await findServer(baseDir);
    const res = await fetch(new URL(`/api/runs/${runId}`, info!.url));
    expect(res.ok).toBe(true);
    // A second MCP server attaches to the same project server instead of starting one.
    const second = await connect(async () => {
      throw new Error("should attach, not launch");
    });
    const s = await call(second, "gremlin_status", { runId });
    expect(s.isError).toBeFalsy();
    expect(s.structuredContent!.runId).toBe(runId);
    expect(launches).toBe(1);
  });

  it("waits until the run is final", async () => {
    let r: Result;
    do {
      r = await call(client, "gremlin_wait", { runId });
      expect(r.isError).toBeFalsy();
    } while (r.structuredContent!.timedOut);
    const s = r.structuredContent!;
    expect(s.final).toBe(true);
    expect(s.state).toBe("completed");
    expect((s.budgets as { steps: { used: number; limit: number } }).steps.limit).toBe(40);
    expect((s.findings as { total: number }).total).toBeGreaterThan(0);
  }, 240_000);

  it("lists, details, replays, judges and reports a confirmed finding", async () => {
    const list = await call(client, "gremlin_findings", { runId, status: "confirmed" });
    expect(list.isError).toBeFalsy();
    const findings = list.structuredContent!.findings as { id: string; status: string }[];
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((f) => f.status === "confirmed")).toBe(true);

    const id = findings[0]!.id;
    const detail = await call(client, "gremlin_finding", { runId, findingId: id });
    expect(detail.isError).toBeFalsy();
    const d = detail.structuredContent!;
    expect((d.steps as string[]).length).toBeGreaterThan(0);
    expect(path.isAbsolute(String(d.reproScript))).toBe(true);
    expect(fs.existsSync(String(d.reproScript))).toBe(true);
    // The brief (PRD §12.1): how to check a fix always; hypothesis and suspects are labelled guesses.
    expect(String((d.check as { tool: string }).tool)).toContain(`gremlin_replay {runId: "${runId}"`);
    expect(Array.isArray(d.suspects)).toBe(true);
    for (const s of d.suspects as { file: string }[]) expect(path.isAbsolute(s.file)).toBe(true);
    expect(detail.content[0]!.type === "text" && detail.content[0]!.text).toContain("Check a fix:");

    const replay = await call(client, "gremlin_replay", { runId, findingId: id });
    expect(replay.isError).toBeFalsy();
    expect(replay.structuredContent!.result).toBe("still-broken");

    const verdict = await call(client, "gremlin_verdict", { runId, findingId: id, decision: "bug", note: "test" });
    expect(verdict.structuredContent).toEqual({ runId, findingId: id, decision: "bug", recorded: true });
    const after = await call(client, "gremlin_finding", { runId, findingId: id });
    expect(after.structuredContent!.verdict).toBe("bug");

    const report = await call(client, "gremlin_report", { runId });
    expect(report.isError).toBeFalsy();
    expect(fs.existsSync(String(report.structuredContent!.htmlPath))).toBe(true);

    const stop = await call(client, "gremlin_stop", { runId });
    expect(stop.structuredContent).toEqual({ runId, state: "completed", stopped: false });

    const runs = await call(client, "gremlin_runs", { limit: 5 });
    expect((runs.structuredContent!.runs as { runId: string }[])[0]!.runId).toBe(runId);
  }, 180_000);
});

describe("an agent session", () => {
  let runId = "";
  type Obs = { actions: { id: string; label: string; kind: string }[]; screenshot: string | null; url: string; text: string };

  it("opens the app it is pointed at (no url) and shows the first screen with a screenshot", async () => {
    // The earlier run pointed Gremlin at the shop; without a url the session opens there.
    const r = await call(client, "gremlin_open", { minutes: 5 });
    expect(r.isError, r.content[0]?.text).toBeFalsy();
    runId = String(r.structuredContent!.runId);
    const obs = r.structuredContent as unknown as Obs;
    expect(obs.actions.some((a) => a.label === 'Click "View details"')).toBe(true);
    expect(obs.screenshot && fs.existsSync(obs.screenshot)).toBe(true);
    expect(r.content.some((c) => c.type === "image")).toBe(true);
    expect(errorCode(await call(client, "gremlin_run", { url: SHOP }))).toBe("busy");
  }, 60_000);

  it("acts on the agent's choices and refuses unknown actions", async () => {
    expect(errorCode(await call(client, "gremlin_act", { runId, actionId: "nope" }))).toBe("invalid-input");
    // An address on another origin is refused with a reason, not silently blocked in the browser.
    const away = await call(client, "gremlin_act", { runId, goto: "https://gremlin-check.invalid/" });
    expect(errorCode(away)).toBe("not-allowed");
    expect(away.content[0]?.text).toMatch(/outside this session/);
    const obs = (await call(client, "gremlin_observe", { runId, screenshot: false })).structuredContent as unknown as Obs;
    expect(obs.screenshot).toBeNull();
    const search = obs.actions.find((a) => a.kind === "fill" && /search/i.test(a.label));
    expect(search).toBeTruthy();
    // Bug F05 (search is case-sensitive): "aurora" finds nothing.
    const act = await call(client, "gremlin_act", { runId, actionId: search!.id, value: "aurora" });
    expect(act.isError, act.content[0]?.text).toBeFalsy();
    expect(act.structuredContent!.actionLabel).toBe('Fill "Search" with aurora');
  }, 60_000);

  it("flags what the agent saw, with a check Gremlin can replay", async () => {
    const real = await call(client, "gremlin_flag", {
      runId, title: "Lower-case search finds nothing", expected: "Searching aurora lists the Aurora Lamp", actual: "No products",
      severity: "medium", check: { kind: "text", text: "Aurora Lamp", shouldBe: "visible" },
    });
    expect(real.isError, real.content[0]?.text).toBeFalsy();
    // A wrong claim: the heading is there, so its check holds and it must not be confirmed.
    const wrong = await call(client, "gremlin_flag", {
      runId, title: "Products heading is missing", expected: "The page shows All products", actual: "No heading",
      check: { kind: "text", text: "All products", shouldBe: "visible" },
    });
    expect(wrong.isError).toBeFalsy();
  });

  it("keeps the project's declared claims in gremlin.properties.json", async () => {
    const empty = await call(client, "gremlin_declare", {});
    expect(empty.structuredContent!.claims).toEqual([]);
    const added = await call(client, "gremlin_declare", { page: "/cart", claim: "The badge equals the number of cart rows" });
    expect(added.isError, added.content[0]?.text).toBeFalsy();
    expect(added.structuredContent!.claims).toEqual([{ id: "D1", page: "/cart", claim: "The badge equals the number of cart rows" }]);
    const file = path.join(path.dirname(baseDir), "gremlin.properties.json");
    expect(JSON.parse(fs.readFileSync(file, "utf8")).properties).toHaveLength(1);
    expect(errorCode(await call(client, "gremlin_declare", { page: "cart", claim: "x" }))).toBe("invalid-input");
    expect(errorCode(await call(client, "gremlin_declare", { claim: "no page" }))).toBe("invalid-input");
    const removed = await call(client, "gremlin_declare", { remove: "D1" });
    expect(removed.structuredContent!.claims).toEqual([]);
    fs.rmSync(file, { force: true });
  });

  it("reviews the design of the screen it is on", async () => {
    const ref = await call(client, "gremlin_design_reference", {});
    expect(ref.structuredContent!.configured).toBe(false);
    const set = await call(client, "gremlin_design_reference", { notes: "Body text 16px; 8px grid; radius 10 on cards" });
    expect(set.structuredContent!.configured).toBe(true);
    expect(fs.existsSync(path.join(path.dirname(baseDir), "gremlin.config.json"))).toBe(true);
    expect(errorCode(await call(client, "gremlin_design_reference", { tokens: ["../outside.css"] }))).toBe("invalid-input");

    const r = await call(client, "gremlin_design", { runId, phone: true });
    expect(r.isError, r.content[0]?.text).toBeFalsy();
    const d = r.structuredContent as { factsMeasured: number; modelReviewed: boolean; screenshot: string | null; issues: { facts: unknown[]; viewports: string[]; crop: string | null }[] };
    // The stand-in model answers nothing usable: every measured fact stands as its own issue.
    expect(d.modelReviewed).toBe(false);
    expect(d.issues.length).toBeGreaterThan(0);
    expect(d.issues.every((i) => i.facts.length === 1)).toBe(true);
    expect(new Set(d.issues.flatMap((i) => i.viewports))).toEqual(new Set(["1280x800", "390x844"]));
    expect(d.screenshot && fs.existsSync(d.screenshot)).toBe(true);
    // One picture at most, so code-mode scripts that call it on many pages stay small.
    expect(r.content.filter((c) => c.type === "image").length).toBe(1);
    // The viewport was put back.
    const obs = await call(client, "gremlin_observe", { runId, screenshot: false });
    expect(obs.isError).toBeFalsy();
  }, 120_000);

  it("stops attaching screenshots after the run's budget, unless the agent asks for one", async () => {
    let withoutImage: Result | null = null;
    for (let i = 0; i <= IMAGES_PER_RUN && !withoutImage; i++) {
      const r = await call(client, "gremlin_observe", { runId });
      if (!r.content.some((c) => c.type === "image")) withoutImage = r;
    }
    expect(withoutImage, "a screenshot was attached to every observation").not.toBeNull();
    expect(withoutImage!.content[0]?.text).toMatch(/not attached.*\.png/);
    const asked = await call(client, "gremlin_observe", { runId, screenshot: true });
    expect(asked.content.some((c) => c.type === "image")).toBe(true);
  }, 60_000);

  it("finishes, then confirms only the real bug", async () => {
    const fin = await call(client, "gremlin_finish", { runId });
    expect(fin.isError, fin.content[0]?.text).toBeFalsy();
    expect(errorCode(await call(client, "gremlin_act", { runId, reload: true }))).toBe("closed");
    let r: Result;
    do r = await call(client, "gremlin_wait", { runId });
    while (r.structuredContent!.timedOut);
    expect(r.structuredContent!.state).toBe("completed");
    const all = (await call(client, "gremlin_findings", { runId })).structuredContent!.findings as { title: string; status: string }[];
    expect(all.find((f) => f.title === "Lower-case search finds nothing")?.status).toBe("confirmed");
    expect(all.find((f) => f.title === "Products heading is missing")?.status).not.toBe("confirmed");
  }, 240_000);
});
