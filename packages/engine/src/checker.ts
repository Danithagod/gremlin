/**
 * The property checker (PRD v2 §10A). Holds the run's properties and the recorded trace of
 * observable states, checks every active property at every step, and checks a property
 * written late against the trace so far (retroactive checking). Pure: no browser, no model.
 */

import { randomUUID } from "node:crypto";
import {
  checkProperty,
  parseAriaSnapshot,
  pathMatches,
  predText,
  scopePathOf,
  unresolvedProbes,
  type AriaNode,
  type Probe,
  type Property,
  type PropertyDraft,
  type Signal,
} from "@gremlin/core";

/** One recorded step of the trace: s(i-1) --action--> s(i). */
export interface TraceState {
  stepId: string;
  surfaceId: string;
  afterSurfaceId: string;
  actionLabel: string;
  before: string;
  after: string;
  beforeUrl: string;
  afterUrl: string;
  target?: string;
  /** The after-screenshot, relative to the run folder, for the model to look at */
  shot?: string;
  /** For persists: the step is the reload that follows the trigger action */
  reloadOf?: string;
  /** The action itself failed (timed out, covered, gone): it did not happen */
  actionFailed?: boolean;
}

export interface PropertyStats {
  checked: number;
  held: number;
  violated: number;
  unknown: number;
}

export interface Violation {
  property: Property;
  state: TraceState;
  values: { expr: string; value: unknown }[];
  retroactive: boolean;
}

type Emit = (event: Record<string, unknown> & { type: string }) => void;

export { scopePathOf };

/** Trace states kept for retroactive checking; older ones are dropped first. */
const TRACE_LIMIT = 400;
/** Violations of one property reported per run; more add nothing a reader needs. */
const VIOLATIONS_PER_PROPERTY = 3;

export class PropertyChecker {
  private properties: Property[] = [];
  private stats = new Map<string, PropertyStats>();
  private trace: TraceState[] = [];
  private trees = new Map<string, AriaNode>();
  private violationCount = new Map<string, number>();
  private seq = 0;

  constructor(private emit: Emit, private startedAt = Date.now()) {}

  all(): Property[] {
    return [...this.properties];
  }

  active(): Property[] {
    return this.properties.filter((p) => p.status === "active");
  }

  statsOf(id: string): PropertyStats {
    return this.stats.get(id) ?? { checked: 0, held: 0, violated: 0, unknown: 0 };
  }

  /** Has the property held at least once (evidence that it reads the screen correctly)? */
  heldBefore(id: string): boolean {
    return this.statsOf(id).held > 0;
  }

  /** Active properties with no defined result yet: claims the run never exercised. */
  vacuous(): Property[] {
    return this.properties.filter((p) => {
      const s = this.statsOf(p.id);
      return s.held + s.violated === 0;
    });
  }

  /** Properties whose trigger matches this action label on this path (for the frontier). */
  contractsFor(path: string, actionLabel: string): Property[] {
    return this.active().filter((p) => p.kind !== "invariant" && pathMatches(p.scopePath, path) && triggerMatches(p.trigger?.actionLabel, actionLabel));
  }

  traceStates(): readonly TraceState[] {
    return this.trace;
  }

  /**
   * Ground probes against the snapshot they were written from (§10A.2): a probe that
   * resolves to nothing there is unbound.
   */
  ground(probes: Probe[], snapshot: string): string[] {
    return unresolvedProbes(probes, this.tree(snapshot));
  }

