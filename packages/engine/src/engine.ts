/**
 * The run orchestrator (PRD 5, 9). Owns budgets, the event log, the graph and the phase
 * sequence. Knows nothing about browsers: the target is injected.
 */

import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Action, Budgets, Finding, RunConfig, Signal, Target } from "@gremlin/core";
import { RunStore, redactDeep } from "@gremlin/core";
import { summarizeRunTask, type Brain } from "@gremlin/brain";
import { StateGraph } from "./graph.js";
import { runExplore, type ExploreResult } from "./explore.js";
import { runChaos } from "./chaos.js";
import { runMission, type MissionResult, type MissionEnd } from "./mission.js";
import { runSoak } from "./soak.js";
import { StepLog } from "./steps.js";
import { runFindingsPipeline, verifyReserveMs } from "./pipeline.js";
import { measurePace, stepBudgets, stepGate, type PhaseShare } from "./budget.js";
import { Oracle } from "./oracle.js";
import { runExercise } from "./exercise.js";
import { AgentSession } from "./agent-session.js";
import { DesignLog, canReviewDesign, pagesOfTokenPair, pickReviewPages, reviewDesign } from "./design-review.js";
import { loadDesignReference } from "./design-reference.js";
import { tokenContrastAudit } from "./tokens.js";
import { PROPERTIES_FILE, loadDeclared } from "./declared.js";
import { DesignSystemLearner, loadAccepted } from "./design-system.js";
import { attachBriefs } from "./brief.js";
import { PLAN_FILE, WHOLE_APP, makePlan, orderFeatures, planContext, resolvePlanResult, runCoverage, scenarioOrder, teamNotes, type Plan } from "./plan.js";

export interface EngineOptions {
  config: RunConfig;
  store: RunStore;
  brain: Brain;
  /** Either a ready target, or a factory that receives the engine's event stream */
  target: Target | ((emit: (event: Record<string, unknown> & { type: string }) => void) => Target);
  /** Called for every event, so the CLI can print and the server can stream */
  onEvent?: (event: Record<string, unknown>) => void;
  /** Runs a generated repro script; injected so the engine never touches Playwright */
  verify?: (specPath: string, deadlineAt: number) => Promise<{ attempts: number; reproduced: number }>;
}

export interface RunResult {
  runId: string;
  stopReason: string;
  steps: number;
  summaryText: string;
  explore: ExploreResult | null;
  mission: MissionResult | null;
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
  private verify: NonNullable<EngineOptions["verify"]>;
  private count = 0;
  /** Set when the run is an agent session (mode "agent"): the server feeds it commands. */
  readonly agent: AgentSession | null;
  /** Design issues found in this run (design.json) */
  readonly design: DesignLog;
  /** The design system learned across the screens this run reaches (PRD §15.6) */
  private learner: DesignSystemLearner | null = null;

  constructor(opts: EngineOptions) {
    this.config = opts.config;
    this.store = opts.store;
    this.brain = opts.brain;
    this.onEvent = opts.onEvent;
    this.verify = opts.verify ?? (async () => ({ attempts: 0, reproduced: 0 }));
    this.agent = opts.config.modes.includes("agent") ? new AgentSession() : null;
    this.design = new DesignLog(opts.store.root);
    this.target =
      typeof opts.target === "function" ? opts.target((event) => this.emit(event)) : opts.target;
  }

  requestStop(): void {
    this.stopRequested = true;
    this.brain.disable("stop requested");
    // A stopped agent session must not leave queued commands waiting: reject them now.
    this.agent?.abort("stop requested");
  }

  /**
   * Record an event in this run while its log is open (the server's agent activity, say).
   * False once the run has closed its log; the caller appends to the finished run instead.
   */
  record(event: Record<string, unknown> & { type: string }): boolean {
    if (!this.store.isOpen()) return false;
    this.emit(event);
    return true;
  }

  private emit(event: Record<string, unknown> & { type: string }): void {
    // Replay steps (reset + replay the shortest path to a surface) are navigation overhead,
    // not exploration actions: they still appear in the log and flight recorder, but must
    // not spend the run's step budget and starve chaos/soak.
    if (event.type === "step.completed" && !String(event.stepId ?? "").startsWith("rp_")) this.count++;
    if (event.type === "budget.updated") event.used = {
      steps: this.count, timeMs: Date.now() - this.startedAt, modelCalls: this.brain.budget().used,
    };
    // Listeners (the Studio's live stream) get the event as written, seq and time included,
    // so a viewer can resume after the last seq it saw.
    const written = this.store.append(redactDeep(event) as never) as unknown as Record<string, unknown>;
    this.onEvent?.(written);
  }
  private log(message: string, level: "info" | "warn" | "error" = "info"): void {
    this.emit({ type: "log", level, message });
  }

