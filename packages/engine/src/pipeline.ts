/**
 * The findings pipeline (PRD 12): cluster signals, triage with the Brain, deduplicate,
 * generate reproduction scripts, verify them, rank, and write readable steps.
 */

import fs from "node:fs";
import path from "node:path";
import { ignoreRules, reviews } from "./review.js";
import type { Category, Finding, Severity, Signal, ReproScripts } from "@gremlin/core";
import { RunStore } from "@gremlin/core";
import { adjudicateTask, triageTask, writeStepsTask, type Brain } from "@gremlin/brain";
import type { PropertyChecker } from "./checker.js";
import { clusterSignals, dedupeKeyFor, type SignalCluster } from "./cluster.js";

import type { StateGraph } from "./graph.js";
import type { StepLog, StepRecord } from "./steps.js";
import type { Loop } from "./soak.js";

export interface PipelineOptions {
  store: RunStore;
  scripts?: ReproScripts;
  deadlineAt?: number;
  stopped?: () => boolean;
  brain: Brain;
  graph: StateGraph;
  steps: StepLog;
  startUrl: string;
  /** Every signal the run has raised so far */
  signals: Signal[];
  /** Loops that soak mode repeated, so degradation findings can generate a script */
  soakLoops?: Loop[];
  /** Skip verification to save time (used by --no-verify or tests) */
  verify: (specPath: string) => Promise<{ attempts: number; reproduced: number; output?: string }>;
  emit(event: Record<string, unknown> & { type: string }): void;
  log(message: string): void;
  /** Weight floor below which a cluster skips the model (PRD 12.2) */
  triageFloor?: number;
  /** The run's properties, for adjudicating property violations (PRD v2 §10A.7) */
  checker?: PropertyChecker;
  /** What the team said when they checked the plan; triage reads it (decision, 19 Dec 2026) */
  teamNotes?: string;
}

/** Full snapshot of a step from the evidence folder, capped for the model. */
function stepState(root: string, stepId: string, name: "state.txt" | "state-before.txt"): string | undefined {
  try {
    const text = fs.readFileSync(path.join(root, "steps", stepId, name), "utf8");
    return text.length > 5000 ? `${text.slice(0, text.lastIndexOf("\n", 5000))}\n(... truncated)` : text;
  } catch {
    return undefined;
  }
}

const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };

/**
 * Time to hold back for triage and replays (decision, 19 Dec 2026): a base plus a few seconds per
 * group of signals found so far, never less than the last 22% of the run (PRD 9.10) nor more
 * than 40%. Measured on buggy-shop (19 Dec): 20 replays in 46 to 65 s with three lanes. At 15 s
 * plus 3.5 s a group, 26 groups held back 106 s and left soak 7 s; groups merge into fewer
 * findings, so each counts for less.
 */
export function verifyReserveMs(signals: Signal[], budgetMs: number): number {
  const groups = clusterSignals(signals).filter((c) => c.weight >= 0.3).length;
  return Math.round(Math.min(0.4 * budgetMs, Math.max(0.22 * budgetMs, 10_000 + 2_500 * groups)));
}

