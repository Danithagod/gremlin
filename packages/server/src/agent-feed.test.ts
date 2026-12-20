import path from "node:path";
import os from "node:os";
import { describe, expect, it } from "vitest";
import { AgentFeed, gremlinCalls, toolInput } from "./agent-feed.js";

const dir = path.join(os.tmpdir(), "voice-app");
const other = path.join(os.tmpdir(), "elsewhere");
const at = (n: number) => 1_800_000_000_000 + n;
const ev = (type: string, data: Record<string, unknown>, n: number, where: string | null = dir) => ({
  type, created: at(n), ...(where ? { location: { directory: where } } : {}), data: { sessionID: "ses_1", ...data },
});

describe("AgentFeed (the coding agent's session in the Studio)", () => {
  it("follows this folder's session: prompt, thinking, message, tool calls, busy and idle", () => {
    const feed = new AgentFeed(dir, { XDG_STATE_HOME: path.join(os.tmpdir(), "no-opencode") });
    feed.handle(ev("session.created", { slug: "brave-fox", model: { id: "auto", providerID: "nexus-fireworks" } }, 0));
    feed.handle(ev("session.execution.started", {}, 1, null));
    expect(feed.snapshot().session).toMatchObject({ title: "brave-fox", model: "nexus-fireworks/auto", busySince: at(1) });
    feed.handle(ev("session.inbox.enqueued", { inboxID: "in_1", item: { type: "user", payload: { text: "Test the app" } } }, 2));
    feed.handle(ev("session.reasoning.started", { assistantMessageID: "m1", ordinal: 0 }, 3));
    feed.handle(ev("session.reasoning.delta", { assistantMessageID: "m1", ordinal: 0, delta: "First the " }, 4));
    // A key-shaped value, built at run time so no key-like text sits in the repo.
    const fake = ["fw", "abcdef123"].join("_");
    feed.handle(ev("session.reasoning.delta", { assistantMessageID: "m1", ordinal: 0, delta: `routes, key ${fake}` }, 5));
    feed.handle(ev("session.tool.input.started", { id: "c1", name: "read" }, 6));
    feed.handle(ev("session.tool.called", { id: "c1", input: { path: path.join(dir, "src", "app.ts") } }, 7));
    feed.handle(ev("session.tool.success", { id: "c1", content: [{ type: "text", text: "export const app = 1;" }] }, 8));
    feed.handle(ev("session.tool.input.started", { id: "c2", name: "execute" }, 9));
    feed.handle(ev("session.tool.called", { id: "c2", input: { code: "await tools.gremlin.gremlin_observe({}); await tools['gremlin'].gremlin_act({})" } }, 10));
    feed.handle(ev("session.tool.progress", { id: "c2", metadata: { toolCalls: [{ tool: "gremlin_observe", status: "completed" }, { tool: "gremlin_act", status: "running" }] } }, 11));
    // Another folder's session is not shown.
    feed.handle({ ...ev("session.text.started", { assistantMessageID: "x", ordinal: 0 }, 12, other), data: { sessionID: "ses_2", assistantMessageID: "x", ordinal: 0 } });

    const items = feed.snapshot().items;
    expect(items.map((i) => i.kind)).toEqual(["user", "thinking", "tool", "tool"]);
    expect(items[1]!.text).toBe("First the routes, key fw_<redacted>");
    expect(items[1]!.streaming).toBe(true);
    expect(items[2]).toMatchObject({ name: "read", status: "done", text: `./src${path.sep}app.ts`, output: "export const app = 1;" });
    expect(items[3]!.gremlin).toEqual([{ tool: "gremlin_observe", status: "completed" }, { tool: "gremlin_act", status: "running" }]);

    feed.handle(ev("session.execution.succeeded", {}, 13, null));
    const done = feed.snapshot();
    expect(done.session).toMatchObject({ busySince: null, idleAt: at(13), outcome: "succeeded" });
    expect(done.items.find((i) => i.id === "c2")!.status).toBe("done");
    expect(done.items.some((i) => i.streaming)).toBe(false);
  });

  it("summarises tool inputs and finds the Gremlin calls in code-mode scripts", () => {
    expect(toolInput("shell", { command: "npm run dev" })).toBe("npm run dev");
    expect(toolInput("grep", { pattern: "useAuth", path: "web/src" })).toBe("useAuth in web/src");
    expect(gremlinCalls("const a = await tools.gremlin.gremlin_open({}); tools[\"gremlin\"].gremlin_design({})")).toEqual(["gremlin_open", "gremlin_design"]);
  });
});

describe("AgentFeed.prompt (the Studio's Fix button)", () => {
  it("queues the message into this folder's session on OpenCode's server, with its password", async () => {
    const fs = await import("node:fs");
    const http = await import("node:http");
    const state = fs.mkdtempSync(path.join(os.tmpdir(), "oc-state-"));
    const got: { url: string; auth: string; body: string }[] = [];
    const server = http.createServer((req, res) => {
      const url = req.url ?? "";
      if (req.method === "GET" && url.startsWith("/api/session?")) {
        res.setHeader("content-type", "application/json");
        return res.end(JSON.stringify({ data: [{ id: "ses_1", title: "t", location: { directory: dir }, time: { created: at(0), idle: at(1) } }] }));
      }
      if (req.method === "GET" && url.startsWith("/api/event")) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        return res.write(": open\n\n");
      }
      if (req.method === "POST" && url.startsWith("/api/session/ses_1/prompt")) {
        let body = "";
        req.on("data", (c) => (body += c));
        return req.on("end", () => {
          got.push({ url, auth: String(req.headers.authorization), body });
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ data: { id: "msg_1" } }));
        });
      }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ data: [] }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    fs.mkdirSync(path.join(state, "opencode"));
    fs.writeFileSync(path.join(state, "opencode", "service.json"), JSON.stringify({ url: `http://127.0.0.1:${port}`, password: "pw", pid: process.pid }));
    const feed = new AgentFeed(dir, { XDG_STATE_HOME: state });
    try {
      expect(await feed.prompt("too early")).toMatchObject({ ok: false, code: "no-agent" });
      feed.start();
      for (let i = 0; i < 50 && !(feed.snapshot().connected && feed.snapshot().session); i++) await new Promise((r) => setTimeout(r, 40));
      expect(await feed.prompt("Fix Gremlin finding GR-002")).toEqual({ ok: true, sessionId: "ses_1" });
      expect(got).toHaveLength(1);
      expect(got[0]!.auth).toBe("Basic " + Buffer.from("opencode:pw").toString("base64"));
      expect(JSON.parse(got[0]!.body)).toEqual({ text: "Fix Gremlin finding GR-002", delivery: "queue" });
      expect(decodeURIComponent(got[0]!.url)).toContain(`location[directory]=${dir}`);
    } finally {
      feed.stop();
      server.closeAllConnections();
      server.close();
      fs.rmSync(state, { recursive: true, force: true });
    }
  });
});
