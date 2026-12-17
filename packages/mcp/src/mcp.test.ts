/**
 * The MCP server end to end (PRD §15.2, §15.4): a real MCP client from the SDK, the real
 * project server on a temp folder, and the demo shop. No model calls (modelCalls: 0), so it
 * needs no key. Checks the tool list and schemas, every error code it can reach, the state
 * rules, and the whole loop: run → wait → findings → finding → replay → verdict → report.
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
import { createMcpServer, checkTargetUrl, errorCodeOf, ToolError } from "./index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SHOP_PORT = 4387;
const SHOP = `http://127.0.0.1:${SHOP_PORT}`;

let baseDir: string;
let shop: ChildProcess;
let launches = 0;
const closers: (() => void)[] = [];

async function launch(): Promise<string> {
  launches += 1;
  const token = newToken();
  const { url, port, close } = await serveStudio(new RunManager(baseDir), { port: 4390, token });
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
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-mcp-"));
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
  it("lists exactly the ten tools, each with input and output schemas", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "gremlin_finding",
      "gremlin_findings",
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
    expect(byName.gremlin_run!.inputSchema.required).toEqual(["url"]);
    expect(byName.gremlin_finding!.inputSchema.required).toEqual(["runId", "findingId"]);
    expect(byName.gremlin_verdict!.inputSchema.required).toEqual(["runId", "findingId", "decision"]);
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
});

describe("errors", () => {
  it("returns error codes as results, never throws", async () => {
    expect(errorCode(await call(client, "gremlin_run", { url: "not a url" }))).toBe("invalid-url");
    expect(errorCode(await call(client, "gremlin_run", { url: "https://example.com" }))).toBe("not-allowed");
    expect(errorCode(await call(client, "gremlin_status", { runId: "no-such-run" }))).toBe("not-found");
    expect(errorCode(await call(client, "gremlin_finding", { runId: "no-such-run", findingId: "GR-001" }))).toBe("not-found");
  });

  it("rejects arguments outside the schema", async () => {
    const r = await call(client, "gremlin_run", { url: SHOP, minutes: 0 });
    expect(r.isError).toBe(true);
  });
});

describe("the loop", () => {
  let runId = "";

  it("starts a run and refuses a second one while it goes", async () => {
    const r = await call(client, "gremlin_run", { url: SHOP, modes: ["explore", "chaos"], minutes: 1, steps: 40, modelCalls: 0 });
    expect(r.isError).toBeFalsy();
    runId = String(r.structuredContent!.runId);
    expect(r.structuredContent!.model).toBe("off");
    expect(String(r.structuredContent!.studioUrl)).toContain(`?run=${runId}`);
    expect(["starting", "running"]).toContain(r.structuredContent!.state);

    expect(errorCode(await call(client, "gremlin_run", { url: SHOP }))).toBe("busy");
    expect(errorCode(await call(client, "gremlin_report", { runId }))).toBe("not-finished");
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
