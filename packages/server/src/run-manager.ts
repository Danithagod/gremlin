/**
 * Local run manager: starts engine runs in-process, keeps a live event buffer for SSE,
 * and handles verdicts and replays. Localhost only, no auth (PRD 7.4).
 */

import fs from "node:fs";
import path from "node:path";
import type { DesignIssue, DesignReference, Finding, FixRecord, RunConfig, RunState, Verdict } from "@gremlin/core";
import { RunStore, appendRunEvent, defaultBaseDir, isFinalRunState, isRunId, privateValues, readRunEventsFrom, redactDeep, startedAtOfRunId } from "@gremlin/core";
import { createBrain, modelConfigured, NO_MODEL_HELP, type ModelAdapter } from "@gremlin/brain";
import {
  Engine, checkReadiness, defaultBudgets, addIgnoreRules, writeReport, AgentCommandError, type AgentCommand,
  readProjectConfig, writeDesignConfig, loadDesignReference, suggestTokenFiles, type DesignConfig,
  loadDeclared, declareClaim, removeClaim, PROPERTIES_FILE, type DeclaredClaim, type DeclaredFile, type DeclaredOutcome,
  loadPlan, answerQuestions, replan, reviewPlan, PLAN_FILE, type Plan, type PlanResult, type PlanReview,
  acceptSystem, acceptVariant, loadAccepted, DESIGN_SYSTEM_FILE, DESIGN_MD, type LearnedSystem,
} from "@gremlin/engine";
import { browserInstalled, createWebTarget, ensureBrowser, lookAgain, regionOf, verifyRepro } from "@gremlin/target-web";

export interface RunSummary {
  runId: string;
  status: "running" | "completed" | "stopped" | "failed";
  /** The finer state (PRD §15.4); status stays for older readers */
  state: RunState;
  /** The engine phase: explore, mission, exercise, chaos, soak, triage */
  phase?: string;
  /** Budget limits, so progress can be read against them */
  limits?: { steps: number; timeMs: number; modelCalls: number };
  url: string;
  startedAt: number;
  endedAt?: number;
  steps: number;
  surfaces: number;
  signals: number;
  findings: number;
  modelCalls: number;
  stopReason?: string;
  error?: string;
}

interface LiveRun {
  summary: RunSummary;
  /** The streamed event buffer; null once a finished run's buffer was freed (disk has it). */
  events: Record<string, unknown>[] | null;
  subscribers: Set<(event: Record<string, unknown>) => void>;
  engine: Engine;
  store: RunStore;
  /** Findings as streamed, so verdicts work before finalize writes findings.json */
  findingsById: Map<string, Finding>;
  /** Live view: the newest screencast frame (JPEG, base64) and who is watching */
  frame: string | null;
  frameWatchers: Set<(frame: string) => void>;
}

/** Is the process that was working on a run still alive? (EPERM counts: it exists.) */
function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

interface RunTotals {
  steps: number;
  surfaces: number;
  signals: number;
  findings: number;
  modelCalls: number;
  durationMs: number;
}

/** Read a JSON file, or null when it is missing or unreadable: a crash mid-write can leave a partial file. */
function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

/** Thrown by startRun when a run is already going; the HTTP layer maps it to code "busy". */
export class BusyError extends Error {
  constructor(readonly runId: string) {
    super(`Run ${runId} is still going. Wait for it or stop it first.`);
  }
}

/**
 * Thrown by startRun when the app is not ready to test (PRD §15.4): nothing answers at its URL,
 * a backend its dev server proxies to is down, or the browser is still being installed. The
 * message names what to start. The HTTP layer maps it to code "app-not-ready".
 */
export class AppNotReadyError extends Error {}

/** Thrown by startRun when no model is configured: Gremlin never runs without one. */
export class NoModelError extends Error {
  constructor() {
    super(`${NO_MODEL_HELP} Then restart the Gremlin server.`);
  }
}

/**
 * The address Gremlin is pointed at for this project (PRD §15.4): chosen when the Studio
 * starts, then wherever the last run or session went (the agent points it with gremlin_open).
 */
export interface AppTarget {
  url: string;
  /** Who pointed it there */
  from: "studio-start" | "agent" | "studio" | "cli";
  at: string;
}

export interface RunManagerOptions {
  /** Tests only: a model adapter to use instead of one built from the environment. */
  adapter?: ModelAdapter;
  /** Tests only: skip the app readiness check before a run. */
  checkApp?: boolean;
}

