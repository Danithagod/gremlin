/**
 * The findings pipeline (PRD 12): cluster signals, triage with the Brain, deduplicate,
 * generate reproduction scripts, verify them, rank, and write readable steps.
 */

import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Category, Finding, Severity, Signal } from "@gremlin/core";
import { RunStore } from "@gremlin/core";
import { triageTask, writeStepsTask, type Brain } from "@gremlin/brain";
import { clusterSignals, dedupeKeyFor, type SignalCluster } from "./cluster.js";
import { generateReproScript, generateSoakRepro } from "./repro.js";
import type { StateGraph } from "./graph.js";
import type { StepLog } from "./steps.js";
import type { Loop } from "./soak.js";

export interface PipelineOptions {
  store: RunStore;
  brain: Brain;
  graph: StateGraph;
  steps: StepLog;
  startUrl: string;
  /** Every signal the run has raised so far */
  signals: Signal[];
  /** Loops that soak mode repeated, so degradation findings can generate a script */
  soakLoops?: Loop[];
  /** Skip verification to save time (used by --no-verify or tests) */
  verify: (specPath: string) => Promise<{ attempts: number; reproduced: number }>;
  emit(event: Record<string, unknown> & { type: string }): void;
  log(message: string): void;
  /** Weight floor below which a cluster skips the model (PRD 12.2) */
  triageFloor?: number;
}

const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };

