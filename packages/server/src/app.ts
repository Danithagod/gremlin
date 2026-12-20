/** The local HTTP API and SSE stream for the Studio (PRD 15.3). */

import fs from "node:fs";
import path from "node:path";
import { Hono, type Context } from "hono";
import { streamSSE } from "hono/streaming";
import { serveStatic } from "@hono/node-server/serve-static";
import { resolveBrainKind } from "@gremlin/brain";
import { designFixPrompt, findingFixPrompt, followUpPrompt, isRunId, parseTargetUrl } from "@gremlin/core";
import { AppNotReadyError, BusyError, NoModelError, type RunManager } from "./run-manager.js";
import type { AgentFeed, AgentUpdate } from "./agent-feed.js";
import { AgentCommandError, APP_TIMEOUT_MS, answers, appStartHint, backendStartHint, checkBackend, checkReadiness, findDevServers, likeliestApp, type AgentCommand } from "@gremlin/engine";

/**
 * Policy for every /artifacts response: a sandbox without allow-scripts runs no script, and
 * default-src 'none' refuses frames and fetches. allow-same-origin keeps the report's own
 * fonts loading; without scripts the page still cannot read the Studio page or its token.
 */
export const ARTIFACT_POLICY = "sandbox allow-same-origin; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; form-action 'none'; base-uri 'none'";