export class RunManager {
  private baseDir: string;
  private live = new Map<string, LiveRun>();
  private adapter?: ModelAdapter;
  private checkApp: boolean;

  constructor(baseDir = defaultBaseDir(process.cwd()), opts: RunManagerOptions = {}) {
    this.baseDir = baseDir;
    this.adapter = opts.adapter;
    this.checkApp = opts.checkApp !== false;
    fs.mkdirSync(path.join(baseDir, "cache"), { recursive: true });
    fs.mkdirSync(path.join(baseDir, "evals"), { recursive: true });
  }

  runsDir(): string {
    return path.join(this.baseDir, "runs");
  }

  /** Where Gremlin is pointed for this project, or null before anything chose an address. */
  target(): AppTarget | null {
    const t = readJson<AppTarget>(path.join(this.baseDir, "target.json"));
    return t && typeof t.url === "string" ? t : null;
  }

  setTarget(url: string, from: AppTarget["from"]): AppTarget {
    const target: AppTarget = { url: new URL(url).href, from, at: new Date().toISOString() };
    fs.mkdirSync(this.baseDir, { recursive: true });
    fs.writeFileSync(path.join(this.baseDir, "target.json"), JSON.stringify(target, null, 2));
    return target;
  }

  listRuns(): RunSummary[] {
    const out: RunSummary[] = [];
    const dir = this.runsDir();
    if (!fs.existsSync(dir)) return out;
    for (const runId of fs.readdirSync(dir).sort().reverse()) {
      const live = this.live.get(runId);
      if (live) {
        out.push(live.summary);
        continue;
      }
      const summary = this.readSummary(runId);
      if (summary) out.push(summary);
    }
    return out;
  }

  readSummary(runId: string): RunSummary | null {
    if (!isRunId(runId)) return null;
    const live = this.live.get(runId);
    if (live) return live.summary;
    const folder = path.join(this.runsDir(), runId);
    if (!fs.existsSync(folder)) return null;
    const runJsonPath = path.join(folder, "run.json");
    const findingsPath = path.join(folder, "findings.json");
    let config: RunConfig | null = null;
    let limits: RunSummary["limits"];
    let totals: RunTotals | null = null;
    let stopReason: string | undefined;
    const parsedRun = readJson<{ config?: RunConfig; totals?: RunTotals; stopReason?: string }>(runJsonPath);
    if (parsedRun) {
      config = parsedRun.config ?? null;
      totals = parsedRun.totals ?? null;
      stopReason = parsedRun.stopReason;
      const b = parsedRun.config?.budgets;
      if (b) limits = { steps: b.steps, timeMs: b.timeMs, modelCalls: b.modelCalls };
    }
    const parsedFindings = readJson<{ findings: Finding[] }>(findingsPath);
    const findings: Finding[] = parsedFindings?.findings ?? [];
    let status: RunSummary["status"];
    let error: string | undefined;
    let url = config?.url ?? "";
    let signals = totals?.signals ?? 0;
    let steps = totals?.steps ?? 0;
    let surfaces = totals?.surfaces ?? 0;
    if (parsedRun) {
      // Finalized on disk. Mirror the rule the live summary uses.
      status = stopReason === "stop-requested" ? "stopped" : "completed";
    } else {
      // A run folder without a readable run.json either failed before finalising or was
      // interrupted. Recover the target URL, the failure message and the counts from the log.
      status = "failed";
      const evFile = path.join(folder, "events.jsonl");
      const running = readJson<{ pid?: number }>(path.join(folder, "running.json"));
      if (fs.existsSync(evFile)) {
        let signalCount = 0;
        let stepCount = 0;
        let surfaceCount = 0;
        for (const line of fs.readFileSync(evFile, "utf8").split("\n")) {
          if (!line.trim()) continue;
          try {
            const evt = JSON.parse(line) as Record<string, unknown>;
            const evtConfig = evt.config as { url?: string } | undefined;
            if (evt.type === "run.started" && evtConfig?.url) url = evtConfig.url;
            if (evt.type === "signal.raised") signalCount += 1;
            if (evt.type === "surface.discovered") surfaceCount += 1;
            if (evt.type === "step.completed" && !String(evt.stepId ?? "").startsWith("rp_")) stepCount += 1;
            if (evt.type === "log" && typeof evt.message === "string" && evt.message.startsWith("Run failed:")) {
              status = "failed";
              error = evt.message.replace(/^Run failed:\s*/, "");
            }
          } catch {
            // skip malformed line
          }
        }
        signals = signalCount;
        steps = stepCount;
        surfaces = surfaceCount;
      }
      if (!error) {
        if (running && typeof running.pid === "number" && pidAlive(running.pid)) {
          // Another process (the CLI, say) is working on this run right now.
          status = "running";
        } else {
          status = "failed";
          error =
            `interrupted: Gremlin stopped mid-run` +
            (signals ? `; ${signals} signal(s) were raised but never triaged` : "");
        }
      }
    }
    // The id encodes the start time; folder mtime is the *end* of the run.
    const startedAt = startedAtOfRunId(runId) ?? fs.statSync(folder).mtimeMs;
    return {
      runId,
      status,
      state: status as RunState,
      ...(limits ? { limits } : {}),
      url,
      startedAt,
      ...(totals ? { endedAt: startedAt + (totals.durationMs ?? 0) } : {}),
      steps,
      surfaces,
      signals,
      findings: findings.length,
      modelCalls: totals?.modelCalls ?? 0,
      ...(stopReason ? { stopReason } : {}),
      ...(error ? { error } : {}),
    };
  }

