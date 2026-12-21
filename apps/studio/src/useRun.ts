import { useCallback, useRef, useSyncExternalStore } from "react";
import type { BudgetView, DesignIssueView, DesignSystemView, MetricSample, FindingView, PlanResultView, PlanView, SignalView, StepView, SurfaceView } from "./types";

export interface RunState {
  steps: StepView[];
  signals: SignalView[];
  findings: FindingView[];
  design: DesignIssueView[];
  /** The plan, from plan.ready; what became of it, from plan.result */
  plan: PlanView | null;
  planResult: PlanResultView | null;
  designSystem: DesignSystemView | null;
  surfaces: SurfaceView[];
  phase: string;
  /** The run's modes, from run.started: a run with only plan in it maps the app and looks for no bugs */
  modes: string[];
  /** Replays in the verify phase, as they go */
  verify: { done: number; total: number; replaying: string[] } | null;
  logs: string[];
  modelCalls: number;
  providerEvents: number;
  usedSteps: number;
  elapsedMs: number;
  budgets?: BudgetView;
  samples: MetricSample[];
  summaryText?: string;
  connected: boolean;
  finished: boolean;
  /** Set by the run.finished event (live runs) or inferred from the run summary. */
  status: "completed" | "stopped" | "failed" | null;
  error: string | null;
  stopReason: string | null;
  /** Where the gremlin is about to act, in page pixels (live view cursor) */
  pointer: AgentPointer | null;
  /** True between a step starting and finishing */
  acting: boolean;
  /** Who chose the current or last step: rules (explore, chaos, soak), model, agent or replay */
  actor: string | null;
  /** Model requests in flight right now, from model.started until their model.call arrives */
  modelActive: ActiveModelCall[];
}

export interface ActiveModelCall {
  id: string;
  task: string;
  /** A screenshot went with the request */
  vision: boolean;
}

export interface AgentPointer {
  kind: string;
  x: number;
  y: number;
  w: number;
  h: number;
  vw: number;
  vh: number;
  /** Increments per pointer event, so the same spot twice still animates a click */
  seq: number;
}

export const EMPTY: RunState = {
  steps: [],
  signals: [],
  findings: [],
  design: [],
  plan: null,
  planResult: null,
  designSystem: null,
  surfaces: [],
  phase: "launch",
  modes: [],
  verify: null,
  logs: [],
  modelCalls: 0,
  providerEvents: 0,
  usedSteps: 0,
  elapsedMs: 0,
  samples: [],
  connected: false,
  finished: false,
  status: null,
  error: null,
  stopReason: null,
  pointer: null,
  acting: false,
  actor: null,
  modelActive: [],
};

/**
 * Run state lives in a store outside React, one entry per run, so leaving a run's screen
 * and coming back shows what is already loaded instead of replaying the event log.
 *
 * Events are queued and applied in one batch per animation frame: a finished run's log
 * (often 1,000+ events) lands in a single update, and a live run redraws at most once
 * per frame however fast events arrive.
 */
interface Entry {
  state: RunState;
  source: EventSource | null;
  /** The highest seq applied, so a closed stream resumes after it instead of replaying */
  lastSeq: number;
  queue: Record<string, unknown>[];
  scheduled: boolean;
  listeners: Set<() => void>;
}

const entries = new Map<string, Entry>();
/** Finished runs kept in memory once nobody is looking at them. */
const KEEP = 8;

function notify(entry: Entry) {
  for (const l of entry.listeners) l();
}

function flush(entry: Entry) {
  entry.scheduled = false;
  if (!entry.queue.length) return;
  const batch = entry.queue;
  entry.queue = [];
  entry.state = batch.reduce(reduce, entry.state);
  notify(entry);
}

function schedule(entry: Entry) {
  if (entry.scheduled) return;
  entry.scheduled = true;
  // Animation frames pause in a background tab; a timer keeps the state current there.
  if (typeof document !== "undefined" && document.hidden) setTimeout(() => flush(entry), 250);
  else requestAnimationFrame(() => flush(entry));
}

function connect(runId: string, entry: Entry) {
  // Coming back to a run already read: only what came after (the agent's activity after the
  // run finished, say). The first connection reads the whole log.
  const source = new EventSource(`/api/runs/${runId}/events${entry.lastSeq ? `?after=${entry.lastSeq}` : ""}`);
  entry.source = source;
  source.onopen = () => {
    entry.state = { ...entry.state, connected: true };
    notify(entry);
  };
  source.addEventListener("run", ((event: MessageEvent) => {
    try {
      const parsed = JSON.parse(event.data) as Record<string, unknown>;
      const seq = Number(parsed.seq);
      if (Number.isFinite(seq) && seq > entry.lastSeq) entry.lastSeq = seq;
      entry.queue.push(parsed);
      schedule(entry);
    } catch {
      // A malformed event is skipped; the next one still applies.
    }
  }) as EventListener);
  source.onerror = () => {
    entry.state = { ...entry.state, connected: false };
    notify(entry);
  };
}

