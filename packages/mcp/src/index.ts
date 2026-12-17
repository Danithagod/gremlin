/**
 * Gremlin as an MCP server (PRD §15.2, §15.4). A thin client of this project's Gremlin server:
 * it finds the server through .gremlin/server.json, or starts one, so every run an agent starts
 * is the same run the Studio shows live. Every tool has an input and an output schema; results
 * carry structuredContent plus the same JSON as text for clients that read only text. Errors are
 * results with isError and one of a closed set of codes, never thrown.
 */

import fs from "node:fs";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { FINAL_RUN_STATES, RUN_STATES, parseTargetUrl, type Finding, type RunState } from "@gremlin/core";
import { findServer, type RunSummary, type ServerInfo } from "@gremlin/server";

export const ERROR_CODES = [
  "not-found",
  "invalid-url",
  "invalid-input",
  "not-allowed",
  "forbidden",
  "busy",
  "not-finished",
  "no-repro",
  "server-unavailable",
  "no-model",
  "closed",
  "step-failed",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export class ToolError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const SEVERITIES = ["critical", "high", "medium", "low"] as const;
const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const FINDING_STATUSES = ["candidate", "confirmed", "flaky", "not-reproduced"] as const;
const DECISIONS = ["bug", "not-a-bug", "duplicate", "needs-info"] as const;
const MODES = ["explore", "chaos", "soak", "mission"] as const;

// ---------------------------------------------------------------- schemas (exported for tests)

const runState = z.enum(RUN_STATES as [RunState, ...RunState[]]);
const usage = z.object({ used: z.number(), limit: z.number().nullable() });

const signalList = z
  .array(z.object({ detector: z.string(), message: z.string(), stepId: z.string() }))
  .describe("Problems Gremlin's detectors and model saw since you last heard: errors, failed requests, dead controls, slow interactions, layout and accessibility issues");

export const observationShape = {
  surfaceId: z.string(),
  url: z.string(),
  text: z.string().describe("The screen as text: roles, names and visible text"),
  actions: z
    .array(z.object({ id: z.string(), label: z.string(), kind: z.string(), risk: z.string() }))
    .describe("What can be done on this screen; pass an id to gremlin_act"),
  signals: signalList,
  screenshot: z.string().nullable().describe("Absolute path of the screenshot (also attached as an image)"),
};

const locatorFields = {
  role: z.string().optional().describe("ARIA role, e.g. button, link, heading, textbox"),
  name: z.string().optional().describe("Accessible name (the visible label)"),
  css: z.string().optional().describe("CSS selector, when role and name are not enough"),
};

/** The machine-checkable expectation behind a flag (core FlagCheck). */
export const flagCheck = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), text: z.string().min(1), shouldBe: z.enum(["visible", "absent"]) }),
  z.object({ kind: z.literal("element"), ...locatorFields, shouldBe: z.enum(["visible", "hidden", "enabled", "disabled"]) }),
  z.object({ kind: z.literal("count"), ...locatorFields, equals: z.number().int().min(0) }),
  z.object({ kind: z.literal("value"), ...locatorFields, equals: z.string() }),
  z.object({ kind: z.literal("url"), contains: z.string().min(1) }),
]);

export const statusShape = {
  runId: z.string(),
  state: runState,
  final: z.boolean().describe("True in completed, stopped and failed: findings no longer change"),
  phase: z.string().nullable(),
  url: z.string(),
  elapsedMs: z.number().nullable(),
  budgets: z.object({ steps: usage, minutes: usage, modelCalls: usage }),
  findings: z.object({ total: z.number(), confirmed: z.number(), flaky: z.number(), notReproduced: z.number(), candidate: z.number() }),
  studioUrl: z.string(),
  error: z.string().optional(),
};

