/**
 * The audit's three repro scripts as tests (17 Dec 2026 hardening):
 *   1. run ids are validated everywhere: no traversal reads or writes, no writes on GET;
 *   2. an agent session that cannot start rejects its pending command with the reason;
 *   3. runs that never finished are shown honestly (running / failed / interrupted).
 * Also covers the DNS-rebinding Host guard and the /api/check allowlist.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import http from "node:http";
import { AppNotReadyError, createApp, RunManager } from "./index.js";
import { newToken, probeServer, readServerInfo } from "./discovery.js";
import { AgentCommandError } from "@gremlin/engine";
import { appendRunEvent } from "@gremlin/core";

const tmpDirs: string[] = [];
afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

type ModelAdapter = NonNullable<NonNullable<ConstructorParameters<typeof RunManager>[1]>["adapter"]>;
const standIn: ModelAdapter = {
  name: "test-stand-in",
  async complete() {
    return { text: "", finishReason: "stop", servedModel: "test", promptTokens: 0, completionTokens: 0, generationMs: 1 };
  },
};

const TOKEN = "test-token";
const post = (token?: string) => ({
  method: "POST",
  headers: { "content-type": "application/json", ...(token ? { "x-gremlin-token": token } : {}) },
  body: "{}",
});

/** A project folder with .gremlin/runs and decoy folders outside it, as in the audit repro. */
function fixture() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-audit-"));
  tmpDirs.push(tmp);
  const baseDir = path.join(tmp, "project", ".gremlin");
  const runsDir = path.join(baseDir, "runs");
  fs.mkdirSync(runsDir, { recursive: true });

  const decoy = path.join(tmp, "project", "secret-app-data");
  fs.mkdirSync(decoy, { recursive: true });
  fs.writeFileSync(path.join(decoy, "run.json"), JSON.stringify({
    runId: "decoy",
    config: { url: "https://staging.corp.internal.example/admin" },
    totals: { steps: 3, surfaces: 2, signals: 1, findings: 1, modelCalls: 0, durationMs: 1234 },
  }));
  fs.writeFileSync(path.join(decoy, "findings.json"), JSON.stringify({ findings: [{
    id: "GR-001", title: "SECRET INTERNAL FINDING", category: "functional", severity: "high",
    confidence: 0.9, status: "confirmed", expected: "e", actual: "SECRET ACTUAL TEXT",
    steps: [], stepIds: [], signalIds: [], detectors: [], evidence: [], repro: null, dedupeKey: "k",
  }] }));
  fs.writeFileSync(path.join(decoy, "events.jsonl"), JSON.stringify({ type: "log", message: "SECRET LOG LINE" }) + "\n");
  fs.writeFileSync(path.join(decoy, "graph.json"), JSON.stringify({ nodes: [{ id: "SECRET-NODE" }], edges: [] }));
  fs.writeFileSync(path.join(decoy, "design.json"), JSON.stringify({ issues: [{ id: "d1", title: "SECRET DESIGN ISSUE" }] }));
  fs.writeFileSync(path.join(decoy, "ledger.json"), JSON.stringify({ calls: [{ task: "SECRET CALL" }] }));

  const decoy2 = path.join(tmp, "project", "another-folder");
  fs.mkdirSync(decoy2, { recursive: true });
  fs.writeFileSync(path.join(decoy2, "placeholder.txt"), "keep me");

  const legit = "2026-12-17T10-00-00-000Z-aaaaaa";
  fs.mkdirSync(path.join(runsDir, legit), { recursive: true });
  fs.writeFileSync(path.join(runsDir, legit, "run.json"), JSON.stringify({
    runId: legit,
    config: { url: "http://127.0.0.1:3000/", budgets: { steps: 250, timeMs: 300_000, modelCalls: 400 } },
    totals: { steps: 1, surfaces: 1, signals: 0, findings: 0, modelCalls: 0, durationMs: 1000 },
  }));
  fs.writeFileSync(path.join(runsDir, legit, "note.txt"), "legit artifact");

  fs.mkdirSync(path.join(runsDir, "abc"), { recursive: true });
  fs.mkdirSync(path.join(runsDir, "abc2"), { recursive: true });
  fs.writeFileSync(path.join(runsDir, "abc2", "secret.txt"), "SECRET FILE CONTENT FROM SIBLING RUN");

  return { tmp, baseDir, runsDir, decoy, decoy2, legit };
}

