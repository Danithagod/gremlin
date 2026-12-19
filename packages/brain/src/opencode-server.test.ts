import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { capVariant, createOpencodeServerAdapter, findOpencodeService } from "./adapters/opencode-server.js";
import { modelConfigured, resolveBrainKind } from "./index.js";

const PASSWORD = "pw-secret-123";
const dirs: string[] = [];
const servers: http.Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tempDir() {
  const d = mkdtempSync(path.join(tmpdir(), "gremlin-oc-test-"));
  dirs.push(d);
  return d;
}

/** A state folder holding OpenCode's service file. */
function stateHome(service: Record<string, unknown> | null) {
  const home = tempDir();
  if (service) {
    mkdirSync(path.join(home, "opencode"), { recursive: true });
    writeFileSync(path.join(home, "opencode", "service.json"), JSON.stringify(service));
  }
  return home;
}

interface Seen { method: string; url: string; auth?: string; body: any }

/** A stand-in for OpenCode's server. `agentAfter` empty agent lists come before Gremlin's agent shows up. */
async function fakeOpencode(opts: { agentAfter?: number; sessionAgent?: string; generate?: (body: any) => { status: number; body: unknown } } = {}) {
  const seen: Seen[] = [];
  let agentCalls = 0;
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : undefined;
      seen.push({ method: req.method!, url: req.url!, auth: req.headers.authorization, body });
      const send = (status: number, payload?: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(payload === undefined ? "" : JSON.stringify(payload));
      };
      if (req.headers.authorization !== `Basic ${Buffer.from(`opencode:${PASSWORD}`).toString("base64")}`) return send(401, { message: "Authentication required" });
      if (req.method === "GET" && req.url!.startsWith("/api/agent?")) {
        agentCalls++;
        const ready = agentCalls > (opts.agentAfter ?? 0);
        return send(200, { data: [{ id: "build" }, ...(ready ? [{ id: "gremlin-brain" }] : [])] });
      }
      if (req.method === "POST" && req.url === "/api/session") return send(200, { data: { id: body.id, agent: opts.sessionAgent ?? body.agent } });
      if (req.method === "PATCH") return send(204);
      if (req.method === "POST" && /\/generate$/.test(req.url!)) {
        const out = opts.generate?.(body) ?? { status: 200, body: { data: { text: '{"ok":true}', tokens: { input: 130, output: 20, reasoning: 5, cache: { read: 800, write: 0 } }, cost: 0.0001 } } };
        return send(out.status, out.body);
      }
      send(404, {});
    });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, seen };
}

const req = { system: "Label the screen.", user: "URL /cart", maxTokens: 500, timeoutMs: 10_000 };

describe("finding OpenCode's background server", () => {
  it("reads the address and password from the service file", () => {
    const env = { XDG_STATE_HOME: stateHome({ url: "http://127.0.0.1:28894/", password: PASSWORD, pid: process.pid }) };
    expect(findOpencodeService(env)).toEqual({ url: "http://127.0.0.1:28894", password: PASSWORD });
  });

  it("ignores a missing file, a stopped server and a malformed file", () => {
    expect(findOpencodeService({ XDG_STATE_HOME: stateHome(null) })).toBeNull();
    expect(findOpencodeService({ XDG_STATE_HOME: stateHome({ url: "http://127.0.0.1:1", password: PASSWORD, pid: 2 ** 22 + 12345 }) })).toBeNull();
    expect(findOpencodeService({ XDG_STATE_HOME: stateHome({ url: "not a url", password: PASSWORD }) })).toBeNull();
  });

  it("is chosen when no key is set and the server is running; a key still means direct", () => {
    const running = stateHome({ url: "http://127.0.0.1:28894", password: PASSWORD, pid: process.pid });
    expect(resolveBrainKind({ XDG_STATE_HOME: running })).toBe("opencode");
    expect(modelConfigured({ XDG_STATE_HOME: running })).toBe(true);
    expect(resolveBrainKind({ XDG_STATE_HOME: running, GREMLIN_LLM_API_KEY: "k" })).toBe("direct");
    expect(resolveBrainKind({ XDG_STATE_HOME: running, GREMLIN_BRAIN: "off" })).toBe("off");
    expect(modelConfigured({ XDG_STATE_HOME: running, GREMLIN_BRAIN: "off" })).toBe(false);
    expect(resolveBrainKind({ XDG_STATE_HOME: stateHome(null) })).toBe("off");
    expect(modelConfigured({ XDG_STATE_HOME: stateHome(null) })).toBe(false);
  });
});