export async function runFindingsPipeline(opts: PipelineOptions): Promise<Finding[]> {
  const { store, brain, graph, steps } = opts;
  const byId = new Map(opts.signals.map((s) => [s.id, s]));
  const stepSignals = steps
    .all()
    .flatMap((step) => step.signalIds.map((id) => byId.get(id)))
    .filter((s): s is Signal => Boolean(s));
  // Not every real signal is attached to a step's observation: soak signals belong to a
  // loop, chaos history-abuse and mission-stuck raise their own signals. Include every
  // raised signal that no StepRecord references, or those findings vanish before triage.
  const referenced = new Set(stepSignals.map((s) => s.id));
  const looseSignals = opts.signals.filter((s) => !referenced.has(s.id));
  const allSignals = [...stepSignals, ...looseSignals];

  const rules = ignoreRules(store.baseDir);
  const history = reviews(store.baseDir, new URL(opts.startUrl).origin);
  const expired = () => Date.now() >= (opts.deadlineAt ?? Infinity);
  const clusters = clusterSignals(allSignals.filter(s => !rules.messages.some(m => s.message.includes(m))));
  opts.log(`Triage: ${allSignals.length} signals in ${clusters.length} clusters`);
  // Triage stops in time to leave the replays theirs (about 3.5 s per cluster, at most 70% of
  // what is left); a cluster triaged after that takes the code-only reading.
  const replayShare = opts.deadlineAt ? Math.min(0.7 * (opts.deadlineAt - Date.now()), 10_000 + 3_500 * clusters.length) : 0;
  const triageExpired = () => Date.now() >= (opts.deadlineAt ?? Infinity) - replayShare;

  const findings: Finding[] = [];
  const seenDedupe = new Map<string, Finding>();
  const devOnly = new Set<string>();
  // Scripts that replay the steps but have nothing to assert: running them proves nothing.
  const unchecked = new Set<string>();
  /** Findings whose short replay relied on state the run had built: the replay that rebuilds it */
  const stateReplays = new Map<string, { rel: string; steps: number }>();
  /** Whether a finding's replay sends writes (any of its steps wrote during the run) */
  const replayWrites = new Map<string, boolean>();
  const signatures = new Map<string, string>();

  type TriageOut = {
    value: {
      isBug: boolean;
      confidence: number;
      severity: Severity;
      category: string;
      title: string;
      expected: string;
      actual: string;
      dedupeKey: string;
    };
  };
  const triageFloor = opts.triageFloor ?? 0.3;
  const statefulDetectors = new Set(["form.accepts-invalid", "form.duplicate-submit", "nav.back-broken"]);
  const prepared = new Map<
    SignalCluster,
    {
      offending: Signal;
      offendingStep: ReturnType<StepLog["get"]>;
      trail: string[];
      task: ReturnType<typeof triageTask>;
    }
  >();
  for (const cluster of clusters) {

    // Prefer a chaos/mission step for stateful detectors: its trail rebuilds the cart or
    // form state that a bare explore replay lacks.
    const offending =
      cluster.signals.find((s) => s.detector === "agent.flagged") ??
      cluster.signals.find((s) => statefulDetectors.has(s.detector) && !s.stepId.startsWith("st_")) ??
      cluster.signals.find(s => s.detector === "perf.slow-interaction") ??
      // Among the heaviest, the one with the shortest trail: fewer steps replay more reliably
      // (a dialog opened from the full list, not from a search that filters the list).
      cluster.signals.reduce((best, s) =>
        s.weight > best.weight + 0.01 ||
        (Math.abs(s.weight - best.weight) <= 0.01 && steps.trailTo(s.stepId).length < steps.trailTo(best.stepId).length)
          ? s : best);
    const offendingStep = steps.get(offending.stepId);
    const soakLoopId = (offending.data as { loop?: string } | null)?.loop;
    const soakLoopForTrail = offending.detector.startsWith("soak.")
      ? opts.soakLoops?.find((l) => l.id === soakLoopId)
      : undefined;
    const trail = soakLoopForTrail
      ? [
          ...(graph.pathTo(soakLoopForTrail.surfaceId) ?? []).map((e) => e.actionLabel),
          ...soakLoopForTrail.edges.map((e) => e.actionLabel),
        ]
      : offendingStep ? reproChain(offendingStep, graph, steps).map(s => s.action.label) : [];
    const pageSummary = offendingStep ? (graph.node(offendingStep.surfaceId)?.summary ?? "") : "";
    const task = triageTask({
      signals: cluster.signals.map((s) => ({ detector: s.detector, message: s.message, weight: s.weight })),
      stepTrail: trail,
      pageSummary,
      examples: history.filter(v => v.detectors?.includes(offending.detector) && v.brainJudgment)
        .slice(-5).map(v => ({detector: offending.detector, title: v.brainJudgment!.title, decision: v.decision})),
      ...(opts.teamNotes ? { teamNotes: opts.teamNotes } : {}),
    });
    prepared.set(cluster, { offending, offendingStep, trail, task });
  }

  // Property violations go to adjudicate instead of triage (PRD v2 §10A.7 step 2). A
  // wrong-property answer retires the property and drops the cluster.
  const adjudicate = async (offending: Signal, cluster: SignalCluster): Promise<TriageOut> => {
    const d = (offending.data ?? {}) as { propertyId?: string; claim?: string; kind?: string; post?: string; values?: { expr: string; value: unknown }[]; actionLabel?: string; target?: string | null };
    const id = d.propertyId ?? "";
    const task = adjudicateTask({
      claim: d.claim ?? offending.message,
      kind: d.kind ?? "invariant",
      property: d.post ?? "",
      actionLabel: d.actionLabel,
      target: d.target ?? undefined,
      values: d.values ?? [],
      before: d.kind === "invariant" ? undefined : stepState(store.root, offending.stepId, "state-before.txt"),
      after: stepState(store.root, offending.stepId, "state.txt") ?? "",
      heldBefore: opts.checker?.heldBefore(id) ?? false,
    });
    const r = triageExpired() ? { value: task.fallback() } : await brain.run(task);
    const v = r.value;
    // A declared claim is the developer's specification: it is never retired. When the
    // model thinks the claim is wrong, the claim and the app still disagree, and the
    // developer is the one to say which is out of date.
    const declared = opts.checker?.all().find((p) => p.id === id)?.source === "declared";
    if (v.verdict === "wrong-property" && !declared) {
      opts.checker?.retire(id, `wrong: ${v.reason}`);
      opts.log(`Adjudicate: property ${id} judged wrong — ${v.reason}`);
    }
    if (declared) {
      const claim = d.claim ?? offending.message;
      const seen = (d.values ?? []).slice(0, 4).map((x) => `${x.expr} = ${JSON.stringify(x.value)}`.slice(0, 80)).join("; ");
      return {
        value: {
          isBug: true,
          confidence: v.verdict === "app-bug" ? 0.85 : 0.6,
          severity: v.verdict === "app-bug" ? v.severity : "medium",
          category: "functional",
          title: v.verdict === "app-bug" ? v.title : `Declared claim does not hold: ${claim}`.slice(0, 140),
          expected: claim,
          actual: v.verdict === "app-bug"
            ? v.actual
            : `The app disagrees with this declared claim (${seen || "see the values"}). Either the app or the claim is out of date. Gremlin's note: ${v.reason}`.slice(0, 600),
          dedupeKey: `spec|${claim.toLowerCase().replace(/\s+/g, " ").trim()}|${cluster.primaryDetector}`,
        },
      };
    }
    return {
      value: {
        isBug: v.verdict === "app-bug",
        confidence: 0.8,
        severity: v.severity,
        category: "functional",
        title: v.title,
        expected: v.expected,
        actual: v.actual,
        // PRD v2 §10A.7 step 5: the property's claim plus its screen.
        dedupeKey: `spec|${(d.claim ?? "").toLowerCase().replace(/\s+/g, " ").trim()}|${cluster.primaryDetector}`,
      },
    };
  };

  // Triage several clusters at once; results are still applied in cluster order so ids
  // and logs stay deterministic.
  const triaged = new Map<SignalCluster, TriageOut>();
  const pending = [...prepared.entries()];
  let triageCursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(3, pending.length) }, async () => {
      for (;;) {
        const idx = triageCursor++;
        if (idx >= pending.length) return;
        const [cluster, item] = pending[idx]!;
        if (item.offending.detector.startsWith("spec.")) {
          triaged.set(cluster, await adjudicate(item.offending, cluster));
          continue;
        }
        if (item.offending.detector === "agent.flagged") {
          // The agent made the claim and gave a check; reproduction decides, not triage.
          const d = item.offending.data as { title: string; expected: string; actual: string; severity?: Severity };
          triaged.set(cluster, {
            value: {
              isBug: true, confidence: 0.9, severity: d.severity ?? "medium", category: "functional",
              title: d.title, expected: d.expected, actual: d.actual,
              dedupeKey: `agent|${d.title.toLowerCase().replace(/\s+/g, " ").trim()}`,
            },
          });
          continue;
        }
        const cheap = cluster.weight < triageFloor;
        const result = cheap || triageExpired() ? { value: item.task.fallback() } : await brain.run(item.task);
        // PRD v2 12.2: a cluster below the weight floor skips the model and is kept only
        // if the code-only rule judges it actionable; it is never made a bug unjudged.
        if (cheap) result.value.severity = "low";
        triaged.set(cluster, result);
      }
    }),
  );

  for (const cluster of clusters) {
    const item = prepared.get(cluster)!;
    const { offending, offendingStep, trail } = item;
    const result = triaged.get(cluster)!;
    if (!result.value.isBug) {
      opts.log(`Triage: not a bug — ${result.value.title}`);
      continue;
    }

    const findingId = `GR-${String(findings.length + 1).padStart(3, "0")}`;
    const dedupeKey = offending.detector.startsWith("spec.") || offending.detector === "agent.flagged"
      ? result.value.dedupeKey
      : dedupeKeyFor(result.value.category, result.value.title, cluster.primaryDetector);

    if (rules.keys.includes(dedupeKey)) continue;
    const finding: Finding = {
      id: findingId,
      title: result.value.title,
      category: result.value.category as Category,
      severity: result.value.severity,
      confidence: result.value.confidence,
      status: "candidate",
      expected: result.value.expected,
      actual: result.value.actual,
      steps: trail,
      stepIds: [...new Set([offending.stepId, ...cluster.stepIds].filter(Boolean))],
      signalIds: cluster.signals.map((s) => s.id),
      detectors: [...new Set(cluster.signals.map((s) => s.detector))],
      evidence: [],
      repro: null,
      dedupeKey,
    };

    // Deduplicate (PRD 12.3): keep the first, merge step ids. Several claims broken by the
    // same step are one event: merge property findings that share their offending step.
    // Property findings with the same screen, kind and triggering control (any value typed,
    // any row) are one bug seen from several claims or steps.
    // A declared claim keeps its own finding: it is not merged into the model's claims.
    const isDeclared = (offending.data as { property?: { source?: string } } | null)?.property?.source === "declared";
    const signature = offending.detector.startsWith("spec.") && !isDeclared ? propertySignature(offending) : null;
    const duplicate = seenDedupe.get(dedupeKey) ?? (signature
      ? findings.find((f) => (f.stepIds[0] === offending.stepId && f.detectors.some((d) => d.startsWith("spec."))) || signatures.get(f.id) === signature)
      : undefined);
    if (duplicate) {
      duplicate.stepIds.push(...finding.stepIds);
      duplicate.signalIds.push(...finding.signalIds);
      opts.log(`Triage: merged "${finding.title}" into ${duplicate.id}`);
      continue;
    }

    // Reproduction script from the executed trail that led to the signals (PRD 12.4):
    // surface-to-surface graph paths miss the clicks that built server state, so the
    // repro replays exactly what the gremlin did since its last reset.
    const loopInfo = offending.data as {surfaceId?:string} | null;
    const route = (offending.data as {route?:string}|null)?.route ?? graph.node(offendingStep?.surfaceId ?? loopInfo?.surfaceId ?? "")?.url ?? opts.startUrl;
    const check = { detector: offending.detector, action: offendingStep?.action.label ?? "", trail,
      message: offending.message, data: offending.data, route };
    if (opts.scripts && offending.detector.startsWith("soak.")) {
      const loopId = (offending.data as { loop?: string } | null)?.loop;
      const loop = opts.soakLoops?.find((l) => l.id === loopId);
      const metric = (offending.data as { metric?: string } | null)?.metric ?? "domNodes";
      const grew = Number((offending.data as { grewPercent?: number } | null)?.grewPercent ?? 0);
      if (loop) {
        const pathEdges = graph.pathTo(loop.surfaceId) ?? [];
        const spec = opts.scripts.generateSoakRepro({
          findingId,
          title: finding.title,
          startUrl: opts.startUrl,
          pathActions: pathEdges.filter((e) => e.action).map((e) => ({ kind: e.action!.kind, payload: e.action!.payload })),
          loopActions: (loop.actions as { kind: string; payload: unknown }[]).map((a) => ({ kind: a.kind, payload: a.payload })),
          repetitions: 12,
          metric,
          grewPercent: grew,
        });
        const rel = path.join("findings", findingId, "repro.spec.ts");
        store.writeText(rel, spec);
        finding.repro = { scriptPath: rel, attempts: 0, reproduced: 0 };
        finding.evidence.push({ kind: "script", path: rel });
      }
    } else if (opts.scripts && offendingStep) {
      // A property reads the whole screen, so its script replays the exact recorded trail:
      // a shortened path can reach the same screen in a different state.
      const exact = offending.detector.startsWith("spec.") || offending.detector === "agent.flagged";
      const chain = exact ? steps.trailTo(offendingStep.stepId) : reproChain(offendingStep, graph, steps);
      const spec = opts.scripts.generateReproScript({
        findingId,
        title: finding.title,
        startUrl: opts.startUrl,
        steps: chain,
        signal: offending,
        offendingStepIndex: chain.length - 1,
      });
      const rel = path.join("findings", findingId, "repro.spec.ts");
      store.writeText(rel, spec);
      finding.repro = { scriptPath: rel, attempts: 0, reproduced: 0 };
      finding.evidence.push({ kind: "script", path: rel });
      if (/^\s*test\.skip\(true,/m.test(spec)) unchecked.add(findingId);
      replayWrites.set(findingId, chain.some(wrote));
      // The replay that rebuilds the state the run had built on the way, kept for when the
      // short one cannot reproduce it (decision, 19 Dec 2026).
      const rebuilt = exact ? null : stateChain(offendingStep, graph, steps);
      if (rebuilt) {
        const stateRel = path.join("findings", findingId, "repro-state.spec.ts");
        store.writeText(stateRel, opts.scripts.generateReproScript({
          findingId, title: finding.title, startUrl: opts.startUrl, steps: rebuilt, signal: offending, offendingStepIndex: rebuilt.length - 1,
        }));
        // The lane follows the short replay: the rebuilt one runs only after it fails, rarely.
        stateReplays.set(findingId, { rel: stateRel, steps: rebuilt.length });
      }
    }

    if (finding.repro) finding.repro.check = check;
    const source = finding.stepIds[0];
    if (source) for (const name of ["console.txt", "network.json"]) {
      const file = path.join(store.root, "steps", source, name);
      if (!fs.existsSync(file)) continue;
      const rel = path.join("findings", findingId, name);
      store.writeText(rel, fs.readFileSync(file, "utf8"));
      finding.evidence.push({kind: name === "console.txt" ? "log" : "network", path: rel});
    }
    // Evidence: screenshots from the steps behind the finding.
    for (const stepId of finding.stepIds.slice(0, 3)) {
      if (!fs.existsSync(path.join(store.root, "steps", stepId, "after.png"))) continue;
      finding.evidence.push({ kind: "screenshot", path: path.join("steps", stepId, "after.png") });
    }

    findings.push(finding);
    // Timings from a dev server are provisional: low severity, and not replayed, so they never
    // show as confirmed. A production build is where they can be checked.
    if (cluster.signals.every((s) => s.detector.startsWith("perf.")) && cluster.signals.some((s) => (s.data as { devServer?: string } | null)?.devServer)) {
      finding.severity = "low";
      finding.actual = `${finding.actual} Measured on a dev server: re-check on a production build.`;
      devOnly.add(finding.id);
    }
    seenDedupe.set(dedupeKey, finding);
    if (signature) signatures.set(finding.id, signature);
    opts.emit({ type: "finding.created", finding: snapshot(finding) });
  }

  // Verify (PRD 12.5): three fresh contexts per finding. Three findings at a time so a
  // cold-cache run (more model latency before triage) still verifies inside the deadline.
  const toVerify = findings.filter(
    (f) => f.repro && !devOnly.has(f.id) && !unchecked.has(f.id) && fs.existsSync(path.join(store.root, f.repro.scriptPath)),
  );
  if (unchecked.size) opts.log(`Verify: ${[...unchecked].join(", ")} replay the steps but have no automated check, so they stay candidates`);
  // Findings whose trail wrote to the server are verified one at a time: replays running in
  // parallel against shared server state (a global cart, stock, counters) corrupt each
  // other's state and turn real findings into "flaky" ones. The rest run three at a time.
  // Any write sent counts, whatever it was answered: a submit refused during the run (an empty
  // cart) can succeed in a replay and empty the cart another replay is about to order from
  // (seen live, 18 Dec: two real findings lost that way).
  // What counts is what the replay runs (decision, 19 Dec 2026): a one-click replay of a footer
  // link waited behind cart replays because the run had filled a cart on its way there.
  const wroteToServer = (f: Finding) =>
    replayWrites.get(f.id) ?? f.stepIds.slice(0, 1).some((id) => steps.trailTo(id).some((s) => s.writes.length > 0));
  // Strongest first (PRD 9.10): when time runs out, the findings left unverified are the weakest.
  toVerify.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.confidence - a.confidence);
  const serial = toVerify.filter(wroteToServer);
  const parallel = toVerify.filter((f) => !wroteToServer(f));
  if (toVerify.length) opts.emit({ type: "phase.changed", phase: "verify" });
  // Replay progress for the Studio: which finding is replaying, and how many are done.
  let replaysDone = 0;
  const replaying = new Set<string>();
  const progress = () => opts.emit({ type: "verify.progress", done: replaysDone, total: toVerify.length, replaying: [...replaying] });
  if (toVerify.length) progress();
  const tried = new Set<string>();
  const retries: Finding[] = [];
  const statusOf = (r: { attempts: number; reproduced: number }): Finding["status"] =>
    r.attempts !== 3 ? "candidate" : r.reproduced >= r.attempts ? "confirmed" : r.reproduced > 0 ? "flaky" : "not-reproduced";
  const lane = (queue: Finding[], width: number) => {
    let cursor = 0;
    return Array.from({ length: Math.min(width, queue.length) }, async () => {
      for (;;) {
        const idx = cursor++;
        if (idx >= queue.length || expired() || opts.stopped?.()) return;
        const finding = queue[idx]!;
        tried.add(finding.id);
        const abs = path.join(store.root, finding.repro!.scriptPath);
        opts.log("Verifying " + finding.id + " in three fresh browser contexts");
        replaying.add(finding.id);
        progress();
        const result = await opts.verify(abs);
        replaying.delete(finding.id);
        replaysDone++;
        const status = statusOf(result);
        opts.log(
          result.attempts === 0 && result.output
            ? `Verify ${finding.id}: the replay did not run (${result.output}) → ${status}`
            : `Verify ${finding.id}: reproduced ${result.reproduced} of ${result.attempts} → ${status}`,
        );
        // The short replay may have relied on state the run had built (a filled cart): the
        // replay that rebuilds it runs once every first replay has had its turn.
        if (stateReplays.has(finding.id) && (status === "not-reproduced" || status === "candidate")) retries.push(finding);
        finding.repro!.attempts = result.attempts;
        finding.repro!.reproduced = result.reproduced;
        finding.status = status;
        if (finding.status === "not-reproduced") finding.confidence = Math.max(0, finding.confidence / 2);
        opts.emit({ type: "finding.updated", finding: snapshot(finding) });
        progress();
      }
    });
  };
  await Promise.all([...lane(serial, 1), ...lane(parallel, 2)]);
  // Then, one at a time (they write to the server), the replays that rebuild a screen's state.
  for (const finding of retries) {
    if (expired() || opts.stopped?.()) break;
    const state = stateReplays.get(finding.id)!;
    opts.log(`Verify ${finding.id}: replaying again with the steps that built the screen's state (${state.steps} steps)`);
    const again = await opts.verify(path.join(store.root, state.rel));
    const better = statusOf(again);
    opts.log(`Verify ${finding.id}: with the state rebuilt, reproduced ${again.reproduced} of ${again.attempts} → ${better}`);
    if (again.reproduced > finding.repro!.reproduced) {
      finding.repro!.attempts = again.attempts;
      finding.repro!.reproduced = again.reproduced;
      finding.status = better;
      if (finding.status !== "not-reproduced") finding.confidence = Math.min(1, finding.confidence * 2);
      const old = finding.repro!.scriptPath;
      finding.repro!.scriptPath = state.rel;
      for (const e of finding.evidence) if (e.kind === "script" && e.path === old) e.path = state.rel;
      opts.emit({ type: "finding.updated", finding: snapshot(finding) });
    }
  }
  // Say which were never replayed, so a person or agent can check them by hand.
  const unverified = toVerify.filter((f) => !tried.has(f.id));
  if (unverified.length) {
    opts.log(`Verify: the time ran out before ${unverified.map((f) => f.id).join(", ")}; they stay candidates. Check one with: gremlin replay ${unverified[0]!.id}`);
  }

  // Readable steps for confirmed or flaky findings (PRD 12.7), three at a time.
  const toWrite = findings.filter((f) => f.status === "confirmed" || f.status === "flaky");
  let writeCursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(3, toWrite.length) }, async () => {
      for (;;) {
        const idx = writeCursor++;
        if (idx >= toWrite.length || expired() || opts.stopped?.()) return;
        const finding = toWrite[idx]!;
        const result = await brain.run(writeStepsTask(finding.steps));
        finding.steps = result.value.steps;
        opts.emit({ type: "finding.updated", finding: snapshot(finding) });
      }
    }),
  );

  findings.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      statusRank(a.status) - statusRank(b.status) ||
      b.confidence - a.confidence,
  );
  return findings;
}