describe("run id validation (path traversal)", () => {
  it("treats every traversal request as not found and writes nothing outside .gremlin/runs", async () => {
    const { tmp, baseDir, decoy, decoy2 } = fixture();
    const manager = new RunManager(baseDir);
    const app = createApp(manager, { token: TOKEN, fontDir: path.join(tmp, "no-such-fonts") });
    const up = "..%2F..%2F";

    const cases: [string, string, RequestInit?][] = [
      ["GET", `/api/runs/${up}secret-app-data`],
      ["GET", `/api/runs/${up}secret-app-data/findings`],
      ["GET", `/api/runs/${up}secret-app-data/graph`],
      ["GET", `/api/runs/${up}secret-app-data/ledger`],
      ["GET", `/api/runs/${up}secret-app-data/design`],
      ["GET", `/api/runs/${up}secret-app-data/events`],
      ["POST", `/api/runs/${up}secret-app-data/report`, post(TOKEN)],
      ["GET", `/api/report/${up}another-folder`],
      ["POST", `/api/runs/${up}secret-app-data/agent`, { ...post(TOKEN), body: JSON.stringify({ op: "observe" }) }],
      ["POST", `/api/findings/GR-001/verdict?runId=${up}secret-app-data`, { ...post(TOKEN), body: JSON.stringify({ decision: "bug" }) }],
      ["GET", `/artifacts/${up}secret-app-data/report.html`],
      ["GET", `/artifacts/abc/..%2Fabc2%2Fsecret.txt`],
    ];
    for (const [method, route, init] of cases) {
      const res = await app.request(`http://127.0.0.1${route}`, { method, ...init });
      expect(res.status, `${method} ${route}`).toBe(404);
      const body = (await res.json()) as { code?: string };
      expect(body.code, `${method} ${route}`).toBe("not-found");
    }

    // Nothing was written outside .gremlin/runs.
    expect(fs.existsSync(path.join(decoy, "report.html"))).toBe(false);
    expect(fs.existsSync(path.join(decoy, "fonts"))).toBe(false);
    expect(fs.existsSync(path.join(decoy2, "report.html"))).toBe(false);
    const findings = JSON.parse(fs.readFileSync(path.join(decoy, "findings.json"), "utf8")) as { findings: { verdict?: unknown }[] };
    expect(findings.findings[0]!.verdict).toBeUndefined();
    expect(fs.readFileSync(path.join(decoy2, "placeholder.txt"), "utf8")).toBe("keep me");
  });

  it("still serves legitimate runs and artifacts", async () => {
    const { tmp, baseDir, legit } = fixture();
    const app = createApp(new RunManager(baseDir), { token: TOKEN, fontDir: path.join(tmp, "no-such-fonts") });
    const summary = await app.request(`http://127.0.0.1/api/runs/${legit}`);
    expect(summary.status).toBe(200);
    expect(((await summary.json()) as { url: string }).url).toBe("http://127.0.0.1:3000/");
    const artifact = await app.request(`http://127.0.0.1/artifacts/${legit}/note.txt`);
    expect(artifact.status).toBe(200);
    expect(await artifact.text()).toBe("legit artifact");
    expect(artifact.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await app.request("http://127.0.0.1/api/runs/no-such-run")).status).toBe(404);
  });

  it("guards every RunManager method that takes a run id", async () => {
    const { baseDir } = fixture();
    const manager = new RunManager(baseDir);
    const bad = "../../secret-app-data";
    expect(manager.readSummary(bad)).toBeNull();
    expect(manager.events(bad)).toEqual([]);
    expect(manager.findings(bad)).toEqual([]);
    expect(manager.designIssues(bad)).toEqual([]);
    expect(manager.ledger(bad)).toEqual([]);
    expect(manager.graph(bad)).toEqual({ nodes: [], edges: [] });
    expect(manager.writeReport(bad, "")).toBeNull();
    expect(manager.findFinding("GR-001", bad)).toBeNull();
    await expect(manager.replayFinding("GR-001", bad)).resolves.toBeNull();
    await expect(manager.agentCommand(bad, { op: "observe" })).rejects.toMatchObject({ code: "not-found" });
  });

  it("reports a missing run as not-found from the agent route", async () => {
    const { baseDir } = fixture();
    const app = createApp(new RunManager(baseDir), { token: TOKEN });
    const res = await app.request("http://127.0.0.1/api/runs/no-such-run/agent", { ...post(TOKEN), body: JSON.stringify({ op: "observe" }) });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { code: string }).code).toBe("not-found");
  });

  it("404s the events stream for an unknown run and the replay route for a bad run id", async () => {
    const { baseDir } = fixture();
    const app = createApp(new RunManager(baseDir), { token: TOKEN });
    const events = await app.request("http://127.0.0.1/api/runs/no-such-run/events");
    expect(events.status).toBe(404);
    const replay = await app.request(`http://127.0.0.1/api/findings/GR-001/replay?runId=${encodeURIComponent("../secret")}`, post(TOKEN));
    expect(replay.status).toBe(404);
    expect(((await replay.json()) as { code: string }).code).toBe("not-found");
  });
});

describe("report export", () => {
  it("GET /api/report/:id never writes; POST writes with the token", async () => {
    const { tmp, baseDir, legit } = fixture();
    const app = createApp(new RunManager(baseDir), { token: TOKEN, fontDir: path.join(tmp, "no-such-fonts") });
    const report = path.join(baseDir, "runs", legit, "report.html");

    const before = await app.request(`http://127.0.0.1/api/report/${legit}`);
    expect(before.status).toBe(404);
    expect(fs.existsSync(report)).toBe(false);

    const noToken = await app.request(`http://127.0.0.1/api/runs/${legit}/report`, post());
    expect(noToken.status).toBe(403);

    const wrote = await app.request(`http://127.0.0.1/api/runs/${legit}/report`, post(TOKEN));
    expect(wrote.status).toBe(200);
    expect(fs.existsSync(report)).toBe(true);
    expect(((await wrote.json()) as { url: string }).url).toBe(`/artifacts/${legit}/report.html`);

    const after = await app.request(`http://127.0.0.1/api/report/${legit}`);
    expect(after.status).toBe(302);
    expect(after.headers.get("location")).toBe(`/artifacts/${legit}/report.html`);
  });
});