function release(runId: string) {
  // Close finished runs nobody is watching, and forget the oldest beyond KEEP.
  for (const [id, e] of entries) {
    if (e.listeners.size || id === runId) continue;
    if (e.state.finished && e.source) {
      e.source.close();
      e.source = null;
    }
  }
  const idle = [...entries.entries()].filter(([, e]) => !e.listeners.size && e.state.finished);
  for (const [id, e] of idle.slice(0, Math.max(0, idle.length - KEEP))) {
    e.source?.close();
    entries.delete(id);
  }
}

function subscribe(runId: string, listener: () => void): () => void {
  let entry = entries.get(runId);
  if (!entry) {
    entry = { state: EMPTY, source: null, lastSeq: 0, queue: [], scheduled: false, listeners: new Set() };
    entries.set(runId, entry);
    connect(runId, entry);
  } else if (!entry.source) {
    // A finished run's stream was closed when nobody looked; reopen it for what came since.
    connect(runId, entry);
  }
  const e = entry;
  e.listeners.add(listener);
  return () => {
    e.listeners.delete(listener);
    if (!e.listeners.size) {
      // A finished run's stream has nothing more to say once it is replayed.
      if (e.state.finished && e.source) {
        e.source.close();
        e.source = null;
      }
      release("");
    }
  };
}

/** The run's state right now, without subscribing: for event handlers. */
export function getRunState(runId: string | null): RunState {
  return runId ? entries.get(runId)?.state ?? EMPTY : EMPTY;
}

/** Shallow equality for small selected objects and arrays. */
export function shallow<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const ka = Object.keys(a) as (keyof T)[];
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => Object.is(a[k], b[k]));
}

/**
 * Subscribe to one slice of a run's state. The component re-renders only when that slice
 * changes, so a new step redraws the activity area and the recorder, not the whole screen.
 * The reducer keeps untouched slices identical between events, which makes this cheap.
 */
export function useRunSelect<T>(runId: string | null, select: (s: RunState) => T, isEqual: (a: T, b: T) => boolean = Object.is): T {
  const sub = useCallback((l: () => void) => (runId ? subscribe(runId, l) : () => {}), [runId]);
  const last = useRef<{ state: RunState; select: (s: RunState) => T; value: T } | null>(null);
  const get = () => {
    const state = getRunState(runId);
    const prev = last.current;
    // Recompute when the state or the selector changed (a selector may close over props).
    if (prev && prev.state === state && prev.select === select) return prev.value;
    const value = select(state);
    if (prev && isEqual(prev.value, value)) {
      last.current = { state, select, value: prev.value };
      return prev.value;
    }
    last.current = { state, select, value };
    return value;
  };
  return useSyncExternalStore(sub, get, get);
}

/** Subscribe to a run's whole state. Prefer useRunSelect: this re-renders on every event. */
export function useRun(runId: string | null): RunState {
  return useRunSelect(runId, (s) => s);
}