  /** Review the design of the screen the target is on now. */
  /** Whether the run has said where its design tokens came from (logged once) */
  private referenceLogged = false;

  /** The project's design reference; with none set, the token files the project has (19 Dec). */
  private designReference() {
    const ref = loadDesignReference(path.dirname(this.store.baseDir), { auto: this.config.projectFiles !== false });
    if (ref?.auto && !this.referenceLogged) {
      this.referenceLogged = true;
      this.log(`Design: no design reference is set, so the tokens in ${ref.sources.join(", ")} are used (${ref.named?.length ?? 0} named, ${ref.colors.length} colour(s), ${ref.fonts.length} font(s)). Choose others with gremlin init.`);
    }
    return ref;
  }

  private reviewDesignNow(phone: boolean) {
    return reviewDesign({
      target: this.target,
      brain: this.brain,
      log: this.design,
      storeRoot: this.store.root,
      reference: this.designReference(),
      phone,
      emit: (e) => this.emit(e),
    });
  }

  /** Visit up to `pages` distinct pages the run reached (start page first, then one per planned feature) and review each. */
  private async reviewMainPages(pages: number, deadlineAt: number, stopped: () => boolean, plan: Plan | null): Promise<void> {
    const urls = pickReviewPages(this.graph.nodesList(), plan, pages);
    // A page review costs about what the last one did: start another only if that fits, so
    // the review does not eat verification's time (Port, 19 Dec: 45 s a page, 49 s over).
    let lastMs = 0;
    for (const url of urls) {
      if (stopped() || Date.now() + lastMs >= deadlineAt || this.brain.budget().used >= this.config.budgets.modelCalls) break;
      const began = Date.now();
      try {
        const u = new URL(url);
        const obs = await this.target.perform({
          id: `nav_goto_${u.pathname}`, kind: "navigate", label: `Open ${u.pathname}${u.hash}`, risk: "safe",
          payload: { locator: { strategy: "css", css: "body" }, key: "goto", url: `${u.pathname}${u.search}${u.hash}` },
        });
        await this.learner?.sampleIfNew(obs.after);
        const r = await this.reviewDesignNow(urls.indexOf(url) === 0);
        this.log(r.nothingRendered ? `Design: ${u.pathname}${u.hash} drew nothing to review` : `Design: ${u.pathname}${u.hash} has ${r.issues.length} measured issue(s), ${r.opinions.length} opinion(s)`);
      } catch (err) {
        this.log(`Design review of ${url} failed: ${err instanceof Error ? err.message : String(err)}`, "warn");
      }
      lastMs = Date.now() - began;
    }
  }