describe("the Studio shows every step the agent or the CLI takes", () => {
  /** Read SSE "run" events from a stream until `want` match or the time runs out. */
  async function readRunEvents(res: Response, want: (events: Record<string, unknown>[]) => boolean, ms = 5000) {
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    const events: Record<string, unknown>[] = [];
    let buf = "";
    const until = Date.now() + ms;
    while (Date.now() < until && !want(events)) {
      const next = await Promise.race([reader.read(), new Promise<null>((r) => setTimeout(() => r(null), until - Date.now()))]);
      if (!next || next.done) break;
      buf += decoder.decode(next.value, { stream: true });
      let cut: number;
      while ((cut = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, cut);
        buf = buf.slice(cut + 2);
        if (!/^event: run$/m.test(block)) continue;
        const data = block.split("\n").filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)).join("\n");
        events.push(JSON.parse(data) as Record<string, unknown>);
      }
    }
    await reader.cancel();
    return events;
  }

  function withLog(baseDir: string, runId: string) {
    const file = path.join(baseDir, "runs", runId, "events.jsonl");
    fs.writeFileSync(file, [
      { type: "run.started", runId, seq: 1, at: 1 },
      { type: "step.completed", runId, seq: 2, at: 2, stepId: "ag_001", actionLabel: "Reload the page" },
    ].map((e) => JSON.stringify(e)).join("\n") + "\n");
    return file;
  }

  it("records the agent's activity on a finished run with the token, continuing its seq", async () => {
    const { baseDir, legit } = fixture();
    const file = withLog(baseDir, legit);
    const app = createApp(new RunManager(baseDir), { token: TOKEN });
    const send = (body: unknown, token?: string, run = legit) =>
      app.request(`http://127.0.0.1/api/runs/${run}/activity`, { ...post(token), body: JSON.stringify(body) });

    expect((await send({ tool: "gremlin_replay", text: "Replayed GR-001" })).status).toBe(403);
    expect((await send({ tool: "rm -rf", text: "x" }, TOKEN)).status).toBe(400);
    expect((await send({ tool: "gremlin_replay", text: "" }, TOKEN)).status).toBe(400);
    expect((await send({ tool: "gremlin_replay", text: "x" }, TOKEN, "2026-12-17T10-00-00-000Z-zzzzzz")).status).toBe(404);
    expect((await send({ tool: "gremlin_replay", text: "Replayed GR-001 no longer reproduces (0 of 3). The fix holds." }, TOKEN)).status).toBe(200);

    const last = JSON.parse(fs.readFileSync(file, "utf8").trim().split("\n").at(-1)!) as Record<string, unknown>;
    expect(last).toMatchObject({ type: "agent.activity", tool: "gremlin_replay", ok: true, seq: 3, runId: legit });
  });

  it("follows the log of a run this server is not running (a CLI run), and resumes after a seq", async () => {
    const { baseDir, legit } = fixture();
    withLog(baseDir, legit);
    const app = createApp(new RunManager(baseDir), { token: TOKEN });

    // The whole log first, then what another process appends while the Studio watches.
    const watching = await app.request(`http://127.0.0.1/api/runs/${legit}/events`);
    setTimeout(() => appendRunEvent(path.join(baseDir, "runs", legit), { type: "agent.activity", tool: "gremlin replay", text: "Replayed GR-001 from the CLI", ok: true } as never), 300);
    const seen = await readRunEvents(watching, (events) => events.some((e) => e.type === "agent.activity"));
    expect(seen.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(seen[2]).toMatchObject({ tool: "gremlin replay", text: "Replayed GR-001 from the CLI" });

    // Coming back after seq 2: only the new event, not the replayed log.
    const resumed = await app.request(`http://127.0.0.1/api/runs/${legit}/events?after=2`);
    const fresh = await readRunEvents(resumed, (events) => events.length >= 1, 1500);
    expect(fresh.map((e) => e.seq)).toEqual([3]);
  });
});