/** Screen + property kind + triggering control, with typed values and row names removed. */
export function propertySignature(signal: Signal): string {
  const d = (signal.data ?? {}) as { kind?: string; url?: string; actionLabel?: string; property?: { scopePath?: string } };
  const control = String(d.actionLabel ?? "")
    .replace(/ with .*$| = .*$/, "")
    .replace(/"[^"]*\bof\b[^"]*"/i, '"(row)"')
    .replace(/\d+/g, "#")
    .toLowerCase();
  return `${d.property?.scopePath ?? d.url ?? ""}|${d.kind ?? ""}|${control}`;
}

function statusRank(status: Finding["status"]): number {
  return status === "confirmed" ? 0 : status === "flaky" ? 1 : status === "candidate" ? 2 : 3;
}

/**
 * The replayable chain for a repro. Explore steps use the shortest graph path to the
 * offending screen when it is shorter than the raw trail: exploring one screen for many
 * steps leaves dozens of unrelated actions in the trail, which made repro scripts slow
 * and flaky. Mission/chaos steps keep their recorded trail because it rebuilds state.
 */
export function reproChain(offendingStep: StepRecord, graph: StateGraph, steps: StepLog): StepRecord[] {
  return shortestChain(offendingStep, graph, steps);
}

/**
 * The replay that rebuilds the state the run had, or null when the short replay already does.
 * Tried only when the short one does not reproduce: made the first choice, it turned a one-click
 * footer link on the checkout page into eight steps through a cart (eval, 19 Dec).
 */