export const schemas = {
  gremlin_run: {
    input: {
      url: z.string().describe("The app to test, e.g. http://localhost:3000. Local addresses only, unless listed in GREMLIN_ALLOW_ORIGINS."),
      modes: z.array(z.enum(MODES)).min(1).optional().describe("Default: explore, chaos, soak"),
      minutes: z.number().int().min(1).max(60).optional().describe("Time budget in minutes (default 5)"),
      steps: z.number().int().min(1).max(2000).optional().describe("Step budget (default 250)"),
      modelCalls: z.number().int().min(1).max(500).optional().describe("Model call budget (default 400). Gremlin always runs with its model."),
    },
    output: {
      runId: z.string(),
      state: runState,
      url: z.string(),
      studioUrl: z.string().describe("Open this to watch the run live"),
    },
  },
  gremlin_open: {
    input: {
      url: z.string().describe("The app's local address, e.g. http://localhost:3000"),
      minutes: z.number().int().min(1).max(120).optional().describe("Session time limit (default 30). The session also ends after 10 idle minutes."),
      allowDestructive: z.boolean().optional().describe("Allow deleting, paying, signing out and similar actions (default false)"),
    },
    output: { runId: z.string(), studioUrl: z.string(), ...observationShape },
  },
  gremlin_observe: {
    input: {
      runId: z.string(),
      screenshot: z.boolean().optional().describe("Attach a screenshot of the screen (default true)"),
    },
    output: observationShape,
  },
  gremlin_act: {
    input: {
      runId: z.string(),
      actionId: z.string().optional().describe("An action id from gremlin_observe"),
      value: z.string().max(2000).optional().describe("For a fill action: the text to type instead of Gremlin's default"),
      option: z.string().max(500).optional().describe("For a select action: the option to choose"),
      goto: z.string().max(2000).optional().describe("Open a path or URL on the same app, e.g. /settings"),
      reload: z.boolean().optional().describe("Reload the page"),
      press: z.string().max(40).optional().describe("Press a key, e.g. Escape, Enter, Tab"),
    },
    output: {
      stepId: z.string(),
      actionLabel: z.string(),
      changedScreen: z.boolean(),
      url: z.string(),
      durationMs: z.number(),
      settleMs: z.number(),
      actionError: z.string().nullable().describe("Set when the action itself failed, e.g. the element was covered or gone"),
      signals: signalList,
    },
  },
  gremlin_flag: {
    input: {
      runId: z.string(),
      title: z.string().min(3).max(200).describe("What is wrong, as a user would say it"),
      expected: z.string().min(3).max(1000),
      actual: z.string().min(3).max(1000),
      severity: z.enum(SEVERITIES).optional(),
      check: flagCheck.describe("What the screen should show if the app were right. Gremlin replays your steps and confirms the bug when this check fails 3 of 3 times."),
    },
    output: { flagged: z.literal(true), stepId: z.string(), note: z.string() },
  },
  gremlin_design: {
    input: {
      runId: z.string(),
      phone: z.boolean().optional().describe("Also measure and review at a phone size (390×844); the viewport is put back after"),
    },
    output: {
      url: z.string(),
      factsMeasured: z.number().int(),
      basis: z.enum(["tokens", "page"]).describe("tokens: compared with the project's design reference; page: with what the screen itself mostly uses"),
      modelReviewed: z.boolean().describe("False when the model gave no usable answer: every measured fact is then listed as its own issue"),
      screenshot: z.string().nullable().describe("Absolute path of the screenshot the model saw"),
      issues: z.array(
        z.object({
          id: z.string(),
          title: z.string(),
          severity: z.enum(["high", "medium", "low"]),
          why: z.string(),
          fix: z.string(),
          viewports: z.array(z.string()),
          facts: z.array(z.object({ kind: z.string(), message: z.string(), selector: z.string(), value: z.string(), expected: z.string() })),
          crop: z.string().nullable().describe("Absolute path of a crop with the elements outlined"),
        }),
      ),
      opinions: z.array(z.object({ title: z.string(), why: z.string() })).describe("What the model saw with no measurement behind it: worth a look, not a finding"),
      intentional: z.array(z.object({ fact: z.string(), reason: z.string() })).describe("Measured departures the model judged deliberate"),
    },
  },
  gremlin_design_reference: {
    input: {
      tokens: z.array(z.string()).optional().describe("Project-relative files holding design tokens: CSS with custom properties, a Tailwind config, a JSON token file, a taste canvas"),
      references: z.array(z.string()).optional().describe("Project-relative pictures (PNG, JPEG, WebP) of how screens should look"),
      notes: z.string().max(4000).optional().describe("Rules in words, e.g. 'Headings in Fraunces, body in Inter; 8px grid; radius 10 on cards'"),
    },
    output: {
      configured: z.boolean(),
      tokens: z.array(z.string()),
      references: z.array(z.string()),
      notes: z.string(),
      read: z.object({ fonts: z.array(z.string()), colors: z.number().int(), spacing: z.array(z.number()), radii: z.array(z.number()), images: z.number().int() }).nullable(),
      suggestions: z.array(z.string()).describe("Files in the project that look like design tokens"),
      missing: z.array(z.string()).describe("Configured files that do not exist"),
    },
  },
  gremlin_declare: {
    input: {
      page: z.string().max(300).optional().describe('Path of the page the claim is about, "*" for any one segment: "/settings", "/docs/*", "/"'),
      claim: z.string().max(400).optional().describe('One plain sentence that must hold, e.g. "The cart badge equals the number of items in the cart"'),
      when: z.string().max(200).optional().describe('For claims about an action: what is done, e.g. "the theme switch is clicked", "Escape is pressed with the search panel open"'),
      kind: z.enum(["invariant", "contract", "persists"]).optional().describe('Optional; "persists" for changes that must survive a reload'),
      id: z.string().max(24).optional().describe("Replace the claim with this id instead of adding one"),
      remove: z.string().max(24).optional().describe("Remove the claim with this id"),
      runId: z.string().optional().describe("Instead: what became of each claim in this run"),
    },
    output: {
      claims: z.array(z.object({
        id: z.string(), page: z.string(), claim: z.string(), when: z.string().optional(), kind: z.string().optional(),
        status: z.enum(["held", "violated", "unchecked", "not-placed"]).optional(), note: z.string().optional(),
      })),
      errors: z.array(z.string()),
      file: z.string(),
    },
  },
  gremlin_finish: {
    input: { runId: z.string() },
    output: { runId: z.string(), state: runState, studioUrl: z.string() },
  },
  gremlin_status: { input: { runId: z.string() }, output: statusShape },
  gremlin_wait: {
    input: {
      runId: z.string(),
      timeoutSeconds: z
        .number()
        .int()
        .min(5)
        .max(600)
        .optional()
        .describe("How long to wait at most (default 45; many clients cancel a call after 60 s)"),
    },
    output: { ...statusShape, timedOut: z.boolean().describe("True if the run is still going when the wait ended") },
  },
  gremlin_findings: {
    input: {
      runId: z.string(),
      status: z.enum(FINDING_STATUSES).optional().describe("confirmed = reproduced in fresh browsers"),
      minSeverity: z.enum(SEVERITIES).optional(),
      limit: z.number().int().min(1).max(100).optional().describe("Default 50"),
    },
    output: {
      runId: z.string(),
      state: runState,
      final: z.boolean(),
      total: z.number().describe("Matching findings before the limit"),
      findings: z.array(
        z.object({
          id: z.string(),
          title: z.string(),
          severity: z.enum(SEVERITIES),
          status: z.enum(FINDING_STATUSES),
          category: z.string(),
          actual: z.string(),
          verdict: z.enum(DECISIONS).nullable(),
        }),
      ),
    },
  },
  gremlin_finding: {
    input: { runId: z.string(), findingId: z.string().describe("e.g. GR-003") },
    output: {
      runId: z.string(),
      id: z.string(),
      title: z.string(),
      severity: z.enum(SEVERITIES),
      status: z.enum(FINDING_STATUSES),
      category: z.string(),
      confidence: z.number(),
      expected: z.string(),
      actual: z.string(),
      steps: z.array(z.string()),
      reproScript: z.string().nullable().describe("Absolute path of the Playwright script that reproduces it"),
      reproduced: z.object({ reproduced: z.number(), attempts: z.number() }).nullable(),
      evidence: z.array(z.object({ kind: z.string(), path: z.string() })),
      verdict: z.enum(DECISIONS).nullable(),
    },
  },
  gremlin_replay: {
    input: { runId: z.string(), findingId: z.string() },
    output: {
      runId: z.string(),
      findingId: z.string(),
      attempts: z.number(),
      reproduced: z.number(),
      result: z.enum(["fixed", "still-broken", "flaky", "inconclusive"]),
    },
  },
  gremlin_verdict: {
    input: {
      runId: z.string(),
      findingId: z.string(),
      decision: z.enum(DECISIONS),
      note: z.string().max(2000).optional(),
      severityOverride: z.enum(SEVERITIES).optional(),
      ignoreSimilar: z.boolean().optional().describe("With not-a-bug: suppress similar findings on future runs"),
    },
    output: { runId: z.string(), findingId: z.string(), decision: z.enum(DECISIONS), recorded: z.literal(true) },
  },
  gremlin_stop: {
    input: { runId: z.string() },
    output: { runId: z.string(), state: runState, stopped: z.boolean().describe("False if the run had already ended") },
  },
  gremlin_runs: {
    input: { limit: z.number().int().min(1).max(50).optional().describe("Default 10") },
    output: {
      runs: z.array(z.object({ runId: z.string(), url: z.string(), state: runState, startedAt: z.string(), findings: z.number() })),
    },
  },
  gremlin_report: {
    input: { runId: z.string() },
    output: { runId: z.string(), htmlPath: z.string(), url: z.string() },
  },
} as const;