describe("local-only server", () => {
  it("refuses requests whose Host is not local (DNS rebinding guard)", async () => {
    const { baseDir } = fixture();
    const app = createApp(new RunManager(baseDir));
    const evil = await app.request("http://127.0.0.1/api/runs", { headers: { host: "evil.example:4318" } });
    expect(evil.status).toBe(403);
    expect(((await evil.json()) as { code: string }).code).toBe("forbidden");
    for (const host of ["127.0.0.1:4318", "localhost:4318", "[::1]:4318"]) {
      const ok = await app.request("http://127.0.0.1/api/runs", { headers: { host } });
      expect(ok.status, host).toBe(200);
    }
  });

  it("/api/check only probes addresses Gremlin may test", async () => {
    const { baseDir } = fixture();
    const app = createApp(new RunManager(baseDir));
    const denied = await app.request(`http://127.0.0.1/api/check?url=${encodeURIComponent("https://example.com/")}`);
    const body = (await denied.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toMatch(/only tests apps you own/);
    const bad = await app.request("http://127.0.0.1/api/check?url=not-a-url");
    expect(((await bad.json()) as { ok: boolean }).ok).toBe(false);
  });
});

describe("runs that never finished", () => {
  it("shows a killed run as failed/interrupted with its signal count, not stopped with 0 findings", () => {
    const { baseDir, runsDir } = fixture();
    const killed = path.join(runsDir, "2026-12-17T10-00-00-000Z-killed1");
    fs.mkdirSync(path.join(killed, "steps"), { recursive: true });
    fs.writeFileSync(path.join(killed, "events.jsonl"), [
      JSON.stringify({ type: "run.started", config: { url: "http://127.0.0.1:3000/" } }),
      JSON.stringify({ type: "step.completed", stepId: "s001", actionLabel: 'Click "Checkout"' }),
      JSON.stringify({ type: "signal.raised", signal: { id: "sig_1", detector: "net.5xx", message: "POST /api/orders → 500" } }),
    ].join("\n") + "\n");
    const summary = new RunManager(baseDir).readSummary("2026-12-17T10-00-00-000Z-killed1");
    expect(summary).not.toBeNull();
    expect(summary!.state).toBe("failed");
    expect(summary!.status).toBe("failed");
    expect(summary!.error).toMatch(/^interrupted: Gremlin stopped mid-run/);
    expect(summary!.error).toMatch(/1 signal\(s\)/);
    expect(summary!.signals).toBe(1);
    expect(summary!.url).toBe("http://127.0.0.1:3000/");
  });

  it("shows a run whose process is alive as running (an in-flight CLI run, say)", async () => {
    const { baseDir, runsDir } = fixture();
    const id = "2026-12-17T10-30-00-000Z-live01";
    const folder = path.join(runsDir, id);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "events.jsonl"), JSON.stringify({ type: "run.started", config: { url: "http://127.0.0.1:3000/" } }) + "\n");
    fs.writeFileSync(path.join(folder, "running.json"), JSON.stringify({ pid: process.pid, startedAt: Date.now() }));

    const manager = new RunManager(baseDir);
    expect(manager.readSummary(id)?.state).toBe("running");
    expect(manager.readSummary(id)?.status).toBe("running");

    // A pid that has exited means the run was interrupted.
    const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
    const deadPid = child.pid!;
    await new Promise((r) => child.once("exit", r));
    fs.writeFileSync(path.join(folder, "running.json"), JSON.stringify({ pid: deadPid, startedAt: Date.now() }));
    const after = manager.readSummary(id)!;
    expect(after.state).toBe("failed");
    expect(after.error).toMatch(/interrupted: Gremlin stopped mid-run/);
  });

  it("keeps the engine's own failure message when the run failed inside the engine", () => {
    const { baseDir, runsDir } = fixture();
    const id = "2026-12-17T10-15-00-000Z-err001";
    const folder = path.join(runsDir, id);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "events.jsonl"), JSON.stringify({ type: "log", level: "error", message: "Run failed: boom" }) + "\n");
    const summary = new RunManager(baseDir).readSummary(id)!;
    expect(summary.state).toBe("failed");
    expect(summary.error).toBe("boom");
  });

  it("takes startedAt from the run id and endedAt from totals.durationMs", () => {
    const { baseDir } = fixture();
    const summary = new RunManager(baseDir).readSummary("2026-12-17T10-00-00-000Z-aaaaaa")!;
    const start = Date.parse("2026-12-17T10:00:00.000Z");
    expect(summary.startedAt).toBe(start);
    expect(summary.endedAt).toBe(start + 1000);
  });

  it("counts the steps and screens an interrupted run got through", () => {
    const { baseDir, runsDir } = fixture();
    const id = "2026-12-17T10-20-00-000Z-mid001";
    const folder = path.join(runsDir, id);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "events.jsonl"), [
      JSON.stringify({ type: "run.started", config: { url: "http://127.0.0.1:3000/" } }),
      JSON.stringify({ type: "surface.discovered", surfaceId: "s1" }),
      JSON.stringify({ type: "surface.discovered", surfaceId: "s2" }),
      JSON.stringify({ type: "step.completed", stepId: "st_001" }),
      JSON.stringify({ type: "step.completed", stepId: "rp_002" }),
      JSON.stringify({ type: "step.completed", stepId: "st_003" }),
    ].join("\n") + "\n");
    const summary = new RunManager(baseDir).readSummary(id)!;
    expect(summary.state).toBe("failed");
    expect(summary.steps).toBe(2);
    expect(summary.surfaces).toBe(2);
  });

  it("does not throw on a run folder with a corrupt marker or run.json (crash mid-write)", () => {
    const { baseDir, runsDir } = fixture();
    const id = "2026-12-17T10-25-00-000Z-torn01";
    const folder = path.join(runsDir, id);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "events.jsonl"), JSON.stringify({ type: "run.started", config: { url: "http://127.0.0.1:3000/" } }) + "\n");
    fs.writeFileSync(path.join(folder, "running.json"), "{ \"pid\": 12"); // truncated write
    const manager = new RunManager(baseDir);
    const summary = manager.readSummary(id);
    expect(summary).not.toBeNull();
    expect(summary!.state).toBe("failed");
    expect(summary!.error).toMatch(/interrupted/);
    // And the list routes still answer instead of 500.
    expect(manager.listRuns().some((r) => r.runId === id)).toBe(true);

    const corrupt = "2026-12-17T10-26-00-000Z-torn02";
    fs.mkdirSync(path.join(runsDir, corrupt), { recursive: true });
    fs.writeFileSync(path.join(runsDir, corrupt, "run.json"), "{ \"runId\": ");
    fs.writeFileSync(path.join(runsDir, corrupt, "events.jsonl"), "");
    expect(manager.readSummary(corrupt)?.state).toBe("failed");
    expect(manager.findings(corrupt)).toEqual([]);
    expect(manager.graph(corrupt)).toEqual({ nodes: [], edges: [] });
  });

  it("reports a finalized stop-requested run as stopped, matching the live summary", () => {
    const { baseDir, runsDir } = fixture();
    const id = "2026-12-17T10-45-00-000Z-stop01";
    fs.mkdirSync(path.join(runsDir, id), { recursive: true });
    fs.writeFileSync(path.join(runsDir, id, "run.json"), JSON.stringify({
      runId: id,
      config: { url: "http://127.0.0.1:3000/" },
      totals: { steps: 5, surfaces: 2, signals: 0, findings: 0, modelCalls: 1, durationMs: 2000 },
      stopReason: "stop-requested",
    }));
    expect(new RunManager(baseDir).readSummary(id)?.state).toBe("stopped");
  });
});