  /**
   * Add properties written for a surface. Properties that use an unbound probe or a probe
   * that was never defined are retired as unbound. The new active properties are checked
   * against the trace so far and the violations returned.
   */
  add(input: {
    drafts: PropertyDraft[];
    probes: Probe[];
    unbound: string[];
    url: string;
    /** Scope to use (a learned template such as /product/:slug); default: the URL's path */
    scopePath?: string;
    surfaceId: string;
    source: Property["source"];
    /** For declared claims: the claim's id in gremlin.properties.json */
    declaredId?: string;
  }): { added: Property[]; violations: Violation[] } {
    const byName = new Map(input.probes.map((p) => [p.name, p]));
    const unbound = new Set(input.unbound);
    const added: Property[] = [];
    const scopePath = input.scopePath ?? scopePathOf(input.url);
    for (const draft of input.drafts) {
      const id = `P-${String(++this.seq).padStart(3, "0")}`;
      const names = namesIn(draft);
      const missing = names.filter((n) => !byName.has(n) || unbound.has(n));
      const property: Property = {
        ...draft,
        id,
        scopePath,
        originPath: scopePathOf(input.url),
        surfaceId: input.surfaceId,
        probes: names.map((n) => byName.get(n)).filter((p): p is Probe => Boolean(p)),
        source: input.source,
        ...(input.declaredId ? { declaredId: input.declaredId } : {}),
        status: missing.length ? "retired" : "active",
        retiredReason: missing.length ? `unbound: ${missing.join(", ")}` : undefined,
      };
      this.properties.push(property);
      this.stats.set(id, { checked: 0, held: 0, violated: 0, unknown: 0 });
      this.emit({ type: "property.proposed", property: publicProperty(property) });
      if (property.status === "retired") {
        this.emit({ type: "property.retired", propertyId: id, reason: property.retiredReason });
        continue;
      }
      added.push(property);
    }
    const violations: Violation[] = [];
    for (const state of this.trace) {
      for (const p of added) {
        const v = this.checkOne(p, state, true);
        if (v) violations.push(v);
      }
    }
    return { added, violations };
  }

  /** Retire a property (judged wrong, or no longer useful). */
  retire(id: string, reason: string): void {
    const p = this.properties.find((x) => x.id === id);
    if (!p || p.status === "retired") return;
    p.status = "retired";
    p.retiredReason = reason;
    this.emit({ type: "property.retired", propertyId: id, reason });
  }

  /** Record a step and check every active property on it. */
  onStep(state: TraceState): Violation[] {
    this.trace.push(state);
    if (this.trace.length > TRACE_LIMIT) {
      const dropped = this.trace.shift()!;
      this.trees.delete(dropped.before);
      this.trees.delete(dropped.after);
    }
    const out: Violation[] = [];
    for (const p of this.active()) {
      const v = this.checkOne(p, state, false);
      if (v) out.push(v);
    }
    return out;
  }

  /** Turn a violation into a detector signal (§10A.7 step 1). */
  toSignal(v: Violation): Signal {
    return {
      id: `sig_${randomUUID().slice(0, 8)}`,
      detector: `spec.${v.property.kind}`,
      category: "functional",
      weight: 0.6,
      message: `Property ${v.property.id} is false: ${v.property.claim}`.slice(0, 300),
      data: {
        propertyId: v.property.id,
        claim: v.property.claim,
        kind: v.property.kind,
        post: predText(v.property.post),
        values: v.values.slice(0, 24),
        actionLabel: v.state.actionLabel,
        target: v.state.target ?? null,
        url: v.state.afterUrl,
        retroactive: v.retroactive,
      },
      stepId: v.state.stepId,
      at: Date.now() - this.startedAt,
    };
  }

  /** Per-run summary for the report and the eval (§3.3: share retired as wrong). */
  summary(): { proposed: number; active: number; retiredUnbound: number; retiredWrong: number; vacuous: number; violated: number } {
    const retired = this.properties.filter((p) => p.status === "retired");
    return {
      proposed: this.properties.length,
      active: this.active().length,
      retiredUnbound: retired.filter((p) => p.retiredReason?.startsWith("unbound")).length,
      retiredWrong: retired.filter((p) => p.retiredReason?.startsWith("wrong")).length,
      vacuous: this.vacuous().length,
      violated: this.properties.filter((p) => this.statsOf(p.id).violated > 0).length,
    };
  }

  private tree(text: string): AriaNode {
    let t = this.trees.get(text);
    if (!t) {
      t = parseAriaSnapshot(text);
      this.trees.set(text, t);
    }
    return t;
  }