export function createApp(manager: RunManager, opts: { studioDir?: string; fontDir?: string; token?: string; agent?: AgentFeed } = {}) {
  const app = new Hono();

  // Local server, local names only: a Host that is not 127.0.0.1, localhost or [::1] (a
  // rebound DNS name, say) never reaches the API. Requests without a Host header (tests)
  // pass. This is a guard against DNS rebinding, not an auth mechanism.
  const localHostNames = new Set(["127.0.0.1", "localhost", "[::1]"]);
  app.use("*", async (c, next) => {
    const host = c.req.header("host");
    if (host) {
      let hostname = host;
      try {
        hostname = new URL(`http://${host}`).hostname;
      } catch {
        // fall through with the raw header
      }
      if (!localHostNames.has(hostname)) return c.json({ error: "This Gremlin server is local only.", code: "forbidden" }, 403);
    }
    await next();
  });

  // Write routes need the server's token (PRD §15.4). The Studio gets it in its page; the MCP
  // server reads it from .gremlin/server.json. A page on another origin can neither read the
  // Studio page nor send the custom header without a CORS preflight, which this server refuses.
  app.use("/api/*", async (c, next) => {
    if (opts.token && c.req.method !== "GET" && c.req.header("x-gremlin-token") !== opts.token) {
      return c.json({ error: "This server needs its token for changes.", code: "forbidden" }, 403);
    }
    await next();
  });

  /** Run ids are folder names: anything that is not one is "no such run", never a path. */
  const noSuchRun = (c: Context) => c.json({ error: "No such run", code: "not-found" }, 404);
  const runIdOf = (c: Context): string | null => {
    const id = c.req.param("id") ?? c.req.param("runId");
    return isRunId(id) ? id : null;
  };

  app.post("/api/runs", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const url = String(body.url ?? "").trim();
    if (!url) return c.json({ error: "A URL is required.", code: "invalid-url" }, 400);
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error();
    } catch {
      return c.json({ error: "That is not a full http:// or https:// address.", code: "invalid-url" }, 400);
    }
    const authFile = typeof body.auth === "string" && body.auth.trim() ? body.auth.trim() : undefined;
    if (authFile && !fs.existsSync(authFile)) {
      return c.json({ error: `Session file not found: ${authFile}`, code: "invalid-input" }, 400);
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
        planOnly: Boolean(body.planOnly),
        from: body.from === "agent" ? "agent" : body.from === "cli" ? "cli" : "studio",
      });
      return c.json(summary, 201);
    } catch (err) {
      if (err instanceof BusyError) return c.json({ error: err.message, code: "busy", runId: err.runId }, 409);
      if (err instanceof NoModelError) return c.json({ error: err.message, code: "no-model" }, 412);
      if (err instanceof AppNotReadyError) return c.json({ error: err.message, code: "app-not-ready" }, 412);
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: `Could not start the run: ${message}`, code: "invalid-input" }, 400);
    }
  });

  // Agent sessions (PRD §15.2): the agent sends one command at a time and gets its result.
  app.post("/api/runs/:id/agent", async (c) => {
    if (!runIdOf(c)) return noSuchRun(c);
    const body = (await c.req.json().catch(() => null)) as AgentCommand | null;
    const ops = ["observe", "act", "flag", "design", "finish"];
    if (!body || !ops.includes(String((body as { op?: unknown }).op))) {
      return c.json({ error: `Send {"op": ${ops.map((o) => `"${o}"`).join(" | ")}, ...}.`, code: "invalid-input" }, 400);
    }
    try {
      return c.json(await manager.agentCommand(c.req.param("id"), body));
    } catch (err) {
      if (err instanceof AgentCommandError) {
        const status = err.code === "closed" ? 409 : err.code === "not-allowed" ? 403 : err.code === "not-found" ? 404 : 400;
        return c.json({ error: err.message, code: err.code }, status);
      }
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: `The step failed: ${message.split("\n")[0]}`, code: "step-failed" }, 500);
    }
  });

  // What the coding agent did with a run, from the MCP server after each tool (PRD §15.2):
  // reading findings, replaying one, a verdict, a report. Shown in the Studio as it happens.
  app.post("/api/runs/:id/activity", async (c) => {
    const runId = runIdOf(c);
    if (!runId) return noSuchRun(c);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const tool = String(body.tool ?? "");
    const text = String(body.text ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
    if (!/^gremlin[_ ][a-z_-]{2,40}$/.test(tool) || !text) {
      return c.json({ error: "Send {tool: \"gremlin_…\", text: \"…\"}.", code: "invalid-input" }, 400);
    }
    return manager.recordActivity(runId, { tool, text, ok: body.ok !== false }) ? c.json({ ok: true }) : noSuchRun(c);
  });

  app.get("/api/runs", (c) => c.json({ runs: manager.listRuns() }));

  // Where Gremlin is pointed (PRD §15.4), and every dev server the project declares with its
  // backends and whether each answers now: what must be running before a run. Only the
  // project's own local addresses are probed.
  // The coding agent's session: what it is doing and thinking, as it happens (agent-feed.ts).
  app.get("/api/agent", (c) => c.json(opts.agent?.snapshot() ?? { source: "none", connected: false, session: null, items: [] }));
  app.get("/api/agent/events", (c) => {
    const feed = opts.agent;
    return streamSSE(c, async (stream) => {
      let closed = false;
      const queue: AgentUpdate[] = [{ type: "state", state: feed?.snapshot() ?? { source: "none", connected: false, session: null, items: [] } }];
      let wake: (() => void) | null = null;
      const unsubscribe = feed?.subscribe((u) => {
        queue.push(u);
        wake?.();
      }) ?? (() => {});
      stream.onAbort(() => {
        closed = true;
        unsubscribe();
        wake?.();
      });
      let idle = 0;
      while (!closed) {
        while (queue.length && !closed) await stream.writeSSE({ event: "agent", data: JSON.stringify(queue.shift()) });
        // Wait for the next update, or ping every 15 s so proxies keep the connection.
        const got = await Promise.race([
          new Promise<boolean>((r) => { wake = () => r(true); }),
          stream.sleep(15_000).then(() => false),
        ]);
        wake = null;
        if (!got && !closed && ++idle) await stream.writeSSE({ event: "ping", data: "" });
      }
    });
  });

  app.get("/api/target", async (c) => {
    const found = findDevServers(manager.projectRoot());
    const likely = likeliestApp(found);
    const servers = await Promise.all(
      found.map(async (s) => {
        const url = `http://localhost:${s.port}/`;
        const backendStart = backendStartHint(manager.projectRoot(), s);
        const [up, backends] = await Promise.all([
          answers(url, APP_TIMEOUT_MS),
          Promise.all(s.backends.map(async (b) => {
            const problem = await checkBackend({ ...b, file: s.file });
            return { ...b, answering: problem === null, problem: problem?.message ?? null, start: backendStart };
          })),
        ]);
        return { file: s.file, url, answering: up, start: appStartHint(manager.projectRoot(), s), backends };
      }),
    );
    // Before anything chose an address: the dev server most likely to be the app.
    return c.json({ target: manager.target(), suggested: likely ? `http://localhost:${likely.port}/` : null, devServers: servers });
  });

  app.put("/api/target", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const check = parseTargetUrl(String(body.url ?? ""));
    if (!check.ok) return c.json({ error: check.reason, code: check.code }, 400);
    return c.json({ target: manager.setTarget(check.url.href, "studio") });
  });

  // Onboarding: is a model configured? Never returns the key, only whether one is set.
  // `gremlin` and `tokenOk` let the MCP server confirm it found this project's server.
  app.get("/api/status", (c) => {
    const tokenOk = !opts.token || c.req.header("x-gremlin-token") === opts.token;
    return c.json({
      gremlin: true,
      brain: resolveBrainKind(),
      keySet: Boolean(process.env.GREMLIN_LLM_API_KEY),
      tokenOk,
      // Only to a caller with the token: lets gremlin stop check it stops this process.
      ...(tokenOk ? { pid: process.pid } : {}),
    });
  });

  // Onboarding: does the app answer at this address? One GET with a short timeout; only the
  // status code comes back, never the page. Only addresses Gremlin may test (local, or listed
  // in GREMLIN_ALLOW_ORIGINS) are probed, so this cannot be used to scan other hosts.
  app.get("/api/check", async (c) => {
    const check = parseTargetUrl(String(c.req.query("url") ?? ""));
    if (!check.ok) return c.json({ ok: false, error: check.reason });
    try {
      const res = await fetch(check.url, { redirect: "follow", signal: AbortSignal.timeout(4000) });
      await res.body?.cancel();
      if (res.status >= 500) return c.json({ ok: false, status: res.status, error: `The app answered with an error (${res.status}).` });
      // The page answers; so must the backends its dev server sends requests to.
      const backend = (await checkReadiness(check.url.toString(), manager.projectRoot())).find((p) => p.what === "backend");
      return c.json({ ok: !backend, status: res.status, error: backend?.message });
    } catch {
      return c.json({ ok: false, error: "Nothing answered at this address. Check that the app is running." });
    }
  });

  app.get("/api/runs/:id", (c) => {
    const summary = manager.readSummary(c.req.param("id"));
    return summary ? c.json(summary) : noSuchRun(c);
  });

  app.get("/api/runs/:id/events", (c) => {
    const runId = runIdOf(c);
    // Unknown runs 404 rather than holding an SSE stream open with pings forever.
    if (!runId || !manager.readSummary(runId)) return noSuchRun(c);
    const since = Number(c.req.query("since") ?? 0);
    // A Studio coming back to a run it has already read asks only for events after the last
    // seq it saw (activity recorded after the run finished, say).
    const afterParam = c.req.query("after");
    const after = afterParam !== undefined && Number.isFinite(Number(afterParam)) ? Number(afterParam) : null;
    const fresh = (event: Record<string, unknown>) => after === null || Number(event.seq) > after;
    return streamSSE(c, async (stream) => {
      let seq = since;
      let closed = false;
      const send = async (event: Record<string, unknown>) => {
        if (closed) return;
        await stream.writeSSE({ data: JSON.stringify(event), event: "run" });
        seq += 1;
      };
      // A run this server started streams from memory as it happens. Any other run (a CLI
      // run, or one that finished before this server started) streams from its event log,
      // followed as it grows, so the Studio shows every step either way.
      const live = manager.isLive(runId);
      let offset = 0;
      if (live) {
        for (const event of manager.events(runId, since)) if (fresh(event)) await send(event);
      } else {
        const read = manager.tailEvents(runId, 0);
        offset = read.offset;
        for (const event of read.events.slice(since)) if (fresh(event)) await send(event);
      }
      // Replayed events predate verdicts recorded after the run finished. Send the
      // persisted findings too, so stamps show up when a finished run is reopened.
      for (const finding of manager.findings(runId)) await send({ type: "finding.updated", finding });
      const unsubscribe = live ? manager.subscribe(runId, (event) => void send(event)) : () => {};
      stream.onAbort(() => {
        closed = true;
        unsubscribe();
      });
      // Keep the connection open (a ping every 15 s keeps proxies from closing it) and read
      // what a log-followed run added each second.
      for (let tick = 1; tick <= 36_000 && !closed; tick++) {
        await stream.sleep(1000);
        if (closed) break;
        if (!live) {
          const read = manager.tailEvents(runId, offset);
          offset = read.offset;
          for (const event of read.events) await send(event);
        }
        if (tick % 15 === 0) await stream.writeSSE({ event: "ping", data: String(seq) });
      }
    });
  });

  // Live view: the running browser as JPEG frames, at most ~12 a second. Only the newest
  // frame is kept, so a slow viewer skips frames instead of falling behind.
  app.get("/api/runs/:id/live", (c) => {
    const runId = runIdOf(c);
    if (!runId) return noSuchRun(c);
    return streamSSE(c, async (stream) => {
      let latest: string | null = null;
      let closed = false;
      const stop = manager.watchFrames(runId, (frame) => {
        latest = frame;
      });
      if (!stop) {
        await stream.writeSSE({ event: "end", data: "not running" });
        return;
      }
      stream.onAbort(() => {
        closed = true;
        stop();
      });
      let idle = 0;
      while (!closed) {
        if (latest) {
          const frame = latest;
          latest = null;
          idle = 0;
          await stream.writeSSE({ event: "frame", data: frame });
        } else if (++idle % 125 === 0) {
          // Every ~10 s without frames: end the stream once the run is over.
          if (manager.readSummary(runId)?.status !== "running") break;
          await stream.writeSSE({ event: "ping", data: "" });
        }
        await stream.sleep(80);
      }
      stop();
      if (!closed) await stream.writeSSE({ event: "end", data: "finished" });
    });
  });

  app.post("/api/runs/:id/stop", (c) => {
    if (!runIdOf(c)) return noSuchRun(c);
    const ok = manager.stopRun(c.req.param("id"));
    if (!manager.readSummary(c.req.param("id"))) return noSuchRun(c);
    return c.json({ ok, summary: manager.readSummary(c.req.param("id")) });
  });

  app.get("/api/runs/:id/graph", (c) => {
    if (!runIdOf(c)) return noSuchRun(c);
    return c.json(manager.graph(c.req.param("id")));
  });
  app.get("/api/runs/:id/findings", (c) => {
    if (!runIdOf(c)) return noSuchRun(c);
    return c.json({ findings: manager.findings(c.req.param("id")) });
  });
  app.get("/api/runs/:id/design", (c) => {
    if (!runIdOf(c)) return noSuchRun(c);
    return c.json({ issues: manager.designIssues(c.req.param("id")) });
  });
  // The learned design system (PRD §15.6): a run's, or the latest; accept it into the project.
  app.get("/api/design-system", (c) => {
    const runId = c.req.query("runId") || undefined;
    if (runId && !isRunId(runId)) return c.json({ error: "No such run", code: "not-found" }, 404);
    return c.json(manager.designSystem(runId));
  });
  app.post("/api/design-system/accept", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { runId?: unknown };
    const done = manager.acceptDesignSystem(typeof body.runId === "string" ? body.runId : undefined);
    return done ? c.json(done) : c.json({ error: "No learned design system yet. Run Gremlin first.", code: "not-found" }, 404);
  });
  app.post("/api/design-system/variant", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { runId?: unknown; issueId?: unknown };
    if (typeof body.runId !== "string" || typeof body.issueId !== "string") return c.json({ error: "Send {runId, issueId}.", code: "invalid-input" }, 400);
    return manager.acceptDesignVariant(body.runId, body.issueId)
      ? c.json({ ok: true })
      : c.json({ error: "No drift issue with that id in that run.", code: "not-found" }, 404);
  });
  // The project's design reference (gremlin.config.json "design"), and files that look like tokens.
  app.get("/api/design-reference", (c) => c.json(manager.designReference()));
  app.put("/api/design-reference", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { tokens?: unknown; references?: unknown; notes?: unknown } | null;
    const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : undefined);
    if (!body) return c.json({ error: "Send {tokens?, references?, notes?}.", code: "invalid-input" }, 400);
    try {
      return c.json(manager.setDesignReference({ tokens: list(body.tokens), references: list(body.references), notes: typeof body.notes === "string" ? body.notes : undefined }));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err), code: "invalid-input" }, 400);
    }
  });
  // Declared claims (gremlin.properties.json): the developer's own specification.
  app.get("/api/properties", (c) => c.json(manager.declared()));
  app.post("/api/properties", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const str = (v: unknown) => (typeof v === "string" ? v : undefined);
    if (!body || !str(body.claim) || !str(body.page)) return c.json({ error: "Send {page, claim, when?, kind?, id?}.", code: "invalid-input" }, 400);
    try {
      return c.json(manager.declare({ page: str(body.page)!, claim: str(body.claim)!, when: str(body.when), kind: str(body.kind) as never, id: str(body.id) }));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err), code: "invalid-input" }, 400);
    }
  });
  app.delete("/api/properties/:claimId", (c) =>
    manager.removeDeclared(c.req.param("claimId")) ? c.json(manager.declared()) : c.json({ error: "No such claim", code: "not-found" }, 404),
  );
  // The plan (gremlin.plan.json): features, scenarios, and questions for the team (PRD §9.11).
  app.get("/api/plan", (c) => c.json(manager.plan()));
  app.post("/api/plan/answers", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { answers?: unknown } | null;
    const answers = Array.isArray(body?.answers)
      ? body!.answers.flatMap((a) => (a && typeof a === "object" && typeof (a as { id?: unknown }).id === "string" && typeof (a as { answer?: unknown }).answer === "string" ? [a as { id: string; answer: string }] : []))
      : [];
    if (!answers.length) return c.json({ error: "Send {answers: [{id, answer}]}.", code: "invalid-input" }, 400);
    try {
      return c.json(manager.answerPlan(answers));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err), code: "not-found" }, 404);
    }
  });
  // The team's check of the plan before a run (decision, 19 Dec 2026): one write of everything
  // they decided. Malformed parts are dropped, never guessed.
  app.post("/api/plan/review", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") return c.json({ error: "Send the review as JSON.", code: "invalid-input" }, 400);
    const strings = (v: unknown, max: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, max) : undefined);
    const review = {
      answers: Array.isArray(body.answers)
        ? body.answers.flatMap((a) => (a && typeof a === "object" && typeof (a as { id?: unknown }).id === "string" && typeof (a as { answer?: unknown }).answer === "string" ? [a as { id: string; answer: string }] : [])).slice(0, 20)
        : undefined,
      skip: strings(body.skip, 64),
      added: Array.isArray(body.added)
        ? body.added.flatMap((a) => (a && typeof a === "object" && typeof (a as { feature?: unknown }).feature === "string" && typeof (a as { title?: unknown }).title === "string" ? [a as { feature: string; title: string }] : [])).slice(0, 32)
        : undefined,
      intended: strings(body.intended, 8),
      audience: typeof body.audience === "string" ? body.audience : undefined,
      character: typeof body.character === "string" ? body.character : undefined,
    };
    try {
      return c.json(manager.reviewPlan(review));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err), code: "not-found" }, 404);
    }
  });
  app.post("/api/plan/replan", (c) => c.json({ plan: manager.replan() }));
  app.get("/api/runs/:id/plan", (c) => {
    if (!runIdOf(c)) return noSuchRun(c);
    const result = manager.planResult(c.req.param("id"));
    return result ? c.json(result) : c.json({ error: "This run did not plan.", code: "not-found" }, 404);
  });
  app.get("/api/runs/:id/declared", (c) => {
    if (!runIdOf(c)) return noSuchRun(c);
    return c.json(manager.declaredOutcomes(c.req.param("id")) ?? { claims: [], errors: [] });
  });
  app.get("/api/runs/:id/ledger", (c) => {
    if (!runIdOf(c)) return noSuchRun(c);
    return c.json({ calls: manager.ledger(c.req.param("id")) });
  });

  app.get("/api/findings/:findingId", (c) => {
    const found = manager.findFinding(c.req.param("findingId"), c.req.query("runId") || undefined);
    return found ? c.json(found) : c.json({ error: "No such finding", code: "not-found" }, 404);
  });

  app.post("/api/findings/:findingId/verdict", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const decision = String(body.decision ?? "");
    if (!["bug", "not-a-bug", "duplicate", "needs-info"].includes(decision)) {
      return c.json({ error: "Decision must be bug, not-a-bug, duplicate or needs-info.", code: "invalid-input" }, 400);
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
    return finding ? c.json(finding) : c.json({ error: "No such finding", code: "not-found" }, 404);
  });

  app.post("/api/findings/:findingId/replay", async (c) => {
    const runId = c.req.query("runId") || undefined;
    if (runId !== undefined && !isRunId(runId)) return noSuchRun(c);
    const result = await manager.replayFinding(c.req.param("findingId"), runId);
    return result ? c.json(result) : c.json({ error: "No reproduction script for that finding.", code: "no-repro" }, 404);
  });

  // The Studio's Fix button (decisions, 21 Dec 2026): a short prompt naming the finding or design
  // issue and the Gremlin tools that read it and check the fix, queued into the agent's OpenCode
  // session. Without a session, the prompt comes back for the person to copy into any agent.
  app.get("/api/runs/:id/fixes", (c) => {
    const runId = runIdOf(c);
    return runId ? c.json({ fixes: manager.fixes(runId) }) : noSuchRun(c);
  });
  app.post("/api/runs/:id/fix", async (c) => {
    const runId = runIdOf(c);
    if (!runId) return noSuchRun(c);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const kind = body.kind === "finding" || body.kind === "design" ? body.kind : null;
    const id = typeof body.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(body.id) ? body.id : null;
    if (!kind || !id || (body.note !== undefined && typeof body.note !== "string")) {
      return c.json({ error: 'Send {kind: "finding" | "design", id, note?, send?}.', code: "invalid-input" }, 400);
    }
    const note = body.note as string | undefined;
    const followUp = body.followUp === true;
    if (followUp && !note?.trim()) return c.json({ error: "A follow-up needs your words.", code: "invalid-input" }, 400);
    let prompt: string;
    if (followUp) {
      const finding = kind === "finding" ? manager.findFinding(id, runId)?.finding : undefined;
      const issue = kind === "design" ? manager.designIssues(runId).find((d) => d.id === id) : undefined;
      const title = finding?.title ?? issue?.title;
      if (title === undefined) return c.json({ error: `No such ${kind === "finding" ? "finding" : "design issue"} in that run.`, code: "not-found" }, 404);
      prompt = followUpPrompt(runId, { kind, id, title, canReplay: Boolean(finding?.repro) }, note!);
    } else if (kind === "finding") {
      const found = manager.findFinding(id, runId);
      if (!found) return c.json({ error: "No such finding in that run.", code: "not-found" }, 404);
      // "Fix again": only a replay after the last fix went out says the fix did not hold.
      const record = manager.fixes(runId)[id];
      const after = record?.sentAt != null && record.replay && record.replay.at > record.sentAt ? record.replay : null;
      prompt = findingFixPrompt(runId, found.finding, { note, lastReplay: after });
    } else {
      const issue = manager.designIssues(runId).find((d) => d.id === id);
      if (!issue) return c.json({ error: "No such design issue in that run.", code: "not-found" }, 404);
      prompt = designFixPrompt(runId, issue, { note });
    }
    if (body.send === false) return c.json({ prompt, sent: false });
    const sent = opts.agent ? await opts.agent.prompt(prompt) : ({ ok: false, code: "no-agent", message: "No OpenCode session is open in this project." } as const);
    if (!sent.ok) return c.json({ prompt, sent: false, error: sent.message, code: sent.code }, sent.code === "no-agent" ? 409 : 502);
    manager.recordFixSent(runId, id);
    return c.json({ prompt, sent: true, sessionId: sent.sessionId });
  });
  // Settle for a fix (accept it), or take that back.
  app.post("/api/runs/:id/fix/settle", async (c) => {
    const runId = runIdOf(c);
    if (!runId) return noSuchRun(c);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const id = typeof body.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(body.id) ? body.id : null;
    if (!id || typeof body.settled !== "boolean") return c.json({ error: "Send {id, settled: true | false}.", code: "invalid-input" }, 400);
    const record = manager.settleFix(runId, id, body.settled);
    return record ? c.json({ record }) : noSuchRun(c);
  });
  // "Look again": a fresh shot of the section a design issue was measured in, as the page is now.
  app.post("/api/runs/:id/design/:issueId/look", async (c) => {
    const runId = runIdOf(c);
    const issueId = c.req.param("issueId");
    if (!runId) return noSuchRun(c);
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(issueId)) return c.json({ error: "No such design issue in that run.", code: "not-found" }, 404);
    try {
      const look = await manager.lookAgainAt(runId, issueId);
      if (look === "no-issue") return c.json({ error: "No such design issue in that run.", code: "not-found" }, 404);
      if (look === "no-region") return c.json({ error: "Gremlin kept no position for this issue's elements.", code: "invalid-input" }, 400);
      if (look === "other-origin") return c.json({ error: "That page is not on the run's app.", code: "not-allowed" }, 403);
      return c.json({ look });
    } catch (err) {
      const message = err instanceof Error ? err.message.split("\n")[0] : String(err);
      return c.json({ error: `Could not open the page: ${message}`, code: "app-not-ready" }, 502);
    }
  });

  // Write the static report and say where it is (for the Studio's Export button and the MCP server).
  app.post("/api/runs/:id/report", (c) => {
    const runId = runIdOf(c);
    if (!runId) return noSuchRun(c);
    const out = manager.writeReport(runId, opts.fontDir ?? path.join(process.cwd(), "apps", "studio", "public", "fonts"));
    if (!out) return noSuchRun(c);
    return c.json({ htmlPath: out, url: `/artifacts/${runId}/report.html` });
  });

  // Serve an existing report; never write on GET (a page on another origin can send a GET).
  app.get("/api/report/:id", (c) => {
    const runId = runIdOf(c);
    if (!runId) return noSuchRun(c);
    const report = path.join(manager.runsDir(), runId, "report.html");
    if (!fs.existsSync(report)) return c.json({ error: "No report yet. Export it first.", code: "not-found" }, 404);
    return c.redirect(`/artifacts/${runId}/report.html`);
  });

  // Evidence files, read-only, path-traversal guarded.
  app.get("/artifacts/:runId/*", (c) => {
    const runId = runIdOf(c);
    if (!runId) return noSuchRun(c);
    const rest = c.req.path.split(`/artifacts/${runId}/`)[1] ?? "";
    const root = path.resolve(manager.runsDir(), runId);
    const target = path.resolve(root, decodeURIComponent(rest));
    const rel = path.relative(root, target);
    if (rel.startsWith("..") || path.isAbsolute(rel)) return c.json({ error: "Not found", code: "not-found" }, 404);
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) return c.json({ error: "Not found", code: "not-found" }, 404);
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
    return c.body(fs.readFileSync(target), 200, {
      "content-type": types[ext] ?? "application/octet-stream",
      // A run folder can hold HTML Gremlin did not write (a committed or copied run), served on
      // the Studio's own origin, whose page carries the write token. No script runs in any
      // artifact: report.html needs none, only its inline styles, fonts and pictures.
      "content-security-policy": ARTIFACT_POLICY,
      "x-content-type-options": "nosniff",
    });
  });

  // The Studio itself.
  if (opts.studioDir && fs.existsSync(opts.studioDir)) {
    // The page itself, with the token in a meta tag for the Studio's write calls.
    const page = (c: Context) => {
      const index = path.join(opts.studioDir!, "index.html");
      if (!fs.existsSync(index)) return c.text("The Studio is not built. Run: bun run --filter @gremlin/studio build", 500);
      const html = fs.readFileSync(index, "utf8");
      return c.html(opts.token ? html.replace("<head>", `<head><meta name="gremlin-token" content="${opts.token}">`) : html);
    };
    app.get("/", page);
    app.get("/index.html", page);
    app.use("/*", serveStatic({ root: opts.studioDir }));
    app.get("*", (c) => {
      const index = path.join(opts.studioDir!, "index.html");
      if (fs.existsSync(index)) return page(c);
      return c.text("The Studio is not built. Run: bun run --filter @gremlin/studio build", 500);
    });
  }

  return app;
}