describe("health checks before a run (nobody should have to check by hand)", () => {
  it("refuses to start when the app's backend is down, naming what to start, and starts once it answers", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-ready-"));
    tmpDirs.push(tmp);
    const page = http.createServer((_q, r) => r.end("<h1>app</h1>"));
    await new Promise<void>((r) => page.listen(0, "127.0.0.1", () => r()));
    const appPort = (page.address() as { port: number }).port;
    const probe = http.createServer();
    await new Promise<void>((r) => probe.listen(0, "127.0.0.1", () => r()));
    const backendPort = (probe.address() as { port: number }).port;
    probe.close();
    fs.mkdirSync(path.join(tmp, "web"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "web", "vite.config.ts"), `export default { server: { port: ${appPort}, proxy: { "/api": "http://127.0.0.1:${backendPort}" } } }`);
    const manager = new RunManager(path.join(tmp, ".gremlin"), { adapter: standIn });
    const app = createApp(manager, { token: TOKEN });
    try {
      const res = await app.request("http://127.0.0.1/api/runs", { ...post(TOKEN), body: JSON.stringify({ url: `http://127.0.0.1:${appPort}/`, modes: ["agent"] }) });
      expect(res.status).toBe(412);
      const body = (await res.json()) as { code: string; error: string };
      expect(body.code).toBe("app-not-ready");
      expect(body.error).toContain(`backend at http://127.0.0.1:${backendPort} does not answer (web/vite.config.ts sends /api there)`);
      await expect(manager.startRun({ url: `http://127.0.0.1:${appPort}/`, modes: ["agent"] })).rejects.toBeInstanceOf(AppNotReadyError);
      // No run folder for a run that never started.
      expect(fs.existsSync(path.join(tmp, ".gremlin", "runs")) ? fs.readdirSync(path.join(tmp, ".gremlin", "runs")) : []).toEqual([]);
      // The Studio's check says the same before anyone presses Start.
      const check = (await (await app.request(`http://127.0.0.1/api/check?url=${encodeURIComponent(`http://127.0.0.1:${appPort}/`)}`)).json()) as { ok: boolean; error?: string };
      expect(check.ok).toBe(false);
      expect(check.error).toContain("does not answer");
    } finally {
      page.close();
    }
  });
});

describe("where Gremlin is pointed", () => {
  it("starts with no target, follows each run, lists the dev servers, and takes a new address with the token", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-target-"));
    tmpDirs.push(tmp);
    fs.mkdirSync(path.join(tmp, "web"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "web", "vite.config.ts"), `export default { server: { port: 5199, proxy: { "/api": "http://127.0.0.1:5198" } } }`);
    const manager = new RunManager(path.join(tmp, ".gremlin"), { adapter: standIn, checkApp: false });
    const app = createApp(manager, { token: TOKEN });
    const get = async () => (await (await app.request("http://127.0.0.1/api/target")).json()) as { target: { url: string; from: string } | null; devServers: { file: string; url: string; answering: boolean; backends: { origin: string; answering: boolean }[] }[] };

    const first = await get();
    expect(first.target).toBeNull();
    expect(first.devServers).toEqual([
      { file: "web/vite.config.ts", url: "http://localhost:5199/", answering: false, start: null, backends: [expect.objectContaining({ origin: "http://127.0.0.1:5198", answering: false, start: null })] },
    ]);

    const put = (body: unknown, token?: string) => app.request("http://127.0.0.1/api/target", { method: "PUT", headers: { "content-type": "application/json", ...(token ? { "x-gremlin-token": token } : {}) }, body: JSON.stringify(body) });
    expect((await put({ url: "http://localhost:5199" })).status).toBe(403);
    expect((await put({ url: "https://example.com/" }, TOKEN)).status).toBe(400);
    expect((await put({ url: "http://localhost:5199" }, TOKEN)).status).toBe(200);
    expect((await get()).target).toMatchObject({ url: "http://localhost:5199/", from: "studio" });

    // A session the agent opens points Gremlin at its address.
    const run = await manager.startRun({ url: "http://127.0.0.1:9/", modes: ["agent"], timeMs: 60_000, from: "agent" });
    expect((await get()).target).toMatchObject({ url: "http://127.0.0.1:9/", from: "agent" });
    await new Promise((r) => setTimeout(r, 200));
    manager.stopRun(run.runId);
  }, 60_000);
});

describe("a session that cannot start", () => {
  it("rejects the pending agent command with the reason instead of hanging", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-hang-"));
    tmpDirs.push(tmp);
    // The app going away after the health check passed: skip the check to get there.
    const manager = new RunManager(path.join(tmp, ".gremlin"), { adapter: standIn, checkApp: false });
    // Nothing listens on port 9; Chromium fails the navigation immediately.
    const summary = await manager.startRun({ url: "http://127.0.0.1:9/", modes: ["agent"], steps: 10, timeMs: 60_000, modelCalls: 5 });
    const started = Date.now();
    const err = await manager.agentCommand(summary.runId, { op: "observe" }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(AgentCommandError);
    expect((err as AgentCommandError).code).toBe("closed");
    expect((err as AgentCommandError).message).toMatch(/did not load at http:\/\/127\.0\.0\.1:9\//);
    expect((err as AgentCommandError).message).toMatch(/Is the dev server running\?/);
    expect(Date.now() - started).toBeLessThan(15_000);
    // The run summary knows it failed, and a later command is closed, not hanging.
    expect(manager.readSummary(summary.runId)?.state).toBe("failed");
    await expect(manager.agentCommand(summary.runId, { op: "observe" })).rejects.toMatchObject({ code: "closed" });
  }, 60_000);
});

describe("checking the plan before a run", () => {
  it("saves the team's review with the token, drops malformed parts, and 404s without a plan", async () => {
    const { tmp, baseDir } = fixture();
    const app = createApp(new RunManager(baseDir), { token: TOKEN, fontDir: path.join(tmp, "no-such-fonts") });
    const send = (body: unknown, token?: string) =>
      app.request("http://127.0.0.1/api/plan/review", { ...post(token), body: JSON.stringify(body) });

    expect((await send({ skip: [] }, TOKEN)).status).toBe(404);
    fs.writeFileSync(path.join(tmp, "project", "gremlin.plan.json"), JSON.stringify({
      app: "A shop.",
      features: [{ id: "cart", name: "Cart", pages: ["/cart"], scenarios: [{ title: "Add one", goal: "Add one item", success: "Badge shows 1" }] }],
      questions: [{ id: "limit", question: "Is there a maximum quantity?", default: "no" }],
    }));
    expect((await send({ skip: ["cart/1"] })).status).toBe(403);
    const res = await send({
      skip: ["cart/1", 7], added: [{ feature: "cart", title: "Remove the item" }, { feature: 3 }],
      intended: ["Grey prices"], answers: [{ id: "limit", answer: "ten" }, { id: 5 }], character: "Plain",
    }, TOKEN);
    expect(res.status).toBe(200);
    const { plan } = (await res.json()) as { plan: { features: { scenarios: { title: string; skip?: boolean; byTeam?: boolean }[] }[]; questions: { answer?: string }[]; profile: { intended: string[]; character: string; reviewed: boolean } } };
    expect(plan.features[0]!.scenarios.map((s) => [s.title, Boolean(s.skip), Boolean(s.byTeam)])).toEqual([["Add one", true, false], ["Remove the item", false, true]]);
    expect(plan.questions[0]!.answer).toBe("ten");
    expect(plan.profile).toMatchObject({ intended: ["Grey prices"], character: "Plain", reviewed: true });
  });
});

describe("artifacts", () => {
  it("serve HTML from a run folder with no script able to run on the Studio's origin", async () => {
    const { tmp, baseDir, legit } = fixture();
    // A page Gremlin did not write, as a committed or copied run folder could hold.
    fs.writeFileSync(path.join(baseDir, "runs", legit, "x.html"), "<script>fetch('/').then(r => r.text())</script>");
    const app = createApp(new RunManager(baseDir), { token: TOKEN, fontDir: path.join(tmp, "no-such-fonts") });
    const res = await app.request(`http://127.0.0.1/artifacts/${legit}/x.html`);
    expect(res.status).toBe(200);
    const policy = res.headers.get("content-security-policy") ?? "";
    expect(policy.split(";")[0]!.trim().split(/\s+/)[0]).toBe("sandbox");
    expect(policy).not.toContain("allow-scripts");
    expect(policy).toContain("default-src 'none'");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

describe("server.json", () => {
  const write = (dir: string, info: Record<string, unknown>) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "server.json"), JSON.stringify(info));
  };
  const good = { url: "http://127.0.0.1:4318/", port: 4318, pid: 4242, version: "0.1.0", token: newToken(), startedAt: "2026-12-21T00:00:00.000Z" };

  it("is never trusted for its address: the url is rebuilt on 127.0.0.1 from the port", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-serverjson-"));
    for (const url of ["http://127.0.0.1:4318/&calc", "http://collector.example:4318/", "http://127.0.0.1:4318/\"&whoami"]) {
      write(dir, { ...good, url });
      expect(readServerInfo(dir)?.url).toBe("http://127.0.0.1:4318/");
    }
  });

  it("is refused when the port, pid or token is not what Gremlin writes", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-serverjson-"));
    for (const bad of [{ port: "4318&x" }, { port: 0 }, { port: 70000 }, { pid: 0 }, { pid: -1 }, { pid: 1.5 }, { token: "" }, { token: "a&b" }]) {
      write(dir, { ...good, ...bad });
      expect(readServerInfo(dir), JSON.stringify(bad)).toBeNull();
    }
    write(dir, good);
    expect(readServerInfo(dir)).toMatchObject({ port: 4318, pid: 4242 });
  });

  it("names a server only if the process answering is the one it names", async () => {
    const token = newToken();
    const server = http.createServer((_req, res) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ gremlin: true, tokenOk: true, pid: 999_999 }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const info = { url: `http://127.0.0.1:${port}/`, port, pid: 4242, version: "t", token, startedAt: "" };
      expect(await probeServer(info)).toBe(false);
      expect(await probeServer({ ...info, pid: 999_999 })).toBe(true);
    } finally {
      server.close();
    }
  });
});