// ---------------------------------------------------------------- the server connection

export interface McpOptions {
  baseDir: string;
  version: string;
  /** Start this project's server in the background; resolves to its URL */
  launchServer: () => Promise<string>;
}

class Backend {
  private info: ServerInfo | null = null;
  constructor(private opts: McpOptions) {}

  private async ensure(): Promise<ServerInfo> {
    if (this.info) return this.info;
    let info = await findServer(this.opts.baseDir);
    if (!info) {
      try {
        await this.opts.launchServer();
      } catch (err) {
        throw new ToolError("server-unavailable", err instanceof Error ? err.message : String(err));
      }
      info = await findServer(this.opts.baseDir);
    }
    if (!info) throw new ToolError("server-unavailable", "Could not start or find this project's Gremlin server.");
    this.info = info;
    return info;
  }

  get studioUrl(): string {
    return this.info?.url ?? "";
  }

  get runsDir(): string {
    return path.join(this.opts.baseDir, "runs");
  }

  /** Call the server; one retry after finding (or restarting) it, if the connection fails. */
  async call<T>(method: "GET" | "POST" | "PUT" | "DELETE", route: string, body?: unknown): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const info = await this.ensure();
      let res: Response;
      try {
        res = await fetch(new URL(route, info.url), {
          method,
          headers: { "x-gremlin-token": info.token, ...(body === undefined ? {} : { "content-type": "application/json" }) },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(routeTimeoutMs(route)),
        });
      } catch (err) {
        // A call that timed out reached the server; retrying would just wait again.
        if (err instanceof Error && err.name === "TimeoutError") {
          throw new ToolError(
            "step-failed",
            routeTimeoutMs(route) >= 120_000
              ? "The server accepted the call but did not finish in time (120 s)."
              : "The server did not answer in time (30 s).",
          );
        }
        this.info = null;
        if (attempt === 0) continue;
        throw new ToolError("server-unavailable", "This project's Gremlin server stopped answering.");
      }
      const data = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string };
      if (!res.ok) {
        // An older (or newer) server that does not know a route answers 404 with no code:
        // say that the two halves are different versions instead of "not found".
        if (res.status === 404 && !data.code && info.version && info.version !== this.opts.version) {
          throw new ToolError(
            "server-unavailable",
            `This project's Gremlin server is version ${info.version}, this MCP client is ${this.opts.version}. Restart it: gremlin stop, then run the command again.`,
          );
        }
        const code = (ERROR_CODES as readonly string[]).includes(String(data.code)) ? (data.code as ErrorCode) : res.status === 404 ? "not-found" : "invalid-input";
        throw new ToolError(code, data.error ?? `Request failed (${res.status})`);
      }
      return data;
    }
  }

  async summary(runId: string): Promise<RunSummary> {
    return this.call<RunSummary>("GET", `/api/runs/${encodeURIComponent(runId)}`);
  }

  async findings(runId: string): Promise<Finding[]> {
    return (await this.call<{ findings: Finding[] }>("GET", `/api/runs/${encodeURIComponent(runId)}/findings`)).findings;
  }
}

// ---------------------------------------------------------------- helpers

/**
 * How long one server call may take. Agent commands and replays drive a browser and can
 * legitimately take a while; everything else is a quick read or write.
 */
export function routeTimeoutMs(route: string): number {
  if (/^\/api\/runs\/[^/]+\/agent(\?|$)/.test(route)) return 120_000;
  if (/^\/api\/findings\/[^/]+\/replay(\?|$)/.test(route)) return 120_000;
  return 30_000;
}

/** Local addresses always; anything else only if listed in GREMLIN_ALLOW_ORIGINS (comma-separated). */
export function checkTargetUrl(raw: string, env = process.env): URL {
  const check = parseTargetUrl(raw, env);
  if (!check.ok) throw new ToolError(check.code, check.reason);
  return check.url;
}

const isFinal = (state: RunState) => FINAL_RUN_STATES.includes(state);