export async function runFindingsPipeline(opts: PipelineOptions): Promise<Finding[]> {
  const { store, brain, graph, steps } = opts;
  const byId = new Map(opts.signals.map((s) => [s.id, s]));
  const allSignals = steps
    .all()
    .flatMap((step) => step.signalIds.map((id) => byId.get(id)))
    .filter((s): s is Signal => Boolean(s));

  const clusters = clusterSignals(allSignals);
  opts.log(`Triage: ${allSignals.length} signals in ${clusters.length} clusters`);

  const findings: Finding[] = [];
  const seenDedupe = new Map<string, Finding>();

  for (const cluster of clusters) {
    if (cluster.weight < (opts.triageFloor ?? 0.3)) {
      findings.push(fallbackFinding(cluster, graph, steps));
      continue;
    }

    const trail = trailFor(cluster, graph, steps);
    const offending = cluster.signals[0]!;
    const offendingStep = steps.get(offending.stepId);
    const pageSummary = offendingStep ? (graph.node(offendingStep.surfaceId)?.summary ?? "") : "";
    const task = triageTask({
      signals: cluster.signals.map((s) => ({ detector: s.detector, message: s.message, weight: s.weight })),
      stepTrail: trail,
      pageSummary,
    });
    const result = await brain.run(task);
    if (!result.value.isBug) {
      opts.log(`Triage: not a bug — ${result.value.title}`);
      continue;
    }

    const findingId = `GR-${String(findings.length + 1).padStart(3, "0")}`;
    const dedupeKey = dedupeKeyFor(result.value.category, result.value.title, cluster.primaryDetector);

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
      stepIds: cluster.stepIds,
      signalIds: cluster.signals.map((s) => s.id),
      detectors: [...new Set(cluster.signals.map((s) => s.detector))],
      evidence: [],
      repro: null,
      dedupeKey,
    };

    // Deduplicate (PRD 12.3): keep the first, merge step ids.
    const duplicate = seenDedupe.get(dedupeKey);
    if (duplicate) {
      duplicate.stepIds.push(...finding.stepIds);
      duplicate.signalIds.push(...finding.signalIds);
      opts.log(`Triage: merged "${finding.title}" into ${duplicate.id}`);
      continue;
    }

    // Reproduction script from the executed trail that led to the signals (PRD 12.4):
    // surface-to-surface graph paths miss state-building actions like "add to cart",
    // so the repro replays exactly what the gremlin did since its last reset.
    if (offending.detector.startsWith("soak.")) {
      const loopId = (offending.data as { loop?: string } | null)?.loop;
      const loop = opts.soakLoops?.find((l) => l.id === loopId);
      const metric = (offending.data as { metric?: string } | null)?.metric ?? "domNodes";
      const grew = Number((offending.data as { grewPercent?: number } | null)?.grewPercent ?? 0);
      if (loop) {
        const pathEdges = graph.pathTo(loop.surfaceId) ?? [];
        const spec = generateSoakRepro({
          findingId,
          title: finding.title,
          startUrl: opts.startUrl,
          pathActions: pathEdges.filter((e) => e.action).map((e) => ({ kind: e.action!.kind, payload: e.action!.payload })),
          loopActions: (loop.actions as { kind: string; payload: unknown }[]).map((a) => ({ kind: a.kind, payload: a.payload })),
          repetitions: 30,
          metric,
          grewPercent: grew,
        });
        const rel = path.join("findings", findingId, "repro.spec.ts");
        store.writeText(rel, spec);
        finding.repro = { scriptPath: rel, attempts: 0, reproduced: 0 };
        finding.evidence.push({ kind: "script", path: rel });
      }
    } else if (offendingStep) {
      const chain = steps.trailTo(offendingStep.stepId);
      const spec = generateReproScript({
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
    }

    // Evidence: screenshots from the steps behind the finding.
    for (const stepId of finding.stepIds.slice(0, 3)) {
      finding.evidence.push({ kind: "screenshot", path: path.join("steps", stepId, "after.png") });
    }

    findings.push(finding);
    seenDedupe.set(dedupeKey, finding);
    opts.emit({ type: "finding.created", finding: snapshot(finding) });
  }

  // Verify (PRD 12.5): three fresh contexts per finding.
  for (const finding of findings) {
    if (!finding.repro) continue;
    const abs = path.join(store.root, finding.repro.scriptPath);
    if (!fs.existsSync(abs)) continue;
    opts.emit({ type: "phase.changed", phase: "verify" });
    const result = await opts.verify(abs);
    finding.repro.attempts = result.attempts;
    finding.repro.reproduced = result.reproduced;
    finding.status =
      result.attempts === 0
        ? "candidate"
        : result.reproduced >= result.attempts
          ? "confirmed"
          : result.reproduced > 0
            ? "flaky"
            : "not-reproduced";
    if (finding.status === "not-reproduced") finding.confidence = Math.max(0, finding.confidence / 2);
    opts.log(`Verify ${finding.id}: reproduced ${result.reproduced} of ${result.attempts} → ${finding.status}`);
    opts.emit({ type: "finding.updated", finding: snapshot(finding) });
  }

  // Readable steps for confirmed or flaky findings (PRD 12.7).
  for (const finding of findings) {
    if (finding.status !== "confirmed" && finding.status !== "flaky") continue;
    const result = await brain.run(writeStepsTask(finding.steps));
    finding.steps = result.value.steps;
    opts.emit({ type: "finding.updated", finding: snapshot(finding) });
  }

  findings.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      statusRank(a.status) - statusRank(b.status) ||
      b.confidence - a.confidence,
  );
  return findings;
}

function statusRank(status: Finding["status"]): number {
  return status === "confirmed" ? 0 : status === "flaky" ? 1 : status === "candidate" ? 2 : 3;
}

function trailFor(cluster: SignalCluster, graph: StateGraph, steps: StepLog): string[] {
  const step = steps.get(cluster.signals[0]?.stepId ?? "");
  if (!step) return [];
  const path = graph.pathTo(step.surfaceId) ?? [];
  const labels = path.map((e) => e.actionLabel);
  labels.push(step.action.label);
  return labels;
}

function fallbackFinding(cluster: SignalCluster, graph: StateGraph, steps: StepLog): Finding {
  const first = cluster.signals[0]!;
  return {
    id: `GR-${randomUUID().slice(0, 3)}`,
    title: first.message.slice(0, 100),
    category: first.category,
    severity: first.weight >= 0.8 ? "high" : "low",
    confidence: first.weight,
    status: "candidate",
    expected: "The action completes without that signal.",
    actual: first.message,
    steps: trailFor(cluster, graph, steps),
    stepIds: cluster.stepIds,
    signalIds: cluster.signals.map((s) => s.id),
    detectors: [...new Set(cluster.signals.map((s) => s.detector))],
    evidence: [],
    repro: null,
    dedupeKey: cluster.key,
  };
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