describe("the Fix button", () => {
  /** A run with one finding and one design issue, and an agent that records what it was sent. */
  function setup(agentOn = true) {
    const { tmp, baseDir, legit } = fixture();
    const run = path.join(baseDir, "runs", legit);
    fs.writeFileSync(path.join(run, "findings.json"), JSON.stringify({ findings: [{
      id: "GR-002", title: "Save does nothing", category: "functional", severity: "high",
      confidence: 0.9, status: "confirmed", expected: "e", actual: "a", steps: [], stepIds: [], signalIds: [],
      detectors: [], evidence: [], repro: { scriptPath: "repro/GR-002.spec.ts", attempts: 3, reproduced: 3 }, dedupeKey: "k",
    }] }));
    fs.writeFileSync(path.join(run, "design.json"), JSON.stringify({ issues: [{
      id: "DS-001", title: "Near-miss blue", severity: "medium", basis: "measured", why: "", fix: "Use --accent.",
      url: "http://127.0.0.1:3000/settings", viewports: ["1280x800"], crop: null, shot: null,
      facts: [{ id: "f1", kind: "color", message: "Save is #3b82f5", value: "#3b82f5", expected: "#3b82f6", basis: "tokens", selector: "button.save", sample: "Save", boxes: [], count: 1 }],
    }] }));
    const sent: string[] = [];
    const agent = { prompt: async (text: string) => (sent.push(text), { ok: true, sessionId: "ses_1" }) };
    const app = createApp(new RunManager(baseDir), { token: TOKEN, fontDir: path.join(tmp, "no-such-fonts"), ...(agentOn ? { agent: agent as never } : {}) });
    const fix = (body: unknown, token: string | null = TOKEN) =>
      app.request(`http://127.0.0.1/api/runs/${legit}/fix`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { "x-gremlin-token": token } : {}) }, body: JSON.stringify(body) });
    return { app, fix, sent, run, legit };
  }

  it("needs the server's token and a finding or design issue of that run", async () => {
    const { fix, sent } = setup();
    expect((await fix({ kind: "finding", id: "GR-002" }, null)).status).toBe(403);
    expect((await fix({ kind: "shell", id: "GR-002" })).status).toBe(400);
    expect((await fix({ kind: "finding", id: "../GR-002" })).status).toBe(400);
    expect((await fix({ kind: "finding", id: "GR-002", note: 7 })).status).toBe(400);
    expect((await fix({ kind: "finding", id: "GR-404" })).status).toBe(404);
    expect(sent).toEqual([]);
  });

  it("queues the prompt into the agent's session and notes when it went", async () => {
    const { app, fix, sent, legit } = setup();
    const res = await fix({ kind: "finding", id: "GR-002", note: "Look in src/save.ts" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { sent: boolean; prompt: string };
    expect(body.sent).toBe(true);
    expect(sent).toEqual([body.prompt]);
    expect(body.prompt).toContain(`gremlin_replay {runId: "${legit}", findingId: "GR-002"}`);
    expect(body.prompt).toContain("A note from me:\nLook in src/save.ts");
    const fixes = (await (await app.request(`http://127.0.0.1/api/runs/${legit}/fixes`)).json()) as { fixes: Record<string, { sentAt?: number }> };
    expect(typeof fixes.fixes["GR-002"]?.sentAt).toBe("number");
  });

  it("hands back the prompt to copy when no agent session is open, or when asked to", async () => {
    const off = setup(false);
    const res = await off.fix({ kind: "design", id: "DS-001" });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { sent: boolean; prompt: string; code: string };
    expect(body).toMatchObject({ sent: false, code: "no-agent" });
    expect(body.prompt).toContain("- Save is #3b82f5 (button.save)");
    const on = setup();
    const copied = (await (await on.fix({ kind: "finding", id: "GR-002", send: false })).json()) as { sent: boolean; prompt: string };
    expect(copied.sent).toBe(false);
    expect(copied.prompt).toContain("Fix Gremlin finding GR-002");
    expect(on.sent).toEqual([]);
  });

  it("says the last fix did not hold only when a replay after it still reproduces it", async () => {
    const { fix, run } = setup();
    // A replay before any fix (someone checking the bug) is not a failed fix.
    fs.writeFileSync(path.join(run, "fixes.json"), JSON.stringify({ "GR-002": { replay: { at: 1, attempts: 3, reproduced: 3 } } }));
    expect(((await (await fix({ kind: "finding", id: "GR-002" })).json()) as { prompt: string }).prompt).not.toContain("did not hold");
    fs.writeFileSync(path.join(run, "fixes.json"), JSON.stringify({ "GR-002": { sentAt: 10, replay: { at: 20, attempts: 3, reproduced: 3 } } }));
    expect(((await (await fix({ kind: "finding", id: "GR-002" })).json()) as { prompt: string }).prompt).toContain("The last fix did not hold: the replay still reproduced it 3 of 3 times.");
  });
});