  private checkOne(p: Property, state: TraceState, retroactive: boolean): Violation | null {
    // persists is checked only on the reload step that follows its trigger, with old()
    // bound to the state before the trigger (§10A.4).
    if (p.kind === "persists" && !state.reloadOf) return null;
    if (p.kind !== "persists" && state.reloadOf && p.kind !== "invariant") return null;
    // An action that never happened (its click timed out on a busy page) cannot break a
    // contract about its effect; the failure is its own signal (seen live on a WebGL page, 19 Dec).
    if (state.actionFailed && p.kind !== "invariant") return null;
    const path = scopePathOf(state.afterUrl);
    const beforePath = scopePathOf(state.beforeUrl);
    // Contracts are written for the screen the action starts on; invariants for the screen shown.
    if (p.kind !== "invariant" && !pathMatches(p.scopePath, beforePath)) return null;
    const res = checkProperty(p, {
      after: this.tree(state.after),
      before: state.before ? this.tree(state.before) : undefined,
      path: p.kind === "invariant" ? path : beforePath,
      actionLabel: state.reloadOf ?? state.actionLabel,
      target: state.target,
    });
    if (!res.applies) return null;
    const s = this.statsOf(p.id);
    s.checked++;
    if (res.result === true) s.held++;
    else if (res.result === "unknown") s.unknown++;
    else s.violated++;
    this.stats.set(p.id, s);
    if (res.result !== false) return null;
    const n = (this.violationCount.get(p.id) ?? 0) + 1;
    this.violationCount.set(p.id, n);
    this.emit({
      type: "property.checked",
      propertyId: p.id,
      stepId: state.stepId,
      result: "violated",
      retroactive,
      values: res.values.slice(0, 24),
    });
    if (n > VIOLATIONS_PER_PROPERTY) return null;
    return { property: p, state, values: res.values, retroactive };
  }
}

function triggerMatches(trigger: string | undefined, label: string): boolean {
  if (!trigger) return false;
  const m = /^\/(.+)\/([a-z]*)$/.exec(trigger);
  if (m) {
    try {
      // A pattern may be written for the control's name alone (/^switch$/) rather than for
      // the recorded label (Click "switch"); accept either.
      const re = new RegExp(m[1]!, m[2]!.includes("i") ? m[2] : m[2] + "i");
      return re.test(label) || re.test(bareLabel(label));
    } catch {
      return false;
    }
  }
  const norm = (s: string) => s.toLowerCase().replace(/["'“”‘’]/g, "").replace(/\s+/g, " ").trim();
  return norm(trigger) === norm(label);
}

/** A recorded label without its verb and quotes: Click "Add to cart" → Add to cart. */
function bareLabel(label: string): string {
  return label.replace(/^(click|fill|select|press|follow)\s+/i, "").replace(/["“”]/g, "").trim();
}

/** Probe names a draft reads. */
function namesIn(draft: PropertyDraft): string[] {
  const names = new Set<string>();
  const walk = (x: unknown): void => {
    if (!x || typeof x !== "object") return;
    if (Array.isArray(x)) return x.forEach(walk);
    const o = x as Record<string, unknown>;
    if (typeof o.read === "string") names.add(o.read);
    if (typeof o.old === "string") names.add(o.old);
    if (Array.isArray(o.col) && typeof o.col[0] === "string") names.add(o.col[0]);
    if (Array.isArray(o.oldCol) && typeof o.oldCol[0] === "string") names.add(o.oldCol[0]);
    Object.values(o).forEach(walk);
  };
  walk(draft.pre);
  walk(draft.post);
  return [...names];
}

/** What events and the Studio show of a property. */
export function publicProperty(p: Property): Record<string, unknown> {
  return {
    id: p.id,
    claim: p.claim,
    kind: p.kind,
    scopePath: p.scopePath,
    surfaceId: p.surfaceId,
    trigger: p.trigger?.actionLabel ?? null,
    pre: p.pre ? predText(p.pre) : null,
    post: predText(p.post),
    source: p.source,
    declaredId: p.declaredId ?? null,
    status: p.status,
    retiredReason: p.retiredReason ?? null,
  };
}