  async startRun(input: {
    url: string;
    modes?: RunConfig["modes"];
    steps?: number;
    timeMs?: number;
    modelCalls?: number;
    allowDestructive?: boolean;
    headed?: boolean;
    authFile?: string;
    /** Explore and plan only (gremlin_plan with a URL) */
    planOnly?: boolean;
    /** Who started it; the project's target follows the run's address */
    from?: AppTarget["from"];
  }): Promise<RunSummary> {
    if (!this.modelAvailable()) throw new NoModelError();
    // Health checks before every run and session (PRD §15.4), so nobody has to: the app and
    // the backends its dev server proxies to must answer, and the browser must be installed.
    if (this.checkApp) {
      const problems = (await checkReadiness(input.url, path.dirname(this.baseDir))).map((p) => p.message);
      if (!browserInstalled()) {
        void ensureBrowser();
        problems.push("Gremlin is installing the Chromium it drives (first time only, about a minute). Try again shortly.");
      }
      if (problems.length) throw new AppNotReadyError(problems.join(" "));
    }
    // The run's address becomes the project's target: the Studio shows where Gremlin points.
    this.setTarget(input.url, input.from ?? "studio");
    const busy = [...this.live.values()].find((r) => !isFinalRunState(r.summary.state));
    if (busy) throw new BusyError(busy.summary.runId);
    const startUrl = new URL(input.url);
    // An agent session is exclusive: the agent chooses every step.
    const agent = input.modes?.includes("agent") ?? false;
    const config: RunConfig = {
      url: input.url,
      // Same default as the CLI (PRD 15.1): explore, plan, chaos and soak; mission is opt-in.
      // Understand only (gremlin_plan with a URL): explore and plan, nothing else.
      modes: agent ? ["agent"] : input.planOnly ? ["explore", "plan"] : input.modes?.length ? input.modes : ["explore", "plan", "chaos", "soak"],
      budgets: defaultBudgets({
        steps: input.steps ?? (agent ? 1000 : 250),
        timeMs: input.timeMs ?? (agent ? 30 * 60_000 : 5 * 60_000),
        modelCalls: Math.max(1, input.modelCalls ?? 1000),
      }),
      allowDestructive: input.allowDestructive ?? false,
      allowedOrigins: [startUrl.origin],
      headed: input.headed ?? false,
      authFile: input.authFile,
      vision: process.env.GREMLIN_VISION !== "off",
      ...(input.planOnly ? { planOnly: true } : {}),
    };

    const store = RunStore.newRun(this.baseDir);
    const summary: RunSummary = {
      runId: store.runId,
      status: "running",
      state: "starting",
      limits: { steps: config.budgets.steps, timeMs: config.budgets.timeMs, modelCalls: config.budgets.modelCalls },
      url: config.url,
      startedAt: Date.now(),
      steps: 0,
      surfaces: 0,
      signals: 0,
      findings: 0,
      modelCalls: 0,
    };
    const live: LiveRun = { summary, events: [], subscribers: new Set(), engine: null as unknown as Engine, store, findingsById: new Map(), frame: null, frameWatchers: new Set() };
    this.live.set(store.runId, live);

    let engine: Engine;
    try {
      const brain = createBrain({
        adapter: this.adapter,
        totalCalls: config.budgets.modelCalls,
        cacheDir: path.join(this.baseDir, "cache"),
        onCallStart: (start) => this.broadcast(live, { type: "model.started", ...start }),
        onCall: (call) => {
          summary.modelCalls += 1;
          this.broadcast(live, { type: "model.call", call });
        },
        log: (level, message) => this.broadcast(live, { type: "log", level, message }),
      });

      engine = new Engine({
        config,
        store,
        brain,
        verify: (spec, end) => verifyRepro(spec, 3, end, privateValues(store.runId)),
        target: (emit) =>
          createWebTarget({
            storeDir: store.root,
            writeSurface: (id, text) => store.writeText(path.join("surfaces", `${id}.txt`), text),
            emit,
            onFrame: (frame) => {
              live.frame = frame;
              for (const watch of live.frameWatchers) watch(frame);
            },
          }),
        onEvent: (event) => {
          // Same rule as the engine's budget: replay steps (rp_) do not count.
          if (event.type === "step.completed" && !String(event.stepId ?? "").startsWith("rp_")) summary.steps += 1;
          if (summary.state === "starting" && (event.type === "step.completed" || event.type === "surface.discovered")) summary.state = "running";
          if (event.type === "phase.changed") {
            summary.phase = String(event.phase);
            if (event.phase === "triage" && summary.state !== "stopping") summary.state = "finishing";
          }
          if (event.type === "surface.discovered") summary.surfaces += 1;
          if (event.type === "signal.raised") summary.signals += 1;
          if (event.type === "finding.created") summary.findings += 1;
          if (event.type === "finding.created" || event.type === "finding.updated") {
            const f = event.finding as Finding;
            live.findingsById.set(f.id, f);
          }
          this.broadcast(live, event);
        },
      });
    } catch (err) {
      // Nothing will ever run this one: do not leave a busy live entry or a running marker,
      // and record why so the folder reads as failed with the real reason, not "interrupted".
      try {
        store.append({ type: "log", level: "error", message: `Run failed: ${err instanceof Error ? err.message : String(err)}` } as never);
      } catch {
        // the log is best effort here
      }
      this.live.delete(store.runId);
      try {
        store.close();
      } catch {
        // already closed
      }
      throw err;
    }
    live.engine = engine;

    // Disk already has everything a finished run needs; free the in-memory event buffer.
    const releaseEvents = () => {
      const timer = setTimeout(() => {
        live.events = null;
      }, 60_000);
      timer.unref();
    };

    void engine
      .run()
      .then((result) => {
        summary.status = result.stopReason === "stop-requested" ? "stopped" : "completed";
        summary.state = summary.status;
        summary.stopReason = result.stopReason;
        summary.endedAt = Date.now();
        summary.findings = result.findings.length;
        this.broadcast(live, { type: "run.finished", summary });
        releaseEvents();
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        summary.status = "failed";
        summary.state = "failed";
        summary.error = message;
        summary.endedAt = Date.now();
        // A session that never started must not leave the agent's first call hanging.
        engine.agent?.abort(
          `The app did not load at ${config.url} (${message.split("\n")[0]}). Is the dev server running?`,
        );
        this.broadcast(live, { type: "run.finished", summary });
        releaseEvents();
      });

    return summary;
  }