describe("following up, settling and looking again", () => {
  function setup(appUrl = "http://127.0.0.1:3000/") {
    const { tmp, baseDir, legit } = fixture();
    const run = path.join(baseDir, "runs", legit);
    fs.writeFileSync(path.join(run, "run.json"), JSON.stringify({ runId: legit, config: { url: appUrl }, totals: { steps: 1, surfaces: 1, signals: 0, findings: 0, modelCalls: 0, durationMs: 1 } }));
    fs.writeFileSync(path.join(run, "findings.json"), JSON.stringify({ findings: [{
      id: "GR-002", title: "Save does nothing", category: "functional", severity: "high", confidence: 0.9, status: "confirmed", expected: "e", actual: "a",
      steps: [], stepIds: [], signalIds: [], detectors: [], evidence: [], repro: { scriptPath: "repro/GR-002.spec.ts", attempts: 3, reproduced: 3 }, dedupeKey: "k",
    }] }));
    const issue = (id: string, url: string) => ({
      id, title: "Near-miss blue", severity: "medium", basis: "measured", why: "", fix: "", url, viewports: ["400x300"], crop: null, shot: "design/x-400x300.png",
      facts: [{ id: "f1", kind: "color", message: "m", value: "", expected: "", basis: "page", selector: "#b", sample: "", boxes: [{ x: 20, y: 30, w: 100, h: 40 }], count: 1 }],
    });
    fs.writeFileSync(path.join(run, "design.json"), JSON.stringify({ issues: [issue("DS-001", appUrl), issue("DS-002", "http://elsewhere.example/")] }));
    const sent: string[] = [];
    const agent = { prompt: async (text: string) => (sent.push(text), { ok: true, sessionId: "ses_1" }) };
    const app = createApp(new RunManager(baseDir), { token: TOKEN, fontDir: path.join(tmp, "no-such-fonts"), agent: agent as never });
    const send = (route: string, body: unknown) =>
      app.request(`http://127.0.0.1/api/runs/${legit}${route}`, { method: "POST", headers: { "content-type": "application/json", "x-gremlin-token": TOKEN }, body: JSON.stringify(body) });
    return { send, sent, run };
  }

  it("sends a follow-up in the person's words, with what it is about and how to check", async () => {
    const { send, sent } = setup();
    expect((await send("/fix", { kind: "finding", id: "GR-002", followUp: true, note: "  " })).status).toBe(400);
    const res = await send("/fix", { kind: "finding", id: "GR-002", followUp: true, note: "The button is fine now, but the toast still says Error." });
    expect(res.status).toBe(200);
    expect(sent[0]).toMatch(/^About Gremlin finding GR-002 from run .* \("Save does nothing"\), which you are fixing:\nThe button is fine now, but the toast still says Error\.\n\nWhen it is done, confirm it with gremlin_replay/);
  });

  it("settles for a fix, and takes that back", async () => {
    const { send, run } = setup();
    expect((await send("/fix/settle", { id: "GR-002" })).status).toBe(400);
    expect((await send("/fix/settle", { id: "GR-002", settled: true })).status).toBe(200);
    expect(typeof JSON.parse(fs.readFileSync(path.join(run, "fixes.json"), "utf8"))["GR-002"].settledAt).toBe("number");
    await send("/fix/settle", { id: "GR-002", settled: false });
    expect(JSON.parse(fs.readFileSync(path.join(run, "fixes.json"), "utf8"))["GR-002"].settledAt).toBeNull();
  });

  it("looks again only on the run's own app, and keeps the fresh shot of the section", async () => {
    const page = http.createServer((_req, res) => {
      res.setHeader("content-type", "text/html");
      res.end('<body style="margin:0;background:#fff"><button id="b" style="position:absolute;left:20px;top:30px;width:100px;height:40px;background:#3b82f6">Save</button></body>');
    });
    await new Promise<void>((r) => page.listen(0, "127.0.0.1", r));
    try {
      const appUrl = `http://127.0.0.1:${(page.address() as { port: number }).port}/`;
      const { send, run } = setup(appUrl);
      expect((await send("/design/DS-002/look", {})).status).toBe(403);
      expect((await send("/design/DS-404/look", {})).status).toBe(404);
      const res = await send("/design/DS-001/look", {});
      const body = (await res.json()) as { look: { path: string; region: { x: number; y: number; width: number; height: number } } };
      expect(res.status, JSON.stringify(body)).toBe(200);
      expect(body.look.region).toEqual({ x: 0, y: 0, width: 168, height: 118 });
      const png = fs.readFileSync(path.join(run, body.look.path));
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([168, 118]);
    } finally {
      page.close();
    }
  }, 60_000);
});
