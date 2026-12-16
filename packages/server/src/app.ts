/** The local HTTP API and SSE stream for the Studio (PRD 15.3). */

import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { serveStatic } from "@hono/node-server/serve-static";
import type { RunManager } from "./run-manager.js";

export function createApp(manager: RunManager, opts: { studioDir?: string; fontDir?: string } = {}) {
  const app = new Hono();

  app.post("/api/runs", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const url = String(body.url ?? "").trim();
    if (!url) return c.json({ error: "A URL is required." }, 400);
    const authFile = typeof body.auth === "string" && body.auth.trim() ? body.auth.trim() : undefined;
    if (authFile && !fs.existsSync(authFile)) {
      return c.json({ error: `Session file not found: ${authFile}` }, 400);
    }
    try {
      const summary = await manager.startRun({
        url,
        modes: Array.isArray(body.modes) ? (body.modes as never[]) : undefined,
        steps: body.steps ? Number(body.steps) : undefined,
        timeMs: body.time ? Number(body.time) * 60_000 : undefined,
        modelCalls: body.modelCalls ? Number(body.modelCalls) : undefined,
        allowDestructive: Boolean(body.allowDestructive),
        headed: Boolean(body.headed),
        authFile,
      });
      return c.json(summary, 201);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: `Could not start the run: ${message}` }, 400);
    }
  });

  app.get("/api/runs", (c) => c.json({ runs: manager.listRuns() }));

  app.get("/api/runs/:id", (c) => {
    const summary = manager.readSummary(c.req.param("id"));
    return summary ? c.json(summary) : c.json({ error: "No such run" }, 404);
  });

  app.get("/api/runs/:id/events", (c) => {
    const runId = c.req.param("id");
    const since = Number(c.req.query("since") ?? 0);
    return streamSSE(c, async (stream) => {
      let seq = since;
      let closed = false;
      const send = async (event: Record<string, unknown>) => {
        if (closed) return;
        await stream.writeSSE({ data: JSON.stringify(event), event: "run" });
        seq += 1;
      };
      for (const event of manager.events(runId, since)) await send(event);
      // Replayed events predate verdicts recorded after the run finished. Send the
      // persisted findings too, so stamps show up when a finished run is reopened.
      for (const finding of manager.findings(runId)) await send({ type: "finding.updated", finding });
      const unsubscribe = manager.subscribe(runId, (event) => void send(event));
      stream.onAbort(() => {
        closed = true;
        unsubscribe();
      });
      // Keep the connection open; a comment every 15s keeps proxies from closing it.
      for (let i = 0; i < 2400 && !closed; i++) {
        await stream.sleep(15_000);
        if (closed) break;
        await stream.writeSSE({ event: "ping", data: String(seq) });
      }
    });
  });

  app.post("/api/runs/:id/stop", (c) => {
    const ok = manager.stopRun(c.req.param("id"));
    return ok ? c.json({ ok: true }) : c.json({ error: "That run is not running." }, 404);
  });

  app.get("/api/runs/:id/graph", (c) => c.json(manager.graph(c.req.param("id"))));
  app.get("/api/runs/:id/findings", (c) => c.json({ findings: manager.findings(c.req.param("id")) }));
  app.get("/api/runs/:id/ledger", (c) => c.json({ calls: manager.ledger(c.req.param("id")) }));

  app.get("/api/findings/:findingId", (c) => {
    const found = manager.findFinding(c.req.param("findingId"), c.req.query("runId") || undefined);
    return found ? c.json(found) : c.json({ error: "No such finding" }, 404);
  });

  app.post("/api/findings/:findingId/verdict", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const decision = String(body.decision ?? "");
    if (!["bug", "not-a-bug", "duplicate", "needs-info"].includes(decision)) {
      return c.json({ error: "Decision must be bug, not-a-bug, duplicate or needs-info." }, 400);
    }
    const runId = c.req.query("runId") || (typeof body.runId === "string" ? body.runId : undefined);
    const finding = manager.recordVerdict(
      c.req.param("findingId"),
      {
        decision: decision as never,
        note: body.note ? String(body.note) : undefined,
        severityOverride: body.severityOverride as never,
        ignoreSimilar: body.ignoreSimilar === true,
      },
      runId,
    );
    return finding ? c.json(finding) : c.json({ error: "No such finding" }, 404);
  });

  app.post("/api/findings/:findingId/replay", async (c) => {
    const result = await manager.replayFinding(c.req.param("findingId"), c.req.query("runId") || undefined);
    return result ? c.json(result) : c.json({ error: "No reproduction script for that finding." }, 404);
  });

  app.get("/api/report/:id", (c) => {
    const runId = c.req.param("id");
    const out = manager.writeReport(runId, opts.fontDir ?? path.join(process.cwd(), "apps", "studio", "public", "fonts"));
    if (!out) return c.json({ error: "No such run" }, 404);
    return c.redirect(`/artifacts/${runId}/report.html`);
  });

  // Evidence files, read-only, path-traversal guarded.
  app.get("/artifacts/:runId/*", (c) => {
    const runId = c.req.param("runId");
    const rest = c.req.path.split(`/artifacts/${runId}/`)[1] ?? "";
    const root = path.join(manager.runsDir(), runId);
    const target = path.resolve(root, decodeURIComponent(rest));
    if (!target.startsWith(path.resolve(root))) return c.json({ error: "Forbidden" }, 403);
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) return c.json({ error: "Not found" }, 404);
    const ext = path.extname(target);
    const types: Record<string, string> = {
      ".png": "image/png",
      ".webp": "image/webp",
      ".html": "text/html; charset=utf-8",
      ".json": "application/json",
      ".txt": "text/plain; charset=utf-8",
      ".webm": "video/webm",
      ".ts": "text/plain; charset=utf-8",
      ".woff2": "font/woff2",
      ".zip": "application/zip",
    };
    return c.body(fs.readFileSync(target), 200, { "content-type": types[ext] ?? "application/octet-stream" });
  });

  // The Studio itself.
  if (opts.studioDir && fs.existsSync(opts.studioDir)) {
    app.use("/*", serveStatic({ root: opts.studioDir }));
    app.get("*", (c) => {
      const index = path.join(opts.studioDir!, "index.html");
      if (fs.existsSync(index)) return c.html(fs.readFileSync(index, "utf8"));
      return c.text("The Studio is not built. Run: bun run --filter @gremlin/studio build", 500);
    });
  }

  return app;
}