export function stateChain(offendingStep: StepRecord, graph: StateGraph, steps: StepLog): StepRecord[] | null {
  const short = shortestChain(offendingStep, graph, steps);
  const rebuilt = withState(short, offendingStep, steps);
  return rebuilt.length === short.length && rebuilt.every((s, i) => s.stepId === short[i]!.stepId) ? null : rebuilt;
}

const wrote = (s: StepRecord) => (s.writes?.length ?? 0) > 0;

/**
 * A replay rebuilds the state the run had (decision, 19 Dec 2026). A chain that writes nothing to
 * the server, to a screen first reached by a trail that did (adding to a cart), relied on state an
 * earlier step had left: coverage reached the filled cart in one click because explore had added
 * an item, and the replay, run after a checkout had emptied the cart, found no coupon button
 * (buggy-shop, 19 Dec: B03 lost in three runs of three). Such a chain replays the first trail to
 * the screen instead, then the inputs the chain made on it, then the offending step.
 */
function withState(chain: StepRecord[], offendingStep: StepRecord, steps: StepLog): StepRecord[] {
  const lead = chain.filter((s) => s.stepId !== offendingStep.stepId);
  if (lead.some(wrote)) return chain;
  const first = steps.all().find((s) => s.afterSurfaceId === offendingStep.surfaceId && s.stepId !== offendingStep.stepId);
  if (!first) return chain;
  const firstTrail = steps.trailTo(first.stepId);
  if (!firstTrail.some(wrote)) return chain;
  const inputs = lead.filter(
    (s) => s.surfaceId === offendingStep.surfaceId && s.afterSurfaceId === offendingStep.surfaceId && (s.action.kind === "fill" || s.action.kind === "select"),
  );
  return [...firstTrail, ...inputs, offendingStep];
}