function stateOf(summary: RunSummary): RunState {
  return summary.state ?? (summary.status as RunState);
}

function statusFrom(summary: RunSummary, findings: Finding[], studioUrl: string): z.infer<z.ZodObject<typeof statusShape>> {
  const state = stateOf(summary);
  const count = (s: string) => findings.filter((f) => f.status === s).length;
  const end = summary.endedAt ?? (isFinal(state) ? null : Date.now());
  return {
    runId: summary.runId,
    state,
    final: isFinal(state),
    phase: summary.phase ?? null,
    url: summary.url,
    elapsedMs: end == null ? null : Math.max(0, end - summary.startedAt),
    budgets: {
      steps: { used: summary.steps, limit: summary.limits?.steps ?? null },
      minutes: {
        used: end == null ? 0 : Math.round(((end - summary.startedAt) / 60_000) * 10) / 10,
        limit: summary.limits ? summary.limits.timeMs / 60_000 : null,
      },
      modelCalls: { used: summary.modelCalls, limit: summary.limits?.modelCalls ?? null },
    },
    findings: {
      total: findings.length,
      confirmed: count("confirmed"),
      flaky: count("flaky"),
      notReproduced: count("not-reproduced"),
      candidate: count("candidate"),
    },
    studioUrl: studioUrl ? `${studioUrl.replace(/\/$/, "")}/?run=${summary.runId}` : "",
    ...(summary.error ? { error: summary.error } : {}),
  };
}

function ok<T extends object>(summary: string, data: T) {
  return { content: [{ type: "text" as const, text: `${summary}\n${JSON.stringify(data, null, 2)}` }], structuredContent: data as Record<string, unknown> };
}

/**
 * Errors carry no structuredContent: MCP clients check it against the tool's output schema even
 * on errors. The code is the first word in brackets: "Error [busy]: ...".
 */
function fail(err: unknown) {
  const e = err instanceof ToolError ? err : new ToolError("invalid-input", err instanceof Error ? err.message : String(err));
  return { isError: true, content: [{ type: "text" as const, text: `Error [${e.code}]: ${e.message}` }] };
}

/** The error code in a failed tool result, for clients and tests. */
export function errorCodeOf(result: { isError?: boolean; content?: { type: string; text?: string }[] }): ErrorCode | null {
  if (!result.isError) return null;
  const m = result.content?.find((c) => c.type === "text")?.text?.match(/^Error \[([a-z-]+)\]/);
  return m && (ERROR_CODES as readonly string[]).includes(m[1]!) ? (m[1] as ErrorCode) : null;
}

async function requireFinal(backend: Backend, runId: string, what: string): Promise<RunSummary> {
  const summary = await backend.summary(runId);
  if (!isFinal(stateOf(summary))) {
    throw new ToolError("not-finished", `Run ${runId} is ${stateOf(summary)}. ${what} once it has finished: call gremlin_wait first.`);
  }
  return summary;
}

// ---------------------------------------------------------------- tools