export function reduce(s: RunState, evt: Record<string, unknown>): RunState {
  switch (evt.type) {
    case "run.started": {
      // Reconnecting replays the event log from its start. Reset accumulated counts.
      const config = evt.config as { budgets?: BudgetView; modes?: string[] };
      return { ...EMPTY, connected: s.connected, budgets: config?.budgets, modes: Array.isArray(config?.modes) ? config.modes.map(String) : [] };
    }
    case "budget.updated": {
      const used = evt.used as BudgetView;
      return {
        ...s,
        budgets: (evt.budgets as BudgetView) ?? s.budgets,
        usedSteps: Math.max(s.steps.length, used.steps),
        elapsedMs: used.timeMs,
        modelCalls: Math.max(s.modelCalls, used.modelCalls),
      };
    }
    case "metric.sampled":
      return {
        ...s,
        samples: [...s.samples, {
          loopId: String(evt.loopId),
          iteration: Number(evt.iteration),
          metrics: evt.metrics as Record<string, number>,
          stepIndex: s.steps.length - 1,
        }],
      };
    case "run.completed": {
      const totals = evt.totals as { durationMs?: number; summaryText?: string };
      return {
        ...s,
        elapsedMs: totals?.durationMs ?? s.elapsedMs,
        summaryText: totals?.summaryText,
        finished: true,
        phase: "report",
      };
    }
    case "run.finished": {
      const summary = (evt.summary ?? {}) as { status?: string; error?: string; stopReason?: string; summaryText?: string };
      const status = summary.status === "stopped" || summary.status === "failed" || summary.status === "completed" ? summary.status : "completed";
      return {
        ...s,
        finished: true,
        acting: false,
        modelActive: [],
        status,
        error: summary.error ?? null,
        stopReason: summary.stopReason ?? null,
        summaryText: summary.summaryText ?? s.summaryText,
        phase: s.phase === "verify" || s.phase === "triage" ? "report" : s.phase,
      };
    }
    case "agent.pointer":
      return {
        ...s,
        pointer: {
          kind: String(evt.kind),
          x: Number(evt.x),
          y: Number(evt.y),
          w: Number(evt.w),
          h: Number(evt.h),
          vw: Number(evt.vw),
          vh: Number(evt.vh),
          seq: (s.pointer?.seq ?? 0) + 1,
        },
      };
    case "step.started": {
      const actor = typeof evt.actor === "string" ? evt.actor : null;
      return s.acting && s.actor === actor ? s : { ...s, acting: true, actor };
    }
    case "model.started": {
      const call = { id: String(evt.id), task: String(evt.task), vision: Boolean(evt.vision) };
      return { ...s, modelActive: [...s.modelActive.filter((c) => c.id !== call.id), call] };
    }
    case "phase.changed":
      return { ...s, phase: String(evt.phase) };
    case "verify.progress":
      return { ...s, verify: { done: Number(evt.done) || 0, total: Number(evt.total) || 0, replaying: Array.isArray(evt.replaying) ? evt.replaying.map(String) : [] } };
    case "surface.discovered":
      return {
        ...s,
        surfaces: [
          ...s.surfaces,
          {
            surfaceId: String(evt.surfaceId),
            fingerprint: String(evt.fingerprint),
            url: String(evt.url),
            depth: Number(evt.depth),
            summary: String(evt.summary ?? ""),
            at: Number(evt.at),
          },
        ],
      };
    case "step.completed":
      return {
        ...s,
        acting: false,
        usedSteps: Math.max(s.usedSteps, s.steps.length + 1),
        steps: [
          ...s.steps,
          {
            stepId: String(evt.stepId),
            surfaceId: String(evt.surfaceId),
            afterSurfaceId: String(evt.afterSurfaceId),
            actionLabel: String(evt.actionLabel),
            durationMs: Number(evt.durationMs),
            settleMs: Number(evt.settleMs),
            interactionMs: evt.interactionMs == null ? null : Number(evt.interactionMs),
            screenshotBefore: evt.screenshotBefore ? String(evt.screenshotBefore) : null,
            screenshotAfter: evt.screenshotAfter ? String(evt.screenshotAfter) : null,
            at: Number(evt.at),
          },
        ],
      };
    case "signal.raised": {
      const sig = evt.signal as Record<string, unknown>;
      return {
        ...s,
        signals: [
          ...s.signals,
          {
            id: String(sig.id),
            detector: String(sig.detector),
            category: String(sig.category),
            weight: Number(sig.weight),
            message: String(sig.message),
            stepId: String(sig.stepId),
            at: Number(sig.at),
          },
        ],
      };
    }
    case "finding.created":
    case "finding.updated": {
      const f = evt.finding as FindingView;
      const others = s.findings.filter((x) => x.id !== f.id);
      return { ...s, findings: [...others, f] };
    }
    case "design.issue": {
      // An issue raised earlier comes again when it is measured on another page: update it in place.
      const d = evt.issue as DesignIssueView;
      return { ...s, design: s.design.some((x) => x.id === d.id) ? s.design.map((x) => (x.id === d.id ? d : x)) : [...s.design, d] };
    }
    case "plan.ready":
      return { ...s, plan: evt.plan as PlanView };
    case "plan.result":
      return { ...s, planResult: evt.result as PlanResultView };
    case "design.system":
      return {
        ...s,
        designSystem: {
          variants: Number(evt.variants ?? 0),
          drift: Number(evt.drift ?? 0),
          screens: Number(evt.screens ?? 0),
          tokenContrast: Array.isArray(evt.tokenContrast) ? (evt.tokenContrast as DesignSystemView["tokenContrast"]) : undefined,
          reference: (evt.reference as DesignSystemView["reference"]) ?? undefined,
        },
      };
    case "model.call": {
      const done = (evt.call as { id?: string } | undefined)?.id;
      if (done && s.modelActive.some((c) => c.id === done)) s = { ...s, modelActive: s.modelActive.filter((c) => c.id !== done) };
      if ((evt.call as { cached: boolean })?.cached) return s;
      // The budget heartbeat may reserve an in-flight request before its event arrives.
      const providerEvents = s.providerEvents + 1;
      return { ...s, providerEvents, modelCalls: Math.max(s.modelCalls, providerEvents) };
    }
    case "log":
      return { ...s, logs: [...s.logs.slice(-400), String(evt.message)] };
    case "agent.activity": {
      // What the coding agent (an MCP tool) or a person at the CLI did. The same line again
      // (waiting on a run, say) counts up instead of filling the feed.
      const who = String(evt.tool ?? "").startsWith("gremlin_") ? "Agent" : "CLI";
      const line = `${who}: ${String(evt.text ?? "")}`;
      const last = s.logs.at(-1) ?? "";
      const repeat = /^(.*) \(×(\d+)\)$/.exec(last);
      if (last === line || repeat?.[1] === line) {
        return { ...s, logs: [...s.logs.slice(0, -1), `${line} (×${repeat ? Number(repeat[2]) + 1 : 2})`] };
      }
      return { ...s, logs: [...s.logs.slice(-400), line] };
    }
    default:
      return s;
  }
}