  async run(): Promise<RunResult> {
    const { config } = this;
    this.startedAt = Date.now();
    const end = this.startedAt + config.budgets.timeMs;
    // Every phase before triage ends in time to leave the replays their share, which grows with
    // what the run has found (verifyReserveMs; decision, 19 Dec 2026). Read again at each call.
    let reserveFor = -1;
    let reserveMs = 0;
    const reserve = () => {
      if (config.planOnly) return 0;
      if (this.signals.length !== reserveFor) {
        reserveFor = this.signals.length;
        reserveMs = verifyReserveMs(this.signals, config.budgets.timeMs);
      }
      return reserveMs;
    };
    const phaseEnd = (share: number) => Math.min(this.startedAt + Math.floor(config.budgets.timeMs * share), end - reserve());
    const stopped = () => this.stopRequested || Date.now() >= end || this.count >= config.budgets.steps;
    const progress = () => this.emit({ type: "budget.updated", budgets: config.budgets });
    this.brain.setDeadline?.(end);
    this.emit({ type: "run.started", config });
    const timer = setInterval(progress, 1000);
    timer.unref();
    let summaryText = "";

    let explore: ExploreResult | null = null;
    let mission: MissionResult | null = null;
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
        privateFields: config.modes.includes("agent"),
        runId: this.store.runId,
      });
      this.log(`Opened ${config.url}`);
      // Declared claims (gremlin.properties.json in the project), unless turned off (eval).
      const declared = config.declaredProperties === false ? { claims: [], errors: [] } : loadDeclared(path.dirname(this.store.baseDir));
      for (const e of declared.errors) this.log(`${PROPERTIES_FILE}: ${e}`, "warn");
      if (declared.claims.length) this.log(`Declared: ${declared.claims.length} claim(s) from ${PROPERTIES_FILE}`);
      // PRD v2 §10A: every step of every phase is recorded and checked against the
      // properties the model writes for the screens it reaches.
      const oracle = new Oracle({
        declared: declared.claims,
        controlsOf: (id) => this.graph.node(id)?.controls,
        brain: this.brain,
        emit: (e) => this.emit(e),
        log: (m, level) => this.log(m, level),
        startedAt: this.startedAt,
        onSignal: (s) => this.signals.push(s),
        // Vision (on unless GREMLIN_VISION=off): the model sees each screenshot it judges.
        screenshot: config.vision
          ? (rel) => {
              const file = path.join(this.store.root, rel);
              return fs.existsSync(file) ? { mime: "image/png", base64: fs.readFileSync(file).toString("base64") } : null;
            }
          : undefined,
      });
      // The learned design system samples every new screen any phase reaches (PRD §15.6).
      if (DesignSystemLearner.canLearn(this.target)) {
        this.learner = new DesignSystemLearner(this.target, {
          storeRoot: this.store.root,
          baseDir: this.store.baseDir,
          accepted: config.projectFiles === false ? null : loadAccepted(path.dirname(this.store.baseDir)),
          log: (m, level) => this.log(m, level),
        });
      }
      const checked = this.learner ? this.learner.wrap(oracle.wrap(this.target)) : oracle.wrap(this.target);

      // Agent session: the agent chooses every step; nothing else picks steps in this run.
      if (this.agent) {
        this.emit({ type: "phase.changed", phase: "agent" });
        const session = await this.agent.run({
          target: checked,
          graph: this.graph,
          storeRoot: this.store.root,
          emit: (e) => this.emit(e),
          log: (m, level) => this.log(m, level),
          elapsed: () => Date.now() - this.startedAt,
          shouldStop: stopped,
          signals: () => this.signals,
          addSignal: (s) => this.signals.push(s),
          beginTrail: () => this.steps.beginTrail(),
          recordStep: (step) => this.steps.add(step),
          idleMs: Number(process.env.GREMLIN_AGENT_IDLE_MS ?? 10 * 60_000),
          reviewDesign: canReviewDesign(this.target) ? (phone) => this.reviewDesignNow(phone) : null,
          allowedOrigins: config.allowedOrigins,
        });
        this.log(`Agent session finished (${session.reason}): ${session.steps} step(s)`);
      }

      const exploreAt = Date.now();
      if (config.modes.includes("explore")) {
        this.emit({ type: "phase.changed", phase: "explore" });
        explore = await runExplore({
          target: checked,
          graph: this.graph,
          brain: this.brain,
          allowDestructive: config.allowDestructive,
          budgets: config.budgets,
          startedAt: this.startedAt,
          // Leave room in the time budget for the plan, chaos, soak, triage and verify; an
          // understand-only run (gremlin_plan) spends most of its time mapping.
          deadlineAt: phaseEnd(config.planOnly ? 0.8 : config.modes.length === 1 ? 0.68 : config.modes.includes("plan") ? 0.18 : 0.30),
          shouldStop: () => stopped() || (config.modes.length > 1 && this.count >= Math.ceil(config.budgets.steps * 0.53)),
          emit: (e) => this.emit(e),
          log: (m) => this.log(m),
          searchBonus: (url, action) => oracle.searchBonus(url, action),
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
        if (explore.stopReason === "frontier-empty") stopReason = explore.stopReason;
        this.log(`Explore finished: ${explore.steps} steps, ${explore.surfaces} surfaces, ${explore.signals} signals`);
      }

      // Step budgets from this app's pace (budget.ts; decision, 19 Dec 2026): each later phase
      // ends when its work is done, its steps are spent, or its time share passes, and hands what
      // it did not use to the next. Room to spare past the share was tried and dropped: in a five
      // minute run coverage and scenarios always ran to their ceiling, so the spare only moved
      // time from chaos and soak (eval, 19 Dec: soak got 7 to 10 s and lost the leak, B04).
      let budgets: Record<string, number> | null = null;
      const pace = explore && explore.steps > 0 ? measurePace(Date.now() - exploreAt, explore.steps, this.brain.ledger()) : null;
      if (pace && !config.planOnly && !this.agent) {
        const phases: PhaseShare[] = [
          ...(config.modes.includes("plan") ? [
            { name: "coverage", share: 0.09, model: false },
            { name: "scenarios", share: 0.15, model: true },
            { name: "reached", share: 0.04, model: false },
          ] : []),
          { name: "exercise", share: 0.06, model: false },
          ...(config.modes.includes("chaos") ? [{ name: "chaos", share: 0.12, model: false }] : []),
        ];
        budgets = stepBudgets(Math.max(0, phaseEnd(config.modes.includes("soak") ? 0.6 : 0.7) - Date.now()), pace, phases);
        const secs = (ms: number) => `${Number((ms / 1000).toFixed(2))} s`;
        const list = Object.entries(budgets).map(([name, n]) => `${name} ${n}`).join(", ");
        this.log(`Pace: a step takes about ${secs(pace.stepMs)} here, ${secs(pace.modelStepMs)} when the model chooses it. Step budgets: ${list}`);
      }
      // A phase that starts late, after a scenario finished past its phase's end, still gets its
      // own slice: coverage of the screens scenarios reached once got 0 s that way and missed the
      // checkout behind a filled cart (eval, 19 Dec). The phases after it absorb the difference.
      const slice = (share: number, own: number) =>
        Math.max(phaseEnd(share), Math.min(Date.now() + config.budgets.timeMs * own, end - reserve()));
      const gate = (name: string) => stepGate(() => this.count, budgets?.[name]);

      // Understand, ask, plan (PRD §9.11): the plan from the project's file or the model, then
      // features in dependency order: coverage of every untried control, then the scenarios.
      const projectRoot = path.dirname(this.store.baseDir);
      const useFiles = config.projectFiles !== false;
      let plan: Plan | null = null;
      let planReused = false;
      let planRan = false;
      const scenarioOutcomes = new Map<string, { ended: MissionEnd; steps: number }>();
      if (config.modes.includes("plan") && !this.agent && !stopped()) {
        planRan = true;
        this.emit({ type: "phase.changed", phase: "plan" });
        const seen = this.target.siteFacts?.();
        const planning = makePlan({
          projectRoot, brain: this.brain, graph: this.graph, useFile: useFiles, url: config.url,
          facts: { ...seen, signIn: Boolean(config.loginFile || config.authFile), ...(pace ? { stepMs: pace.stepMs } : {}) },
          log: (m, level) => this.log(m, level),
        });
        let planned = false;
        void planning.then(() => { planned = true; }, () => { planned = true; });
        const tried = new Map<string, Set<string>>();
        let covered = 0;
        // The shortest recorded trail that landed on a screen, without destructive actions
        // unless they are allowed (a trail through "Place order" is not a way to the cart).
        const recordedTrail = (surfaceId: string) => {
          let best: { action: Action; from: string }[] | null = null;
          for (const s of this.steps.all()) {
            if (s.afterSurfaceId !== surfaceId) continue;
            const trail = this.steps.trailTo(s.stepId);
            if (!config.allowDestructive && trail.some((t) => t.action.risk === "destructive")) continue;
            if (trail.some((t) => t.action.kind === "navigate" && (t.action.payload as { key?: string } | null)?.key === "reload")) continue;
            if (!best || trail.length < best.length) best = trail.map((t) => ({ action: t.action, from: t.surfaceId }));
          }
          return best;
        };
        const cover = async (feature: typeof WHOLE_APP, deadlineAt: number, shouldStop: () => boolean, onlyScreens?: Set<string>) => {
          const cov = await runCoverage({
              target: checked, graph: this.graph, feature, allowDestructive: config.allowDestructive, tried,
              deadlineAt, shouldStop, onlyScreens, recordedTrail,
              emit: (e) => this.emit(e), log: (m, level) => this.log(m, level),
              beginTrail: () => this.steps.beginTrail(),
              recordStep: (obs, action, surfaceId) => this.steps.add({
                stepId: obs.stepId, surfaceId, afterSurfaceId: obs.after, action, durationMs: obs.durationMs,
                settleMs: obs.settleMs, interactionMs: obs.interactionMs ?? null, signals: obs.signals, writes: obs.writes,
              }),
            });
          covered += cov.steps;
          this.signals.push(...cov.signals);
        };
        // While the model plans, the browser is free: coverage tries the whole app until the
        // plan arrives (the plan call took 12 to 38 s live, 18 Dec), so neither waits.
        const coverageSpent = gate("coverage");
        if (!config.planOnly) await cover(WHOLE_APP, phaseEnd(0.45), () => stopped() || planned || coverageSpent());
        const made = await planning;
        plan = made.plan;
        planReused = made.reused;
        if (plan) this.emit({ type: "plan.ready", plan, file: useFiles ? PLAN_FILE : null });
        if (!config.planOnly) {
          const features = plan ? orderFeatures(plan.features) : [WHOLE_APP];
          // Without a plan there are no scenarios, so coverage may use their time too.
          const coverEnd = plan ? phaseEnd(0.27) : phaseEnd(0.45);
          for (const feature of features) {
            if (stopped() || coverageSpent() || Date.now() >= coverEnd) break;
            await cover(feature, coverEnd, () => stopped() || coverageSpent());
          }
          this.log(`Coverage: tried ${covered} control(s) no phase had tried`);
          // Only a few scenarios fit a run: the main path through the deepest feature first,
          // then the riskiest (PRD §9.11 item 4).
          const scenarios = plan ? scenarioOrder(plan.features) : [];
          if (scenarios.length && !stopped()) {
            const context = plan ? planContext(plan) : "";
            const res = await runMission({
              target: checked, graph: this.graph, steps: this.steps, brain: this.brain, startSurfaceId: "s1",
              maxMissions: scenarios.length,
              maxStepsPerMission: Number(process.env.GREMLIN_SCENARIO_STEPS ?? 12),
              // The first is the main path through the deepest feature: room for a whole flow.
              missions: scenarios.map((s, i) => ({ goal: `${s.title}: ${s.goal}`, success: s.success, context, ...(i === 0 && s.kind === "happy" ? { maxSteps: 20 } : {}) })),
              shouldStop: () => stopped() || Date.now() >= phaseEnd(0.42),
              budgetSpent: gate("scenarios"),
              emit: (e) => this.emit(e), log: (m, level) => this.log(m, level),
              elapsed: () => Date.now() - this.startedAt,
              beginTrail: () => this.steps.beginTrail(),
              recordStep: (step) => this.steps.add(step),
            });
            res.outcomes.forEach((o, i) => scenarioOutcomes.set(scenarios[i]!.id, { ended: o.ended, steps: o.steps }));
            this.signals.push(...res.signals);
            this.log(`Scenarios: ${res.outcomes.filter((o) => o.ended === "done").length} done, ${res.outcomes.filter((o) => o.ended === "stuck").length} stuck, ${scenarios.length - res.outcomes.length} not run (of ${scenarios.length})`);
            // Screens the scenarios went through (a filled cart, a filled form) often need state
            // coverage could not rebuild before: their untried controls get one try each now,
            // reached by the scenario's own trail when nothing shorter works.
            // Only screens the earlier coverage never got to: the home page the scenarios passed
            // through was covered already, the filled cart was not (seen live, 18 Dec).
            const coveredEarlier = (id: string) => this.graph.edgesFrom(id).some((e) => e.stepId?.startsWith("cv_"));
            const reached = new Set(
              res.outcomes.flatMap((o) => o.stepIds).map((id) => this.steps.get(id)?.afterSurfaceId)
                .filter((id): id is string => Boolean(id) && !coveredEarlier(id!)),
            );
            if (reached.size && !stopped()) {
              const before = covered;
              const reachedSpent = gate("reached");
              await cover(WHOLE_APP, slice(0.46, 0.04), () => stopped() || reachedSpent(), reached);
              this.log(`Coverage of ${reached.size} screen(s) the scenarios reached: tried ${covered - before} control(s)`);
            }
          }
        }
      }

      // Mission: realistic journeys proposed by the Brain (PRD 9.9). Runs before chaos so
      // hostile passes (double-submit, invalid form, history) can build on those journeys.
      // With a plan, its scenarios are the journeys (§9.9 item 7).
      if (config.modes.includes("mission") && !(planRan && plan) && !config.planOnly && !stopped()) {
        this.emit({ type: "phase.changed", phase: "mission" });
        mission = await runMission({
          target: checked,
          graph: this.graph,
          steps: this.steps,
          brain: this.brain,
          startSurfaceId: "s1",
          // One journey by default (the primary conversion flow) keeps the run inside the
          // time budget; GREMLIN_MISSIONS=2+ runs more of the proposed journeys.
          maxMissions: Number(process.env.GREMLIN_MISSIONS ?? 1),
          maxStepsPerMission: Number(process.env.GREMLIN_MISSION_STEPS ?? 20),
          // Leave time to verify the discoveries; cold-cache mission steps take a few seconds each.
          shouldStop: () =>
            stopped() || Date.now() >= phaseEnd(0.55),
          emit: (e) => this.emit(e),
          log: (m, level) => this.log(m, level),
          elapsed: () => Date.now() - this.startedAt,
          beginTrail: () => this.steps.beginTrail(),
          recordStep: (step) => this.steps.add(step),
        });
        this.signals.push(...mission.signals);
        this.log(
          `Mission finished: ${mission.missions} journey(s), ${mission.steps} step(s), ${mission.signals.length} signal(s)`,
        );
      }

      // Contract exercise (PRD v2 §10A.6): try each active contract at least twice, from
      // different states. Runs only when the model has written properties.
      if (!this.agent && !config.planOnly && (oracle.checker.active().some((p) => p.kind !== "invariant") || oracle.pendingDeclared().length) && !stopped()) {
        this.emit({ type: "phase.changed", phase: "exercise" });
        const ex = await runExercise({
          target: checked,
          graph: this.graph,
          steps: this.steps,
          oracle,
          deadlineAt: slice(0.48, 0.02),
          shouldStop: ((spent) => () => stopped() || spent() || this.count >= Math.ceil(config.budgets.steps * 0.72))(gate("exercise")),
          emit: (e) => this.emit(e),
          log: (m) => this.log(m),
          beginTrail: () => this.steps.beginTrail(),
          recordStep: (obs, action, surfaceId) =>
            this.steps.add({
              stepId: obs.stepId,
              surfaceId,
              afterSurfaceId: obs.after,
              action,
              durationMs: obs.durationMs,
              settleMs: obs.settleMs,
              interactionMs: obs.interactionMs ?? null,
              signals: obs.signals,
              writes: obs.writes,
            }),
        });
        this.signals.push(...ex.signals);
        this.log(`Exercise finished: ${ex.contracts} contract(s), ${ex.runs} run(s), ${ex.steps} step(s)`);
      }

      // Chaos: hostile variations on the screens found (PRD 9.7).
      if (config.modes.includes("chaos") && !config.planOnly && !stopped()) {
        this.emit({ type: "phase.changed", phase: "chaos" });
        const chaos = await runChaos({
          graph: this.graph,
          steps: this.steps,
          target: checked as never,
          startSurfaceId: "s1",
          budgets: { maxTactics: 10 },
          emit: (e) => this.emit(e),
          log: (m) => this.log(m),
          elapsed: () => Date.now() - this.startedAt,
          beginTrail: () => this.steps.beginTrail(),
          // Soak needs its repetitions to see drift (PRD 9.10): chaos leaves it a fixed window.
          deadlineAt: config.modes.includes("soak") ? phaseEnd(0.60) : phaseEnd(0.70),
          shouldStop: ((spent) => () => stopped() || spent() || (config.modes.includes("soak") && this.count >= Math.ceil(config.budgets.steps * 0.83)))(gate("chaos")),
          recordStep: (obs, action, surfaceId) =>
            this.steps.add({
              stepId: obs.stepId,
              surfaceId,
              afterSurfaceId: obs.after,
              action,
              durationMs: obs.durationMs,
              settleMs: obs.settleMs,
              interactionMs: obs.interactionMs ?? null,
              signals: obs.signals,
              writes: obs.writes,
            }),
        });
        this.signals.push(...chaos.signals);
        this.log(`Chaos finished: ${chaos.tacticsRun.join(", ") || "no tactics ran"}, ${chaos.signals.length} signal(s)`);
      }

      // Soak: repeat loops and look for drift (PRD 9.8).
      let soakLoops: import("./soak.js").Loop[] = [];
      if (config.modes.includes("soak") && !config.planOnly && !stopped()) {
        this.emit({ type: "phase.changed", phase: "soak" });
        const soak = await runSoak({
          graph: this.graph,
          steps: this.steps,
          target: checked,
          startSurfaceId: "s1",
          repetitions: Number(process.env.GREMLIN_SOAK_REPS ?? 12),
          maxLoops: Number(process.env.GREMLIN_SOAK_LOOPS ?? 1),
          emit: (e) => this.emit(e),
          log: (m) => this.log(m),
          elapsed: () => Date.now() - this.startedAt,
          deadlineAt: phaseEnd(0.74),
          shouldStop: stopped,
        });
        soakLoops = soak.loopList;
        this.signals.push(...soak.signals);
        this.log(`Soak finished: ${soak.loops} loop(s), ${soak.signals.length} signal(s)`);
      }

      // Properties still being written are checked against the whole trace when they land.
      await oracle.drain(Math.min(end - Math.max(60_000, reserve()), Date.now() + 20_000));
      const props = oracle.checker.summary();
      if (declared.claims.length) {
        const outcomes = oracle.declaredOutcomes();
        fs.writeFileSync(path.join(this.store.root, "declared.json"), JSON.stringify({ claims: outcomes, errors: declared.errors }, null, 2) + "\n");
        const n = (s: string) => outcomes.filter((o) => o.status === s).length;
        this.log(`Declared: ${n("held")} held, ${n("violated")} violated, ${n("unchecked")} placed but never exercised, ${n("not-placed")} could not be checked`);
        for (const o of outcomes.filter((x) => x.status === "not-placed" || x.status === "unchecked")) this.log(`Declared ${o.id} (${o.page}): ${o.note ?? o.status}`, "warn");
      }
      if (props.proposed) {
        this.log(
          `Properties: ${props.proposed} written, ${props.active} active, ${props.retiredUnbound} unbound, ${props.violated} violated, ${props.vacuous} never exercised`,
        );
      }

      // Design review of the main pages (autonomous runs; in agent sessions the agent asks).
      const designPages = config.designPages ?? 3;
      // The last 20% of the time belongs to triage and verification (PRD 9.10).
      const designEnd = phaseEnd(0.78);
      // Cross-screen drift first: one narrow question per near-duplicate component (PRD §15.6).
      if (this.learner && !config.planOnly && !this.stopRequested && Date.now() < designEnd) {
        await this.learner.judge(this.brain, this.design, { deadlineAt: this.agent ? end - 30_000 : designEnd, emit: (e) => this.emit(e) });
      }
      if (!this.agent && !config.planOnly && designPages > 0 && canReviewDesign(this.target) && !stopped() && Date.now() < designEnd - 15_000) {
        this.emit({ type: "phase.changed", phase: "design" });
        await this.reviewMainPages(designPages, designEnd, stopped, plan);
      }
      // Written after the page reviews, so each failing token pair can name the pages it was measured on.
      if (this.learner) {
        const reference = canReviewDesign(this.target) ? this.designReference() : null;
        const tokenContrast = tokenContrastAudit(reference?.named).map((t) => ({ ...t, seenOn: pagesOfTokenPair(this.design.issues, t.text, t.surface) }));
        const system = this.learner.write({
          ...(reference ? { reference: { sources: reference.sources, auto: Boolean(reference.auto), named: reference.named?.length ?? 0 } } : {}),
          ...(tokenContrast.length ? { tokenContrast } : {}),
        });
        this.design.write();
        const asked = system.drift.filter((d) => d.status !== "candidate").length;
        this.log(`Design system: ${system.variants.length} component variant(s) on ${system.screens} screen(s); ${system.drift.length} near-duplicate(s)${asked ? ` (${system.drift.filter((d) => d.status === "drift").length} judged drift)` : ""}; DESIGN.md written to the run folder`);
        if (tokenContrast.length) this.log(`Design tokens: ${tokenContrast.length} text/surface token pair(s) under WCAG AA, worst ${tokenContrast[0]!.text} on ${tokenContrast[0]!.surface} at ${tokenContrast[0]!.ratio.toFixed(2)}:1`);
        this.emit({
          type: "design.system", variants: system.variants.length, drift: system.drift.length, screens: system.screens,
          tokenContrast: tokenContrast.slice(0, 8).map((t) => ({ text: t.text, surface: t.surface, ratio: t.ratio, fails: t.fails, seenOn: t.seenOn })),
          ...(reference ? { reference: { sources: reference.sources, auto: Boolean(reference.auto) } } : {}),
        });
      }

      // Findings pipeline: triage, dedupe, reproduce, verify (PRD 12).
      if (config.planOnly) {
        this.log(`Understand only: ${this.signals.length} signal(s) seen while mapping, not triaged. Answer the plan's questions, then run.`);
      } else if (this.signals.length) {
        this.emit({ type: "phase.changed", phase: "triage" });
        findings = await runFindingsPipeline({
          store: this.store,
          brain: this.brain,
          graph: this.graph,
          steps: this.steps,
          startUrl: config.url,
          signals: this.signals,
          soakLoops,
          scripts: this.target.scripts,
          stopped: () => this.stopRequested,
          deadlineAt: end,
          verify: (spec) => this.verify(spec, end),
          checker: oracle.checker,
          teamNotes: teamNotes(plan),
          emit: (e) => this.emit(e),
          log: (m) => this.log(m),
        });
        this.log(`Findings: ${findings.length} (${findings.filter((f) => f.status === "confirmed").length} confirmed by reproduction)`);
      } else {
        this.log("No signals raised, so there is nothing to triage.");
      }
      // The agent brief (PRD §12.1): suspect files and a labelled hypothesis for each finding.
      if (findings.length) {
        try {
          attachBriefs(findings, { projectRoot, steps: this.steps, signals: this.signals });
        } catch (err) {
          this.log(`Could not look for suspect files: ${err instanceof Error ? err.message : String(err)}`, "warn");
        }
      }
      if (planRan) {
        const result = resolvePlanResult({ plan, reused: planReused, graph: this.graph, steps: this.steps, findings, scenarios: scenarioOutcomes });
        fs.writeFileSync(path.join(this.store.root, "plan-result.json"), JSON.stringify(result, null, 2) + "\n");
        this.emit({ type: "plan.result", result });
        for (const f of result.features) {
          this.log(`Feature ${f.name}: ${f.status}${f.blockedBy ? ` (by ${f.blockedBy.join(", ")})` : ""}, ${f.coverage.tried}/${f.coverage.seen} controls tried, ${f.scenarios.filter((s) => s.ended === "done").length}/${f.scenarios.length} scenarios done, ${f.findings.length} finding(s)`, f.status === "ok" ? "info" : "warn");
        }
      }
      const task = summarizeRunTask({
        findings: findings.length, confirmed: findings.filter(f => f.status === "confirmed").length,
        steps: this.count, surfaces: this.graph.nodesList().length, durationMs: Date.now() - this.startedAt,
        top: findings.slice(0, 5).map(f => f.title),
      });
      summaryText = this.stopRequested || Date.now() >= end ? task.fallback().summary : (await this.brain.run(task)).value.summary;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.emit({ type: "log", level: "error", message: `Run failed: ${message}` });
      stopReason = "error";
      throw err;
    } finally {
      try {
        await this.target.close();
      } catch {
        this.log("Some recording files could not be finalized", "warn");
      }
      if (stopReason === "error") {
        clearInterval(timer);
        this.store.close();
      }
    }
    try {
      if (this.target.clip) for (const finding of findings) {
        if (this.stopRequested || Date.now() + 5000 >= end) break;
        const step = finding.stepIds[0];
        const rel = path.join("findings", finding.id, "clip.webm");
        if (step && await this.target.clip(step, path.join(this.store.root, rel)).catch(() => false)) {
          finding.evidence.push({kind: "video", path: rel});
          this.emit({type: "finding.updated", finding});
        }
      }
      progress();
    } finally {
      clearInterval(timer);
    }
    if (this.stopRequested) stopReason = "stop-requested";
    else if (Date.now() >= end) stopReason = "time-budget";
    else if (this.count >= config.budgets.steps) stopReason = "step-budget";
    const durationMs = Date.now() - this.startedAt;
    const totals = {
      steps: this.count,
      surfaces: this.graph.nodesList().length,
      signals: this.signals.length,
      findings: findings.length,
      designIssues: this.design.issues.filter((i) => i.basis === "measured").length,
      modelCalls: this.brain.budget().used,
      durationMs,
    };

    this.store.finalize(config, this.graph.data(), findings, this.brain.ledger(), totals, summaryText, stopReason);
    this.emit({ type: this.stopRequested ? "run.stopped" : "run.completed", totals, summaryText, reason: stopReason });
    this.store.close();

    return {
      runId: this.store.runId,
      stopReason,
      steps: this.count,
      summaryText,
      explore,
      mission,
      signals: this.signals,
      findings,
      durationMs,
    };
  }
}

/** Default budgets from the PRD (section 3.3, 9.6, 11.3). */
export function defaultBudgets(overrides: Partial<Budgets> = {}): Budgets {
  const budgets = {
    steps: 250,
    timeMs: 5 * 60_000,
    // 1000, the most Studio offers (Danish, 19 Dec): time and steps end a run, not the model.
    modelCalls: 1000,
    maxDepth: 8,
    perSurfaceActions: 25,
    ...overrides,
  };
  for (const [key, value] of Object.entries(budgets)) if (!Number.isSafeInteger(value) || value < (key === "modelCalls" ? 0 : 1)) throw new Error("Invalid budget for " + key);
  return budgets;
}

export function newRunId(): string {
  return `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 6)}`;
}