describe("the OpenCode server adapter", () => {
  it("picks the smallest output cap that fits, with reasoning off on request", () => {
    expect(capVariant(1, false)).toEqual({ id: "c1000", cap: 1000 });
    expect(capVariant(1200, false)).toEqual({ id: "c1500", cap: 1500 });
    expect(capVariant(6000, true)).toEqual({ id: "c6000n", cap: 6000 });
    expect(capVariant(12000, false)).toEqual({ id: "c12000", cap: 12000 });
    expect(capVariant(64000, false)).toEqual({ id: "c32000", cap: 32000 });
  });

  it("writes Gremlin's config, waits for its agent, opens an archived session per cap once, and maps the answer", async () => {
    const oc = await fakeOpencode({ agentAfter: 2 });
    const baseDir = tempDir();
    const adapter = createOpencodeServerAdapter({ service: { url: oc.url, password: PASSWORD }, env: {}, baseDir });
    expect(adapter.name).toBe("opencode");
    expect(adapter.vision).toBe(true);

    const first = await adapter.complete(req);
    await adapter.complete({ ...req, user: "URL /checkout" });
    expect(first).toMatchObject({ text: '{"ok":true}', servedModel: "nexus-fireworks/auto via OpenCode", promptTokens: 930, completionTokens: 25, cachedPromptTokens: 800, finishReason: null });

    const version = readdirSync(baseDir)[0]!;
    const config = JSON.parse(readFileSync(path.join(baseDir, version, "opencode.json"), "utf8"));
    expect(config.providers["nexus-fireworks"].models.gremlin).toMatchObject({ modelID: "auto", body: { temperature: 0, seed: 7, response_format: { type: "json_object" } } });
    const variants = config.providers["nexus-fireworks"].models.gremlin.variants;
    expect(variants).toContainEqual({ id: "c6000", body: { max_tokens: 6000 } });
    expect(variants).toContainEqual({ id: "c6000n", body: { max_tokens: 6000, reasoning_effort: "none" } });
    expect(config.agents["gremlin-brain"]).toMatchObject({ model: "nexus-fireworks/gremlin", permissions: [{ action: "*", resource: "*", effect: "deny" }] });

    expect(oc.seen.filter((s) => s.method === "GET")).toHaveLength(3);
    const opened = oc.seen.filter((s) => s.method === "POST" && s.url === "/api/session");
    expect(opened.map((s) => s.body.id)).toEqual([`ses_gremlin${version}c1000`]);
    expect(opened[0]!.body).toMatchObject({ agent: "gremlin-brain", location: { directory: path.join(baseDir, version) }, model: { id: "gremlin", providerID: "nexus-fireworks", variant: "c1000" } });
    expect(oc.seen.filter((s) => s.method === "PATCH").map((s) => s.body)).toEqual([{ archived: true }]);
    const asked = oc.seen.filter((s) => s.url.endsWith("/generate"));
    expect(asked.map((s) => s.url)).toEqual([`/api/session/ses_gremlin${version}c1000/generate`, `/api/session/ses_gremlin${version}c1000/generate`]);
    expect(asked[0]!.body).toEqual({ prompt: "Label the screen.\n\n---\n\nURL /cart" });
  });

  it("sends screenshots as files and the reasoning-off retry to its own session", async () => {
    const oc = await fakeOpencode();
    const adapter = createOpencodeServerAdapter({ service: { url: oc.url, password: PASSWORD }, env: {}, baseDir: tempDir() });
    await adapter.complete({ ...req, reasoningEffort: "none", images: [{ mime: "image/png", base64: "AAAA" }] });
    const asked = oc.seen.find((s) => s.url.endsWith("/generate"))!;
    expect(asked.url).toMatch(/c1000n\/generate$/);
    expect(asked.body.files).toEqual([{ uri: "data:image/png;base64,AAAA", name: "screenshot-1.png" }]);
  });

  it("reports an answer that used its whole cap as cut off", async () => {
    const oc = await fakeOpencode({ generate: () => ({ status: 200, body: { data: { text: '{"rules": [', tokens: { input: 100, output: 2400, reasoning: 600, cache: { read: 0, write: 0 } } } } }) });
    const adapter = createOpencodeServerAdapter({ service: { url: oc.url, password: PASSWORD }, env: {}, baseDir: tempDir() });
    expect((await adapter.complete({ ...req, maxTokens: 3000 })).finishReason).toBe("length");
  });

  it("follows GREMLIN_LLM_OPENCODE_MODEL and GREMLIN_LLM_SEED", async () => {
    const oc = await fakeOpencode();
    const baseDir = tempDir();
    const adapter = createOpencodeServerAdapter({ service: { url: oc.url, password: PASSWORD }, env: { GREMLIN_LLM_OPENCODE_MODEL: "my-provider/open-model", GREMLIN_LLM_SEED: "11" }, baseDir });
    const res = await adapter.complete(req);
    const config = JSON.parse(readFileSync(path.join(baseDir, readdirSync(baseDir)[0]!, "opencode.json"), "utf8"));
    expect(config.providers["my-provider"].models.gremlin).toMatchObject({ modelID: "open-model", body: { seed: 11 } });
    expect(res.servedModel).toBe("my-provider/open-model via OpenCode");
  });

  it("reports an HTTP status without the body or the password, and flags a spent allowance", async () => {
    const oc = await fakeOpencode({ generate: () => ({ status: 500, body: { message: `upstream 429 rate limit; auth ${PASSWORD}` } }) });
    const adapter = createOpencodeServerAdapter({ service: { url: oc.url, password: PASSWORD }, env: {}, baseDir: tempDir() });
    const err = await adapter.complete(req).catch((e: Error) => e);
    expect((err as Error).message).toBe("HTTP 500 (quota exhausted)");
  });

  it("refuses a session that OpenCode opened without Gremlin's agent, and a wrong password", async () => {
    const oc = await fakeOpencode({ sessionAgent: "build" });
    const adapter = createOpencodeServerAdapter({ service: { url: oc.url, password: PASSWORD }, env: {}, baseDir: tempDir() });
    await expect(adapter.complete(req)).rejects.toThrow("without Gremlin's agent");
    expect(oc.seen.some((s) => s.url.endsWith("/generate"))).toBe(false);

    const wrong = createOpencodeServerAdapter({ service: { url: oc.url, password: "nope" }, env: {}, baseDir: tempDir() });
    const err = (await wrong.complete(req).catch((e: Error) => e)) as Error;
    expect(err.message).toMatch(/^HTTP 401/);
    expect(err.message).not.toContain("nope");
  });

  it("says how to start OpenCode when its server is not there", async () => {
    const adapter = createOpencodeServerAdapter({ service: { url: "http://127.0.0.1:9", password: PASSWORD }, env: {}, baseDir: tempDir() });
    await expect(adapter.complete(req)).rejects.toThrow("opencode service start");
  });
});
