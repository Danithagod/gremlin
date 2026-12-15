/**
 * The run orchestrator (PRD 5, 9). Owns budgets, the event log, the graph and the phase
 * sequence. Knows nothing about browsers: the target is injected.
 */

import { randomUUID } from "node:crypto";
import type { Budgets, Finding, RunConfig, Signal, Target } from "@gremlin/core";
import { RunStore, redactDeep } from "@gremlin/core";
import type { Brain, GremlinBrain } from "@gremlin/brain";
import { StateGraph } from "./graph.js";
import { runExplore, type ExploreResult } from "./explore.js";
import { StepLog } from "./steps.js";
import { runFindingsPipeline } from "./pipeline.js";

export interface EngineOptions {
  config: RunConfig;
  store: RunStore;
  brain: Brain;
  /** Either a ready target, or a factory that receives the engine's event stream */
  target: Target | ((emit: (event: Record<string, unknown> & { type: string }) => void) => Target);
  /** Called for every event, so the CLI can print and the server can stream */
  onEvent?: (event: Record<string, unknown>) => void;
  /** Runs a generated repro script; injected so the engine never touches Playwright */
  verify?: (specPath: string) => Promise<{ attempts: number; reproduced: number }>;
}

export interface RunResult {
  runId: string;
  stopReason: string;
  explore: ExploreResult | null;
  signals: Signal[];
  findings: Finding[];
  durationMs: number;
}

export class Engine {
  private config: RunConfig;
  private store: RunStore;
  private brain: Brain;
  private target: Target;
  private onEvent?: (event: Record<string, unknown>) => void;
  private startedAt = Date.now();
  private stopRequested = false;
  private graph = new StateGraph();
  private signals: Signal[] = [];
  private steps = new StepLog();
  private verify: (specPath: string) => Promise<{ attempts: number; reproduced: number }>;

  constructor(opts: EngineOptions) {
    this.config = opts.config;
    this.store = opts.store;
    this.brain = opts.brain;
    this.onEvent = opts.onEvent;
    this.verify = opts.verify ?? (async () => ({ attempts: 0, reproduced: 0 }));
    this.target =
      typeof opts.target === "function" ? opts.target((event) => this.emit(event)) : opts.target;
  }

  requestStop(): void {
    this.stopRequested = true;
  }

  private emit(event: Record<string, unknown> & { type: string }): void {
    const safe = redactDeep(event);
    this.store.append(safe as never);
    this.onEvent?.(safe);
  }
  private log(message: string, level: "info" | "warn" | "error" = "info"): void {
    this.emit({ type: "log", level, message });
  }

  async run(): Promise<RunResult> {
    const { config } = this;
    this.emit({ type: "run.started", config });

    let explore: ExploreResult | null = null;
    let findings: Finding[] = [];
    let stopReason = "completed";

    try {
      await this.target.open({
        url: config.url,
        allowedOrigins: config.allowedOrigins,
        headed: config.headed,
        authFile: config.authFile,
        loginFile: config.loginFile,
        vision: config.vision,
        allowDestructive: config.allowDestructive,
        perSurfaceActionCap: config.budgets.perSurfaceActions,
      });
      this.log(`Opened ${config.url}`);

      if (config.modes.includes("explore")) {
        this.emit({ type: "phase.changed", phase: "explore" });
        explore = await runExplore({
          target: this.target,
          graph: this.graph,
          budgets: config.budgets,
          startedAt: this.startedAt,
          shouldStop: () => this.stopRequested,
          emit: (e) => this.emit(e),
          log: (m) => this.log(m),
          onStep: (step) => {
            this.signals.push(...step.signals);
            if (step.signals.length) {
              this.log(
                `${step.actionLabel} → ${step.signals.length} signal(s): ${step.signals.map((s) => s.detector).join(", ")}`,
                "warn",
              );
            }
          },
          beginTrail: () => this.steps.beginTrail(),
          recordStep: (step) => this.steps.add(step),
        });
        stopReason = explore.stopReason;
        this.log(`Explore finished: ${explore.steps} steps, ${explore.surfaces} surfaces, ${explore.signals} signals`);
      }

      // Chaos, soak and mission land in M4 (PRD 19.5).
      const laterModes = config.modes.filter((m) => m !== "explore");
      if (laterModes.length) {
        this.log(`${laterModes.join(", ")} mode(s) are not built yet; running explore only`, "warn");
      }

      // Findings pipeline: triage, dedupe, reproduce, verify (PRD 12).
      if (this.signals.length) {
        this.emit({ type: "phase.changed", phase: "triage" });
        findings = await runFindingsPipeline({
          store: this.store,
          brain: this.brain,
          graph: this.graph,
          steps: this.steps,
          startUrl: config.url,
          signals: this.signals,
          verify: (spec) => this.verify(spec),
          emit: (e) => this.emit(e),
          log: (m) => this.log(m),
        });
        this.log(`Findings: ${findings.length} (${findings.filter((f) => f.status === "confirmed").length} confirmed by reproduction)`);
      } else {
        this.log("No signals raised, so there is nothing to triage.");
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.emit({ type: "log", level: "error", message: `Run failed: ${message}` });
      stopReason = "error";
      throw err;
    } finally {
      try {
        await this.target.close();
      } catch {
        /* ignore close errors */
      }
    }

    const durationMs = Date.now() - this.startedAt;
    const totals = {
      steps: explore?.steps ?? 0,
      surfaces: this.graph.nodesList().length,
      signals: this.signals.length,
      findings: findings.length,
      modelCalls: this.brain.ledger().length,
      durationMs,
    };

    this.store.finalize(config, this.graph.data(), findings, this.brain.ledger(), totals);
    this.emit({ type: "run.completed", totals });
    this.store.close();

    return {
      runId: this.store.runId,
      stopReason,
      explore,
      signals: this.signals,
      findings,
      durationMs,
    };
  }
}

/** Default budgets from the PRD (section 3.3, 9.6, 11.3). */
export function defaultBudgets(overrides: Partial<Budgets> = {}): Budgets {
  return {
    steps: 250,
    timeMs: 5 * 60_000,
    modelCalls: 150,
    maxDepth: 8,
    perSurfaceActions: 25,
    ...overrides,
  };
}

export function newRunId(): string {
  return `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 6)}`;
}