export function createMcpServer(opts: McpOptions): McpServer {
  const backend = new Backend(opts);
  /** Sessions this MCP process opened and has not finished: finished when the transport closes. */
  const openedSessions = new Set<string>();
  const server = new McpServer(
    { name: "gremlin", version: opts.version },
    {
      instructions:
        "Gremlin is a test harness for the web app you are building, run on its local dev server. You drive a real browser; Gremlin watches every step " +
        "(errors, failed requests, dead controls, slow interactions, layout, accessibility), its own model checks what each screen should do, and every bug " +
        "is reproduced in fresh browsers before it counts. The loop: gremlin_open with the app's local URL (give the user the studioUrl to watch live), " +
        "gremlin_observe, gremlin_act on the screens you changed, gremlin_flag anything wrong with a check Gremlin can test, gremlin_design on screens you changed to catch visual drift (fonts, spacing, colours, alignment), gremlin_finish, gremlin_wait, " +
        "gremlin_findings with status=confirmed, gremlin_finding for steps and the repro script, fix the code, then gremlin_replay to confirm the fix. " +
        "gremlin_run instead lets Gremlin explore on its own with its model.",
    },
  );
  const read = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

  server.registerTool(
    "gremlin_run",
    {
      title: "Start a Gremlin run",
      description:
        "Release Gremlin on a web app you own. Returns a run ID at once; the run continues in the background. Next: gremlin_wait, then gremlin_findings with status=confirmed, fix, and gremlin_replay to confirm. One run at a time per project.",
      inputSchema: schemas.gremlin_run.input,
      outputSchema: schemas.gremlin_run.output,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ url, modes, minutes, steps, modelCalls }) => {
      try {
        const target = checkTargetUrl(url);
        const summary = await backend.call<RunSummary>("POST", "/api/runs", {
          url: target.href,
          modes,
          steps,
          time: minutes,
          modelCalls,
        });
        const data = {
          runId: summary.runId,
          state: stateOf(summary),
          url: summary.url,
          studioUrl: `${backend.studioUrl.replace(/\/$/, "")}/?run=${summary.runId}`,
        };
        return ok(`Run ${data.runId} started on ${data.url}. Watch it live: ${data.studioUrl}. Next: gremlin_wait.`, data);
      } catch (err) {
        return fail(err);
      }
    },
  );


  const openWorld = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
  const agentCall = <T>(runId: string, body: Record<string, unknown>) =>
    backend.call<T>("POST", `/api/runs/${encodeURIComponent(runId)}/agent`, body);
  type Observation = z.infer<z.ZodObject<typeof observationShape>>;
  /** Observation result: absolute screenshot path, and the screenshot attached as an image. */
  const observed = (runId: string, obs: Observation, extra: Record<string, unknown>, line: string) => {
    const abs = obs.screenshot ? path.join(backend.runsDir, runId, obs.screenshot) : null;
    const data = { ...extra, ...obs, screenshot: abs };
    const result = ok(line, data);
    if (abs && fs.existsSync(abs)) {
      (result.content as { type: string; text?: string; data?: string; mimeType?: string }[]).push({
        type: "image", data: fs.readFileSync(abs).toString("base64"), mimeType: "image/png",
      });
    }
    return result;
  };
  const signalLine = (signals: { detector: string; message: string }[]) =>
    signals.length ? ` ${signals.length} signal(s): ${signals.map((s) => s.detector).join(", ")}.` : "";

  server.registerTool(
    "gremlin_open",
    {
      title: "Open an agent session",
      description:
        "Open the app you are building in a browser Gremlin watches, and see the first screen (text, actions, screenshot). You choose every step with gremlin_act; " +
        "Gremlin records each one with evidence and checks it. Finish with gremlin_finish. One session or run at a time per project.",
      inputSchema: schemas.gremlin_open.input,
      outputSchema: schemas.gremlin_open.output,
      annotations: openWorld,
    },
    async ({ url, minutes, allowDestructive }) => {
      try {
        const target = checkTargetUrl(url);
        // Check that the app answers before starting: a session that cannot load would
        // otherwise fail inside the engine with a much less useful error.
        const reachable = await backend.call<{ ok: boolean; error?: string }>("GET", `/api/check?url=${encodeURIComponent(target.href)}`);
        if (!reachable.ok) throw new ToolError("invalid-url", reachable.error ?? "Nothing answered at this address. Check that the app is running.");
        const summary = await backend.call<RunSummary>("POST", "/api/runs", { url: target.href, modes: ["agent"], time: minutes, allowDestructive });
        openedSessions.add(summary.runId);
        const studioUrl = `${backend.studioUrl.replace(/\/$/, "")}/?run=${summary.runId}`;
        const obs = await agentCall<Observation>(summary.runId, { op: "observe" });
        return observed(summary.runId, obs, { runId: summary.runId, studioUrl },
          `Session ${summary.runId} open on ${obs.url}. Watch: ${studioUrl}. ${obs.actions.length} actions on this screen.${signalLine(obs.signals)}`);
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "gremlin_observe",
    {
      title: "Look at the screen",
      description: "The current screen of an agent session: its text, the actions you can take (ids for gremlin_act), new signals, and a screenshot.",
      inputSchema: schemas.gremlin_observe.input,
      outputSchema: schemas.gremlin_observe.output,
      // Not read-only: observe advances the signal cursor and writes a screenshot file.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ runId, screenshot }) => {
      try {
        const obs = await agentCall<Observation>(runId, { op: "observe", screenshot: screenshot ?? true });
        return observed(runId, obs, {}, `${obs.url}: ${obs.actions.length} actions.${signalLine(obs.signals)}`);
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "gremlin_act",
    {
      title: "Take one step",
      description:
        "Do one thing in an agent session: an action id from gremlin_observe (with value for a fill or option for a select), or goto, reload or press. " +
        "Returns what happened and any signals Gremlin raised. Destructive actions are refused unless the session allows them.",
      inputSchema: schemas.gremlin_act.input,
      outputSchema: schemas.gremlin_act.output,
      annotations: openWorld,
    },
    async ({ runId, ...step }) => {
      try {
        const r = await agentCall<{ stepId: string; actionLabel: string; changedScreen: boolean; url: string; durationMs: number; settleMs: number; actionError: string | null; signals: { detector: string; message: string; stepId: string }[] }>(
          runId, { op: "act", ...step },
        );
        return ok(`${r.actionLabel}: ${r.actionError ? `failed (${r.actionError.split("\n")[0]})` : r.changedScreen ? `now on ${r.url}` : "same screen"}.${signalLine(r.signals)}`, r);
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "gremlin_flag",
    {
      title: "Report a bug you saw",
      description:
        "Report something wrong on the current screen, after the step that showed it. Give a check that states what the screen should show if the app were right; " +
        "when the session finishes, Gremlin replays your steps in three fresh browsers and confirms the bug only if the check fails every time.",
      inputSchema: schemas.gremlin_flag.input,
      outputSchema: schemas.gremlin_flag.output,
      annotations: openWorld,
    },
    async ({ runId, ...flag }) => {
      try {
        const r = await agentCall<{ flagged: true; stepId: string; note: string }>(runId, { op: "flag", ...flag });
        return ok(`Flagged "${flag.title}" at ${r.stepId}. ${r.note}`, r);
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "gremlin_design",
    {
      title: "Review the design of this screen",
      description:
        "Measure the current screen of an agent session for design drift, then have Gremlin's model review it: fonts that fell back or do not belong, " +
        "sizes off the type scale, spacing off the grid, near-miss colours, mismatched radii and control heights, 1-3 px misalignment, clipped text, low contrast, " +
        "stretched images. Every issue cites what was measured; things seen with no measurement are listed apart as opinions. Compared with the project's design " +
        "reference when one is set (gremlin_design_reference), else with what the screen mostly uses. Returns the screenshot and outlined crops.",
      inputSchema: schemas.gremlin_design.input,
      outputSchema: schemas.gremlin_design.output,
      annotations: openWorld,
    },
    async ({ runId, phone }) => {
      try {
        type Fact = { kind: string; message: string; selector: string; value: string; expected: string; basis: string };
        type Issue = { id: string; title: string; severity: "high" | "medium" | "low"; why: string; fix: string; viewports: string[]; facts: Fact[]; crop: string | null; shot: string | null };
        const r = await agentCall<{ url: string; issues: Issue[]; opinions: Issue[]; intentional: { fact: { message: string }; reason: string }[]; factsMeasured: number; usedModel: boolean }>(
          runId,
          { op: "design", phone: phone === true },
        );
        const runDir = path.join(backend.runsDir, runId);
        const abs = (rel: string | null) => (rel ? path.join(runDir, rel) : null);
        const shot = abs(r.issues[0]?.shot ?? r.opinions[0]?.shot ?? null);
        const data = {
          url: r.url,
          factsMeasured: r.factsMeasured,
          basis: (r.issues.some((i) => i.facts.some((f) => f.basis === "tokens")) ? "tokens" : "page") as "tokens" | "page",
          modelReviewed: r.usedModel,
          screenshot: shot,
          issues: r.issues.map((i) => ({
            id: i.id, title: i.title, severity: i.severity, why: i.why, fix: i.fix, viewports: i.viewports,
            facts: i.facts.map((f) => ({ kind: f.kind, message: f.message, selector: f.selector, value: f.value, expected: f.expected })),
            crop: abs(i.crop),
          })),
          opinions: r.opinions.map((o) => ({ title: o.title, why: o.why })),
          intentional: r.intentional.map((i) => ({ fact: i.fact.message, reason: i.reason })),
        };
        const lines = data.issues.map((i) => `${i.id} [${i.severity}] ${i.title}${i.fix ? ` — fix: ${i.fix}` : ""}`);
        const text =
          `${data.factsMeasured} fact(s) measured on ${data.url}; ${data.issues.length} issue(s), ${data.opinions.length} opinion(s).` +
          (lines.length ? `\n${lines.join("\n")}` : "") +
          (data.modelReviewed ? "" : "\nThe model gave no usable answer, so each measured fact is listed as its own issue.");
        const images: { type: "image"; data: string; mimeType: string }[] = [];
        const MAX_IMAGE = 1_000_000; // per file: the full screenshot can be 1280x2400
        const MAX_TOTAL = 3_000_000; // across all attachments, so many issues cannot blow up the result
        let attached = 0;
        const omitted: string[] = [];
        const attach = (file: string | null) => {
          if (!file || !fs.existsSync(file)) return;
          const size = fs.statSync(file).size;
          if (size > MAX_IMAGE || attached + size > MAX_TOTAL) {
            omitted.push(file);
            return;
          }
          attached += size;
          images.push({ type: "image", data: fs.readFileSync(file).toString("base64"), mimeType: "image/png" });
        };
        for (const issue of data.issues) attach(issue.crop);
        attach(shot);
        const notes = omitted.length
          ? `\n${omitted.length} image(s) not attached (too large); their paths are in this result${shot && omitted.includes(shot) ? `, including the full screenshot ${shot}` : ""}.`
          : "";
        return { content: [{ type: "text" as const, text: text + notes }, ...images], structuredContent: data };
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "gremlin_design_reference",
    {
      title: "Get or set the project's design reference",
      description:
        "What design review compares screens with: token files (CSS variables, Tailwind config, JSON tokens, a taste canvas), pictures of how screens should look, " +
        "and notes. Call with no arguments to read it. If nothing is configured, ask the user which files hold their tokens (suggestions lists likely ones) and " +
        "whether they have reference pictures, then call again with them. Saved in gremlin.config.json.",
      inputSchema: schemas.gremlin_design_reference.input,
      outputSchema: schemas.gremlin_design_reference.output,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        type Ref = {
          config: { tokens?: string[]; references?: string[]; notes?: string };
          reference: { fonts: string[]; colors: string[]; spacing: number[]; radii: number[]; images: string[] } | null;
          suggestions: string[];
          missing: string[];
        };
        const change = args.tokens !== undefined || args.references !== undefined || args.notes !== undefined;
        const r = change ? await backend.call<Ref>("PUT", "/api/design-reference", args) : await backend.call<Ref>("GET", "/api/design-reference");
        const data = {
          configured: Boolean(r.reference),
          tokens: r.config.tokens ?? [],
          references: r.config.references ?? [],
          notes: r.config.notes ?? "",
          read: r.reference
            ? { fonts: r.reference.fonts, colors: r.reference.colors.length, spacing: r.reference.spacing, radii: r.reference.radii, images: r.reference.images.length }
            : null,
          suggestions: r.suggestions,
          missing: r.missing,
        };
        const text = data.read
          ? `Design reference: ${data.read.fonts.length} font(s), ${data.read.colors} colour(s), ${data.read.spacing.length} spacing and ${data.read.radii.length} radius value(s), ${data.read.images} picture(s).` +
            (data.missing.length ? ` Missing: ${data.missing.join(", ")}.` : "")
          : `No design reference set. Ask the user for their token files${data.suggestions.length ? ` (likely: ${data.suggestions.join(", ")})` : ""} and reference pictures, then call again with them.`;
        return ok(text, data);
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "gremlin_declare",
    {
      title: "Declare what the app must do",
      description:
        "Write down what you meant the UI to do, so Gremlin checks it on every run: claims only the builder knows (\"the theme choice survives a reload\", " +
        "\"Escape closes the search panel\", \"the badge equals the number of rows\"). Plain sentences; Gremlin's model turns each into a check on a screen of its page, " +
        "goes to that page on purpose, and reports a finding when the app disagrees. Call with no arguments to list the claims, with page and claim to add one, " +
        "with remove to delete one, or with runId to see what became of each claim in a run. Saved in gremlin.properties.json. Never declare claims for the planted bugs of an eval app.",
      inputSchema: schemas.gremlin_declare.input,
      outputSchema: schemas.gremlin_declare.output,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      try {
        type Claim = { id: string; page: string; claim: string; when?: string; kind?: string; status?: "held" | "violated" | "unchecked" | "not-placed"; note?: string };
        if (args.runId) {
          const r = await backend.call<{ claims: Claim[]; errors: string[] }>("GET", `/api/runs/${encodeURIComponent(args.runId)}/declared`);
          const claims = r.claims.map(({ id, page, claim, when, kind, status, note }) => ({ id, page, claim, when, kind, status, note }));
          const count = (s: string) => claims.filter((c) => c.status === s).length;
          const text = claims.length
            ? `Run ${args.runId}: ${count("held")} held, ${count("violated")} violated (see gremlin_findings), ${count("unchecked")} never exercised, ${count("not-placed")} could not be checked.` +
              claims.filter((c) => c.status !== "held").map((c) => `\n- ${c.id} ${c.status}: ${c.claim}${c.note ? ` (${c.note})` : ""}`).join("")
            : `Run ${args.runId} checked no declared claims.`;
          return ok(text, { claims, errors: r.errors, file: "gremlin.properties.json" });
        }
        let r: { claims: Claim[]; errors: string[]; file: string };
        if (args.remove) r = await backend.call("DELETE", `/api/properties/${encodeURIComponent(args.remove)}`);
        else if (args.claim !== undefined || args.page !== undefined) {
          if (!args.claim || !args.page) throw new ToolError("invalid-input", "Give both page and claim.");
          r = await backend.call("POST", "/api/properties", { page: args.page, claim: args.claim, when: args.when, kind: args.kind, id: args.id });
        } else r = await backend.call("GET", "/api/properties");
        const claims = r.claims.map(({ id, page, claim, when, kind }) => ({ id, page, claim, when, kind }));
        const text = (claims.length
          ? `${claims.length} declared claim(s) in ${r.file}:` + claims.map((c) => `\n- ${c.id} ${c.page}: ${c.claim}${c.when ? ` (when ${c.when})` : ""}`).join("")
          : `No declared claims yet. Add one with page and claim.`) + (r.errors.length ? `\nProblems: ${r.errors.join("; ")}` : "");
        return ok(text, { claims, errors: r.errors, file: r.file });
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "gremlin_finish",
    {
      title: "Finish an agent session",
      description: "End an agent session. Gremlin then triages the signals, reproduces each bug three times and writes the findings. Call gremlin_wait next.",
      inputSchema: schemas.gremlin_finish.input,
      outputSchema: schemas.gremlin_finish.output,
      annotations: openWorld,
    },
    async ({ runId }) => {
      try {
        await agentCall(runId, { op: "finish" });
        openedSessions.delete(runId);
        const summary = await backend.summary(runId);
        const data = { runId, state: stateOf(summary), studioUrl: `${backend.studioUrl.replace(/\/$/, "")}/?run=${runId}` };
        return ok(`Session ${runId} is finishing: Gremlin is verifying what it found. Next: gremlin_wait.`, data);
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "gremlin_status",
    {
      title: "Run status",
      description: "A run's state, phase, progress against its budgets, and finding counts by status. Does not wait.",
      inputSchema: schemas.gremlin_status.input,
      outputSchema: schemas.gremlin_status.output,
      annotations: read,
    },
    async ({ runId }) => {
      try {
        const data = statusFrom(await backend.summary(runId), await backend.findings(runId), backend.studioUrl);
        return ok(`Run ${runId} is ${data.state}; ${data.findings.confirmed} confirmed findings so far.`, data);
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "gremlin_wait",
    {
      title: "Wait for a run",
      description: "Wait until a run reaches a final state (completed, stopped, failed) or the timeout passes, then return its status. Call again if timedOut is true.",
      inputSchema: schemas.gremlin_wait.input,
      outputSchema: schemas.gremlin_wait.output,
      annotations: read,
    },
    async ({ runId, timeoutSeconds }) => {
      try {
        const until = Date.now() + (timeoutSeconds ?? 45) * 1000;
        let summary = await backend.summary(runId);
        while (!isFinal(stateOf(summary)) && Date.now() < until) {
          await new Promise((r) => setTimeout(r, Math.min(1000, Math.max(0, until - Date.now()))));
          summary = await backend.summary(runId);
        }
        const data = { ...statusFrom(summary, await backend.findings(runId), backend.studioUrl), timedOut: !isFinal(stateOf(summary)) };
        return ok(
          data.timedOut
            ? `Run ${runId} is still ${data.state}. Call gremlin_wait again.`
            : `Run ${runId} ${data.state}: ${data.findings.confirmed} confirmed findings. Next: gremlin_findings with status=confirmed.`,
          data,
        );
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "gremlin_findings",
    {
      title: "List findings",
      description:
        "A run's findings, most severe first: ID, title, severity, status and what happened. Use status=confirmed for bugs that reproduced in fresh browsers. Before the run is final the list can still change.",
      inputSchema: schemas.gremlin_findings.input,
      outputSchema: schemas.gremlin_findings.output,
      annotations: read,
    },
    async ({ runId, status, minSeverity, limit }) => {
      try {
        const summary = await backend.summary(runId);
        const matching = (await backend.findings(runId))
          .filter((f) => (status ? f.status === status : true))
          .filter((f) => (minSeverity ? (SEVERITY_RANK[f.severity] ?? 9) <= SEVERITY_RANK[minSeverity]! : true))
          .sort((a, b) => (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9) || a.id.localeCompare(b.id));
        const data = {
          runId,
          state: stateOf(summary),
          final: isFinal(stateOf(summary)),
          total: matching.length,
          findings: matching.slice(0, limit ?? 50).map((f) => ({
            id: f.id,
            title: f.title,
            severity: f.severity,
            status: f.status,
            category: f.category,
            actual: f.actual.slice(0, 240),
            verdict: f.verdict?.decision ?? null,
          })),
        };
        return ok(`${data.total} matching findings in run ${runId}.`, data);
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "gremlin_finding",
    {
      title: "One finding in full",
      description: "Everything about one finding: expected, what happened, numbered steps, the reproduction script's path and the evidence files. IDs like GR-003 repeat across runs, so runId is required.",
      inputSchema: schemas.gremlin_finding.input,
      outputSchema: schemas.gremlin_finding.output,
      annotations: read,
    },
    async ({ runId, findingId }) => {
      try {
        const f = (await backend.findings(runId)).find((x) => x.id === findingId);
        if (!f) throw new ToolError("not-found", `No finding called ${findingId} in run ${runId}.`);
        const folder = path.join(backend.runsDir, runId);
        const data = {
          runId,
          id: f.id,
          title: f.title,
          severity: f.severity,
          status: f.status,
          category: f.category,
          confidence: f.confidence,
          expected: f.expected,
          actual: f.actual,
          steps: f.steps ?? [],
          reproScript: f.repro ? path.join(folder, f.repro.scriptPath) : null,
          reproduced: f.repro ? { reproduced: f.repro.reproduced, attempts: f.repro.attempts } : null,
          evidence: (f.evidence ?? []).map((e) => ({ kind: e.kind, path: path.join(folder, e.path) })),
          verdict: f.verdict?.decision ?? null,
        };
        return ok(`${f.id}: ${f.title} (${f.severity}, ${f.status}).`, data);
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "gremlin_replay",
    {
      title: "Replay a finding",
      description:
        "Run a finding's reproduction script three times in fresh browsers. Use after a fix: result fixed means it no longer reproduces. The run must be final.",
      inputSchema: schemas.gremlin_replay.input,
      outputSchema: schemas.gremlin_replay.output,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ runId, findingId }) => {
      try {
        await requireFinal(backend, runId, "Replay");
        const r = await backend.call<{ attempts: number; reproduced: number }>(
          "POST",
          `/api/findings/${encodeURIComponent(findingId)}/replay?runId=${encodeURIComponent(runId)}`,
        );
        const result = r.attempts === 0 ? "inconclusive" : r.reproduced === 0 ? "fixed" : r.reproduced === r.attempts ? "still-broken" : "flaky";
        const data = { runId, findingId, attempts: r.attempts, reproduced: r.reproduced, result: result as "fixed" | "still-broken" | "flaky" | "inconclusive" };
        const say = {
          fixed: `${findingId} no longer reproduces (0 of ${r.attempts}). The fix holds.`,
          "still-broken": `${findingId} still reproduces (${r.reproduced} of ${r.attempts}).`,
          flaky: `${findingId} reproduced ${r.reproduced} of ${r.attempts}: intermittent.`,
          inconclusive: `${findingId} could not be replayed; the script did not finish.`,
        }[result];
        return ok(say, data);
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "gremlin_verdict",
    {
      title: "Record a verdict",
      description: "Record a decision on a finding: bug, not-a-bug, duplicate or needs-info. Saved to the eval set so Gremlin learns the project's bar. The run must be final.",
      inputSchema: schemas.gremlin_verdict.input,
      outputSchema: schemas.gremlin_verdict.output,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ runId, findingId, decision, note, severityOverride, ignoreSimilar }) => {
      try {
        await requireFinal(backend, runId, "Record verdicts");
        await backend.call("POST", `/api/findings/${encodeURIComponent(findingId)}/verdict?runId=${encodeURIComponent(runId)}`, {
          decision,
          note,
          severityOverride,
          ignoreSimilar,
        });
        return ok(`Recorded: ${findingId} is ${decision}.`, { runId, findingId, decision, recorded: true as const });
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "gremlin_stop",
    {
      title: "Stop a run",
      description: "Ask a run to stop. It moves to stopping, finishes its current step and triage, then to stopped. Use gremlin_wait to see it end.",
      inputSchema: schemas.gremlin_stop.input,
      outputSchema: schemas.gremlin_stop.output,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ runId }) => {
      try {
        const r = await backend.call<{ ok: boolean; summary: RunSummary }>("POST", `/api/runs/${encodeURIComponent(runId)}/stop`);
        const data = { runId, state: stateOf(r.summary), stopped: r.ok };
        return ok(r.ok ? `Run ${runId} is stopping.` : `Run ${runId} had already ended (${data.state}).`, data);
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "gremlin_runs",
    {
      title: "Recent runs",
      description: "This project's runs, newest first.",
      inputSchema: schemas.gremlin_runs.input,
      outputSchema: schemas.gremlin_runs.output,
      annotations: read,
    },
    async ({ limit }) => {
      try {
        const { runs } = await backend.call<{ runs: RunSummary[] }>("GET", "/api/runs");
        const data = {
          runs: runs.slice(0, limit ?? 10).map((r) => ({
            runId: r.runId,
            url: r.url,
            state: stateOf(r),
            startedAt: new Date(r.startedAt).toISOString(),
            findings: r.findings,
          })),
        };
        return ok(`${data.runs.length} runs.`, data);
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "gremlin_report",
    {
      title: "Write the report",
      description: "Write the run's standalone HTML report and return its path. The run must be final.",
      inputSchema: schemas.gremlin_report.input,
      outputSchema: schemas.gremlin_report.output,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ runId }) => {
      try {
        await requireFinal(backend, runId, "Write the report");
        const r = await backend.call<{ htmlPath: string; url: string }>("POST", `/api/runs/${encodeURIComponent(runId)}/report`);
        const data = { runId, htmlPath: r.htmlPath, url: `${backend.studioUrl.replace(/\/$/, "")}${r.url}` };
        return ok(`Report written: ${data.htmlPath}`, data);
      } catch (err) {
        return fail(err);
      }
    },
  );

  // The agent client went away: finish the sessions this process opened so the project is
  // not left busy (and a browser running) until the idle timeout. (McpServer wraps Server;
  // the close callback lives on the inner one.)
  server.server.onclose = () => {
    for (const runId of openedSessions) {
      void backend.call("POST", `/api/runs/${encodeURIComponent(runId)}/agent`, { op: "finish" }).catch(() => {});
    }
    openedSessions.clear();
  };

  return server;
}

export async function startMcpServer(opts: McpOptions): Promise<void> {
  const server = createMcpServer(opts);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // The SDK's stdio transport does not notice the client closing stdin, so server.onclose
  // would never fire on its own. Watch stdin ourselves and close the server.
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    void server.close().catch(() => {});
  };
  process.stdin.once("end", end);
  process.stdin.once("close", end);
}