  private broadcast(live: LiveRun, event: Record<string, unknown>): void {
    live.events?.push(event);
    for (const send of live.subscribers) send(event);
  }

  events(runId: string, since = 0): Record<string, unknown>[] {
    if (!isRunId(runId)) return [];
    const live = this.live.get(runId);
    if (live?.events) return live.events.slice(since);
    const file = path.join(this.runsDir(), runId, "events.jsonl");
    if (!fs.existsSync(file)) return [];
    return fs
      .readFileSync(file, "utf8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .slice(since);
  }

  /** True for a run this server started (going, or finished since the server started). */
  isLive(runId: string): boolean {
    return this.live.has(runId);
  }

  /**
   * A run's event log from a byte offset, for following a run this server is not running (a
   * CLI run, or activity appended after the run finished) as its log grows.
   */
  tailEvents(runId: string, offset: number): { events: Record<string, unknown>[]; offset: number } {
    if (!isRunId(runId)) return { events: [], offset };
    return readRunEventsFrom(path.join(this.runsDir(), runId, "events.jsonl"), offset);
  }

  /**
   * Record what the coding agent (or a person at the CLI) did with a run, so the Studio shows
   * it: through the engine while the run is going, appended to its event log once it ended.
   */
  recordActivity(runId: string, activity: { tool: string; text: string; ok?: boolean }): boolean {
    if (!isRunId(runId) || !this.readSummary(runId)) return false;
    const event = { type: "agent.activity", tool: activity.tool, text: activity.text, ok: activity.ok !== false };
    const live = this.live.get(runId);
    if (live?.engine?.record(event)) return true;
    const written = appendRunEvent(path.join(this.runsDir(), runId), event as never);
    if (written && live) this.broadcast(live, written as unknown as Record<string, unknown>);
    return written !== null;
  }

  subscribe(runId: string, send: (event: Record<string, unknown>) => void): () => void {
    const live = this.live.get(runId);
    if (!live) return () => {};
    live.subscribers.add(send);
    return () => live.subscribers.delete(send);
  }

  /** Live view frames for a running run; the newest frame is sent first. */
  watchFrames(runId: string, send: (frame: string) => void): (() => void) | null {
    const live = this.live.get(runId);
    if (!live || live.summary.status !== "running") return null;
    if (live.frame) send(live.frame);
    live.frameWatchers.add(send);
    return () => live.frameWatchers.delete(send);
  }

  /** True when a model is configured. Gremlin does not run without one. */
  modelAvailable(): boolean {
    if (this.adapter) return true;
    return modelConfigured();
  }

  /** Send a command to a running agent session; resolves with its result. */
  async agentCommand(runId: string, cmd: AgentCommand): Promise<unknown> {
    if (!isRunId(runId)) throw new AgentCommandError("not-found", `No run ${runId}.`);
    const live = this.live.get(runId);
    if (!live) {
      if (this.readSummary(runId)) throw new AgentCommandError("closed", "This session has finished. Start a new one with gremlin_open.");
      throw new AgentCommandError("not-found", `No run ${runId}.`);
    }
    if (!live.engine.agent) throw new AgentCommandError("invalid-input", "That run is not an agent session. Start one with gremlin_open.");
    if (isFinalRunState(live.summary.state) || live.engine.agent.isClosed()) {
      throw new AgentCommandError("closed", "This session has finished. Start a new one with gremlin_open.");
    }
    if (cmd.op === "finish" && live.summary.state !== "stopping") live.summary.state = "finishing";
    return live.engine.agent.send(cmd);
  }

  stopRun(runId: string): boolean {
    const live = this.live.get(runId);
    if (!live || isFinalRunState(live.summary.state)) return false;
    live.engine.requestStop();
    live.summary.state = "stopping";
    return true;
  }

  graph(runId: string): unknown {
    if (!isRunId(runId)) return { nodes: [], edges: [] };
    return readJson<unknown>(path.join(this.runsDir(), runId, "graph.json")) ?? { nodes: [], edges: [] };
  }

  findings(runId: string): Finding[] {
    if (!isRunId(runId)) return [];
    const live = this.live.get(runId);
    if (live && live.findingsById.size) return [...live.findingsById.values()];
    return readJson<{ findings: Finding[] }>(path.join(this.runsDir(), runId, "findings.json"))?.findings ?? [];
  }

  designIssues(runId: string): DesignIssue[] {
    if (!isRunId(runId)) return [];
    const live = this.live.get(runId);
    if (live) return live.engine.design.issues;
    return readJson<{ issues: DesignIssue[] }>(path.join(this.runsDir(), runId, "design.json"))?.issues ?? [];
  }

  /**
   * A run's learned design system (PRD §15.6), with its DESIGN.md text; without a run, the
   * latest one learned. Also whether the project has accepted a system.
   */
  designSystem(runId?: string): { runId: string | null; system: LearnedSystem | null; markdown: string; runDir: string | null; accepted: boolean } {
    const id = runId ?? this.listRuns().find((r) => fs.existsSync(path.join(this.runsDir(), r.runId, "design-system.json")))?.runId ?? null;
    const accepted = Boolean(loadAccepted(this.projectRoot()));
    if (!id || !isRunId(id)) return { runId: null, system: null, markdown: "", runDir: null, accepted };
    const runDir = path.join(this.runsDir(), id);
    const system = readJson<LearnedSystem>(path.join(runDir, "design-system.json"));
    let markdown = "";
    try {
      markdown = fs.readFileSync(path.join(runDir, DESIGN_MD), "utf8");
    } catch { /* none */ }
    return { runId: id, system, markdown, runDir, accepted };
  }

  /** Accept a run's learned system into the project (gremlin.design.json and DESIGN.md). */
  acceptDesignSystem(runId?: string): { files: string[]; runId: string } | null {
    const got = this.designSystem(runId);
    if (!got.system || !got.runId || !got.runDir) return null;
    const cropBase = path.relative(this.projectRoot(), got.runDir).replace(/\\/g, "/") + "/";
    return { ...acceptSystem(this.projectRoot(), got.system, cropBase), runId: got.runId };
  }

  /** Accept one drift issue of a run as an intended variant. */
  acceptDesignVariant(runId: string, issueId: string): boolean {
    const got = this.designSystem(runId);
    return got.system ? acceptVariant(this.projectRoot(), got.system, issueId) : false;
  }

  /** The project folder: the one that holds .gremlin */
  projectRoot(): string {
    return path.dirname(this.baseDir);
  }

  designReference(): { config: DesignConfig; reference: DesignReference | null; suggestions: string[]; missing: string[] } {
    const root = this.projectRoot();
    const config = readProjectConfig(root).design ?? {};
    const missing = [...(config.tokens ?? []), ...(config.references ?? [])].filter((rel) => !fs.existsSync(path.resolve(root, rel)));
    return { config, reference: loadDesignReference(root), suggestions: suggestTokenFiles(root), missing };
  }

  /** Replace the parts given; paths must stay inside the project. */
  setDesignReference(next: DesignConfig): ReturnType<RunManager["designReference"]> {
    const root = this.projectRoot();
    const current = readProjectConfig(root).design ?? {};
    for (const rel of [...(next.tokens ?? []), ...(next.references ?? [])]) {
      const abs = path.resolve(root, rel);
      if (path.relative(root, abs).startsWith("..") || path.isAbsolute(path.relative(root, abs))) throw new Error(`${rel} is outside the project folder.`);
    }
    writeDesignConfig(root, { tokens: next.tokens ?? current.tokens, references: next.references ?? current.references, notes: next.notes ?? current.notes });
    return this.designReference();
  }

  /** The project's declared claims (gremlin.properties.json). */
  declared(): DeclaredFile & { file: string } {
    return { ...loadDeclared(this.projectRoot()), file: PROPERTIES_FILE };
  }

  /** Add a claim, or replace the one with the same id. */
  declare(input: Omit<DeclaredClaim, "id"> & { id?: string }): DeclaredFile & { file: string; claim: DeclaredClaim } {
    const { claim, file } = declareClaim(this.projectRoot(), input);
    return { ...file, file: PROPERTIES_FILE, claim };
  }

  removeDeclared(id: string): boolean {
    return removeClaim(this.projectRoot(), id);
  }

  /** The project's plan (gremlin.plan.json), or null before the first plan. */
  plan(): { plan: Plan | null; errors: string[]; file: string } {
    return { ...loadPlan(this.projectRoot()), file: PLAN_FILE };
  }

  /** Record answers to the plan's questions; a yes to a question with a claim declares it. */
  answerPlan(answers: { id: string; answer: string }[]): { plan: Plan; declared: string[]; unknown: string[]; file: string } {
    return { ...answerQuestions(this.projectRoot(), answers), file: PLAN_FILE };
  }

  /** Save the team's check of the plan: answers, scenarios left out, flows added, what is intended. */
  reviewPlan(review: PlanReview): { plan: Plan; declared: string[]; unknown: string[]; file: string } {
    return { ...reviewPlan(this.projectRoot(), review), file: PLAN_FILE };
  }

  /** Plan again on the next run, keeping the answers. */
  replan(): Plan | null {
    return replan(this.projectRoot());
  }

  /** Per-feature results of a run that planned (null when it did not). */
  planResult(runId: string): PlanResult | null {
    if (!isRunId(runId)) return null;
    return readJson<PlanResult>(path.join(this.runsDir(), runId, "plan-result.json"));
  }

  /** What became of each declared claim in a run (null when the run had none). */
  declaredOutcomes(runId: string): { claims: DeclaredOutcome[]; errors: string[] } | null {
    if (!isRunId(runId)) return null;
    return readJson<{ claims: DeclaredOutcome[]; errors: string[] }>(path.join(this.runsDir(), runId, "declared.json"));
  }

  ledger(runId: string): unknown[] {
    if (!isRunId(runId)) return [];
    return readJson<{ calls: unknown[] }>(path.join(this.runsDir(), runId, "ledger.json"))?.calls ?? [];
  }

  /**
   * Find a finding by id. Finding ids are only unique within a run (GR-001 exists in every
   * run), so callers acting on a specific run must pass runId.
   */
  findFinding(findingId: string, runId?: string): { runId: string; finding: Finding } | null {
    if (runId !== undefined && !isRunId(runId)) return null;
    const runIds = runId ? [runId] : this.listRuns().map((s) => s.runId);
    for (const id of runIds) {
      const found = this.findings(id).find((f) => f.id === findingId);
      if (found) return { runId: id, finding: found };
    }
    return null;
  }

  /** Record a verdict: append to the eval log and patch the run's findings.json. */
  recordVerdict(
    findingId: string,
    input: { decision: Verdict["decision"]; note?: string; severityOverride?: Verdict["severityOverride"]; ignoreSimilar?: boolean },
    runId?: string,
  ): Finding | null {
    const found = this.findFinding(findingId, runId);
    if (!found) return null;
    const ignoreSimilar = input.ignoreSimilar === true;
    const verdict: Verdict = {
      findingId,
      decision: input.decision,
      note: input.note,
      severityOverride: input.severityOverride,
      ...(ignoreSimilar ? { ignoreSimilar } : {}),
      at: new Date().toISOString(),
    };
    const live = this.live.get(found.runId);
    const finding = { ...found.finding, verdict };
    if (live) {
      // Persist into findings.json as well: the run may still be going, and a restart
      // should not lose a human's verdict.
      live.findingsById.set(findingId, finding);
    }
    const findingsFile = path.join(this.runsDir(), found.runId, "findings.json");
    const all = this.findings(found.runId).map((f) => (f.id === findingId ? finding : f));
    fs.writeFileSync(findingsFile, JSON.stringify({ findings: all }, null, 2));

    // Origin and detectors make the verdict usable as a triage calibration example and
    // for per-detector precision (PRD 14.2.1, 14.2.3). Only verdicts for this app count.
    const evalFile = path.join(this.baseDir, "evals", "verdicts.jsonl");
    const record = redactDeep({
      ...verdict,
      runId: found.runId,
      origin: this.runOrigin(found.runId),
      category: found.finding.category,
      dedupeKey: found.finding.dedupeKey,
      status: found.finding.status,
      detectors: found.finding.detectors,
      brainJudgment: { severity: found.finding.severity, confidence: found.finding.confidence, title: found.finding.title },
    });
    fs.appendFileSync(evalFile, `${JSON.stringify(record)}\n`);

    // "Ignore findings like this" (PRD 14.2.2): suppress the finding's dedupe key and the
    // detector messages behind it on future runs against the same project.
    if (ignoreSimilar && input.decision === "not-a-bug") {
      const messages = this.events(found.runId)
        .filter((e) => {
          if (e.type !== "signal.raised" || !e.signal) return false;
          return found.finding.signalIds.includes(String((e.signal as { id?: string }).id ?? ""));
        })
        .map((e) => String((e.signal as { message?: string }).message ?? ""))
        .filter(Boolean)
        .slice(0, 3);
      addIgnoreRules(this.baseDir, { keys: [found.finding.dedupeKey], messages });
    }

    const existing = this.live.get(found.runId);
    if (existing) this.broadcast(existing, { type: "finding.updated", finding });
    return finding;
  }

  private runOrigin(runId: string): string | undefined {
    try {
      const parsed = readJson<{ config?: { url?: string } }>(path.join(this.runsDir(), runId, "run.json"));
      const url = parsed?.config?.url;
      return url ? new URL(url).origin : undefined;
    } catch {
      return undefined;
    }
  }

  async replayFinding(findingId: string, runId?: string): Promise<{ attempts: number; reproduced: number } | null> {
    const found = this.findFinding(findingId, runId);
    if (!found?.finding.repro) return null;
    const spec = path.join(this.runsDir(), found.runId, found.finding.repro.scriptPath);
    if (!fs.existsSync(spec)) return null;
    const result = await verifyRepro(spec, 3, Infinity, privateValues(found.runId));
    this.noteFix(found.runId, found.finding.id, { replay: { at: Date.now(), attempts: result.attempts, reproduced: result.reproduced } });
    return result;
  }

  /**
   * Each fix the Studio sent to the agent, and each finding's latest replay (decisions, 21 Dec
   * 2026): a replay after a fix that still reproduces it is what the Studio's "Fix again" answers.
   */
  fixes(runId: string): Record<string, FixRecord> {
    if (!isRunId(runId)) return {};
    return readJson<Record<string, FixRecord>>(path.join(this.runsDir(), runId, "fixes.json")) ?? {};
  }

  recordFixSent(runId: string, id: string): void {
    this.noteFix(runId, id, { sentAt: Date.now() });
  }

  /** The person settles for a fix (accepts it), or takes that back. */
  settleFix(runId: string, id: string, settled: boolean): FixRecord | null {
    if (!isRunId(runId) || !fs.existsSync(path.join(this.runsDir(), runId))) return null;
    this.noteFix(runId, id, { settledAt: settled ? Date.now() : null });
    return this.fixes(runId)[id] ?? null;
  }

  /**
   * "Look again" at a design issue (decisions, 21 Dec 2026): a fresh shot of the section it was
   * measured in, from the page as it is now, kept in the run folder beside the original.
   * Only the run's own origin; the run's saved session when it had one.
   */
  async lookAgainAt(runId: string, issueId: string): Promise<FixRecord["look"] | "no-issue" | "no-region" | "other-origin"> {
    const issue = this.designIssues(runId).find((d) => d.id === issueId);
    if (!issue) return "no-issue";
    const folder = path.join(this.runsDir(), runId);
    const config = readJson<{ config?: { url?: string; authFile?: string } }>(path.join(folder, "run.json"))?.config;
    let origin: string;
    try {
      origin = new URL(config?.url ?? "").origin;
      if (new URL(issue.url).origin !== origin) return "other-origin";
    } catch {
      return "other-origin";
    }
    const vp = /(\d+)x(\d+)\.png$/.exec(issue.shot ?? "") ?? /^(\d+)x(\d+)$/.exec(issue.viewports[0] ?? "");
    const viewport = vp ? { width: Number(vp[1]), height: Number(vp[2]) } : { width: 1280, height: 800 };
    const region = regionOf(issue.facts.map((f) => f.boxes ?? []), viewport.width);
    if (!region) return "no-region";
    const rel = path.join("design", "look", `${issueId}-${Date.now()}.png`);
    const shot = await lookAgain({ url: issue.url, viewport, region, outFile: path.join(folder, rel), origin, storageState: config?.authFile });
    const look = { at: Date.now(), path: rel.split(path.sep).join("/"), region: shot.region };
    this.noteFix(runId, issueId, { look });
    return look;
  }

  private noteFix(runId: string, id: string, patch: FixRecord): void {
    const folder = path.join(this.runsDir(), runId);
    if (!isRunId(runId) || !fs.existsSync(folder)) return;
    const all = this.fixes(runId);
    all[id] = { ...all[id], ...patch };
    try {
      fs.writeFileSync(path.join(folder, "fixes.json"), JSON.stringify(all, null, 2) + "\n");
    } catch {
      // The fix still went out; only the Studio's note of it is lost.
    }
  }

  writeReport(runId: string, fontDir: string): string | null {
    if (!isRunId(runId)) return null;
    const folder = path.join(this.runsDir(), runId);
    if (!fs.existsSync(folder)) return null;
    const parsed: {
      config?: RunConfig;
      totals?: { steps?: number; surfaces?: number; signals?: number; modelCalls?: number; durationMs?: number };
    } = readJson(path.join(folder, "run.json")) ?? {};
    const findings = this.findings(runId);
    const events = this.events(runId);
    const unexercised = (events.filter((e) => e.type === "action.skipped") as { label: string; reason: string }[]).map((e) => ({
      label: String(e.label),
      reason: String(e.reason),
    }));
    const html = buildReportFor({
      runId,
      runFolder: folder,
      url: parsed.config?.url ?? "",
      findings,
      totals: {
        steps: parsed.totals?.steps ?? 0,
        surfaces: parsed.totals?.surfaces ?? 0,
        signals: parsed.totals?.signals ?? 0,
        modelCalls: parsed.totals?.modelCalls ?? 0,
        durationMs: parsed.totals?.durationMs ?? 0,
      },
      unexercised,
      ledger: (this.ledger(runId) as { task: string; servedModel: string | null; latencyMs: number; tokensPerSec: number | null; cached: boolean; ok: boolean }[]) ?? [],
      config: parsed.config ?? {},
    });
    return writeReport(folder, html, fontDir);
  }
}

import { buildReportHtml } from "@gremlin/engine";

function buildReportFor(input: Parameters<typeof buildReportHtml>[0]): string {
  return buildReportHtml(input);
}