function shortestChain(offendingStep: StepRecord, graph: StateGraph, steps: StepLog): StepRecord[] {
  const trail = steps.trailTo(offendingStep.stepId);
  if (!offendingStep.stepId.startsWith("st_")) return trail;
  const path = graph.pathTo(offendingStep.surfaceId);
  if (!path || !path.every((e) => e.action)) {
    // Explore reached this screen relying on leftover state (e.g. a cart item) and no
    // graph path rebuilds it. If a mission visited a screen with the same URL, replay the
    // mission's state-building trail before the offending action.
    const url = graph.node(offendingStep.surfaceId)?.url;
    const missionStep = url
      ? steps
          .all()
          .filter((s) => s.stepId.startsWith("ms_") && graph.node(s.afterSurfaceId)?.url === url)
          .pop()
      : undefined;
    if (missionStep) {
      const missionTrail = steps.trailTo(missionStep.stepId);
      if (missionTrail.length) return [...missionTrail, offendingStep];
    }
    return trail;
  }
  const lead = path.filter((e) => e.action && e.action.id !== offendingStep.action.id);
  // Fills and selects on the offending screen leave its fingerprint unchanged, so the
  // shortest graph path to the screen omits them. Replay the recorded ones from the same
  // trail, or state-dependent findings (e.g. a price filter that only blocks when a value
  // is set) would be verified without the state that produced them.
  const leadIds = new Set(lead.map((e) => e.action!.id));
  // Only inputs that left the screen as it was: a search that filtered the list led to another
  // screen, and replaying it puts the offending control out of reach (B11, 19 Dec: "lamp" left
  // one card, then the replay clicked the 13th "View details").
  const inputs = trail.filter(
    (s) =>
      s.stepId !== offendingStep.stepId &&
      s.surfaceId === offendingStep.surfaceId &&
      s.afterSurfaceId === offendingStep.surfaceId &&
      (s.action.kind === "fill" || s.action.kind === "select") &&
      !leadIds.has(s.action.id),
  );
  if (lead.length + 1 + inputs.length >= trail.length) return trail;
  const synthetic: StepRecord[] = lead.map((e) => ({
    stepId: e.stepId,
    surfaceId: e.from,
    afterSurfaceId: e.to,
    action: e.action!,
    durationMs: 0,
    settleMs: 0,
    writes: [],
    interactionMs: null,
    signalIds: [],
    at: 0,
  }));
  return [...synthetic, ...inputs, offendingStep];
}

function snapshot(f: Finding) {
  // Send the whole finding: the Studio needs evidence and repro to render it.
  return {
    id: f.id,
    title: f.title,
    category: f.category,
    severity: f.severity,
    confidence: f.confidence,
    status: f.status,
    expected: f.expected,
    actual: f.actual,
    steps: f.steps,
    stepIds: f.stepIds,
    signalIds: f.signalIds,
    dedupeKey: f.dedupeKey,
    detectors: f.detectors,
    evidence: f.evidence,
    repro: f.repro,
    verdict: f.verdict ? { decision: f.verdict.decision, note: f.verdict.note, at: f.verdict.at } : undefined,
  };
}
