/**
 * The oracle loop (PRD v2 §10A.5-10A.7). Wraps the target so every step of every phase is
 * recorded as a trace state and checked against the active properties; asks the Brain to
 * specify each new screen in the background; turns violations into `spec.<kind>` signals.
 * Model calls stay in packages/brain; this module only builds tasks and runs them.
 */

import type { Action, Observation, Signal, Target } from "@gremlin/core";
import { parseAriaSnapshot, descendants, pathMatches, PathTemplates, scopePathOf, snapshotUrls, type Probe } from "@gremlin/core";
import { declaredClaimsTask, judgeStepTask, snapshotDiff, specSurfaceTask, type Brain } from "@gremlin/brain";
import { PropertyChecker, type TraceState, type Violation } from "./checker.js";
import { scopeOfPage, type DeclaredClaim, type DeclaredOutcome } from "./declared.js";

type Emit = (event: Record<string, unknown> & { type: string }) => void;

export interface OracleOptions {
  brain: Brain;
  emit: Emit;
  log(message: string, level?: "info" | "warn"): void;
  startedAt: number;
  /** Where new signals go (the engine's run-wide list) */
  onSignal(signal: Signal): void;
  /** Vision: reads a step screenshot (path relative to the run folder) for the model. */
  screenshot?(relPath: string): { mime: "image/png"; base64: string } | null;
  /** The developer's claims (gremlin.properties.json), placed on screens of their pages */
  declared?: DeclaredClaim[];
  /** Labels of the actions recorded on a surface (the graph's), so triggers can be named */
  controlsOf?(surfaceId: string): string[] | undefined;
}

/** Screens a declared claim is offered to before it counts as not placed. */
const MAX_PLACEMENTS = 5;

interface DeclaredState {
  claim: DeclaredClaim;
  propertyIds: string[];
  triedSurfaces: Set<string>;
  notes: string[];
}

const SHOT_NOTE =
  "\n\nA screenshot of the screen is attached. Use it to see what a user sees (layout, visible text, images, overlaps); the snapshot text stays the source for probes and labels.";

/** Attach the screenshot to a task, when there is one. */
function withShot<T extends { user: string; images?: unknown[] }>(task: T, shot: { mime: "image/png"; base64: string } | null): T {
  return shot ? { ...task, user: task.user + SHOT_NOTE, images: [shot] } : task;
}

/** At most this many properties per screen path; more are mostly restatements. */
const MAX_PROPERTIES_PER_PATH = 16;
/** Spec the same path at most this many times (different surfaces of one screen). */
const MAX_SPECS_PER_PATH = 3;
const SNAPSHOT_CHARS = 6000;
/** judge-step calls per URL path; each writes a contract that covers later uses. */
const MAX_JUDGES_PER_PATH = 8;

const RELOAD: Action = {
  id: "oracle|reload",
  kind: "navigate",
  label: "Reload the page",
  risk: "safe",
  payload: { locator: { strategy: "css", css: "body" }, key: "reload" },
};

export class Oracle {
  readonly checker: PropertyChecker;
  private brain: Brain;
  private opts: OracleOptions;
  private pending = new Set<Promise<void>>();
  private specifiedSurfaces = new Set<string>();
  private specsPerPath = new Map<string, number>();
  private persistsScheduled = new Set<string>();
  private judged = new Set<string>();
  /** URL templates learned from links on screen; properties are scoped to them */
  private templates = new PathTemplates();
  private judgesPerPath = new Map<string, number>();
  private enabled: boolean;
  private declared = new Map<string, DeclaredState>();
  /** Claims in a placement call that has not returned yet */
  private placing = new Set<string>();
  private lastState: TraceState | null = null;

  constructor(opts: OracleOptions) {
    this.opts = opts;
    this.brain = opts.brain;
    this.checker = new PropertyChecker(opts.emit, opts.startedAt);
    // With the model off there are no properties (§10A.7): skip the whole loop.
    this.enabled = !opts.brain.budget().off;
    for (const claim of opts.declared ?? []) this.declared.set(claim.id, { claim, propertyIds: [], triedSurfaces: new Set(), notes: [] });
  }

  /** A target whose perform() also records and checks the step. */
  wrap(target: Target): Target {
    const oracle = this;
    return new Proxy(target, {
      get(t, prop, receiver) {
        if (prop === "perform") {
          return async (action: Action, stepId?: string) => {
            const obs = await t.perform(action, stepId);
            await oracle.afterPerform(t, action, obs);
            return obs;
          };
        }
        const value = Reflect.get(t, prop, receiver);
        return typeof value === "function" ? value.bind(t) : value;
      },
    });
  }

  /**
   * Search for counterexamples (§10A.6): an action that triggers an active contract not yet
   * exercised twice ranks higher, and so does a fill of an input that a probe reads.
   */
  searchBonus(url: string, action: Action): number {
    if (!this.enabled || !url) return 0;
    const path = scopePathOf(url);
    let bonus = 0;
    const contracts = this.checker.contractsFor(path, action.label);
    if (contracts.some((p) => this.checker.statsOf(p.id).checked < 2)) bonus += 30;
    if (action.kind === "fill") {
      const name = ((action.payload as { field?: { name?: string } } | null)?.field?.name ?? "").toLowerCase();
      const read = name && this.checker.active().some((p) =>
        pathMatches(p.scopePath, path) && p.probes.some((pr) => pr.select.some((s) => (s.name ?? "").toLowerCase() === name)));
      if (read) bonus += 15;
    }
    return bonus;
  }

  /** Wait for background specification, bounded by a deadline. */
  async drain(deadlineAt: number): Promise<void> {
    while (this.pending.size && Date.now() < deadlineAt) {
      await Promise.race([Promise.allSettled([...this.pending]), new Promise((r) => setTimeout(r, Math.max(0, deadlineAt - Date.now())))]);
    }
  }

  private async afterPerform(target: Target, action: Action, obs: Observation): Promise<void> {
    if (!this.enabled || !obs.state) return;
    const state: TraceState = {
      stepId: obs.stepId,
      surfaceId: obs.before,
      afterSurfaceId: obs.after,
      actionLabel: action.label,
      before: obs.state.before,
      after: obs.state.after,
      beforeUrl: obs.state.beforeUrl,
      afterUrl: obs.state.afterUrl,
      target: obs.state.target,
      shot: obs.evidence.find((e) => e.note === "after")?.path,
      ...(obs.actionError ? { actionFailed: true } : {}),
    };
    for (const u of snapshotUrls(state.after)) this.templates.observe(u, state.afterUrl);
    // Replay steps rebuild a known path; they are states like any other, but their
    // violations cannot get a repro script, so they only count towards statistics.
    const replay = obs.stepId.startsWith("rp_");
    this.report(this.checker.onStep(state), replay);
    this.maybeSpecify(state);
    // A declared claim is offered to the screen the step started on: by then its actions
    // have been enumerated, so a contract's trigger can be named from them.
    this.maybePlace(state.surfaceId, state.before, state.beforeUrl, undefined);
    this.lastState = state;
    if (!replay && !obs.actionError) this.maybeJudge(action, state, obs.writes ?? []);
    await this.maybePersist(target, action, state);
  }

  private shotOf(state: TraceState): { mime: "image/png"; base64: string } | null {
    if (!state.shot || !this.opts.screenshot) return null;
    try {
      return this.opts.screenshot(state.shot);
    } catch {
      return null;
    }
  }

  private report(violations: Violation[], quiet = false): void {
    for (const v of violations) {
      if (quiet || v.state.stepId.startsWith("rp_")) continue;
      const signal = this.checker.toSignal(v);
      signal.data = { ...(signal.data as object), property: v.property };
      this.opts.emit({ type: "signal.raised", signal });
      this.opts.onSignal(signal);
      this.opts.log(`Property ${v.property.id} is false after ${v.state.actionLabel}: ${v.property.claim}`, "warn");
    }
  }

  /** persists (§10A.4): after the first matching action, reload once and check. */
  private async maybePersist(target: Target, action: Action, state: TraceState): Promise<void> {
    if (action.kind === "navigate") return;
    const path = scopePathOf(state.beforeUrl);
    const due = this.checker
      .contractsFor(path, action.label)
      .filter((p) => p.kind === "persists" && !this.persistsScheduled.has(p.id));
    if (!due.length) return;
    for (const p of due) this.persistsScheduled.add(p.id);
    const obs = await target.perform(RELOAD, `${state.stepId}_rl`).catch(() => null);
    if (!obs?.state) return;
    this.report(
      this.checker.onStep({
        ...state,
        afterSurfaceId: obs.after,
        after: obs.state.after,
        afterUrl: obs.state.afterUrl,
        reloadOf: action.label,
      }),
    );
  }

  /**
   * judge-step (§10A.5 item 2): a step on one screen that changed numbers on it, or wrote
   * to the server, and that no active contract covers, is shown to the model as a diff.
   * The contract it writes is checked on this step (retroactively) and every later one.
   */
  private maybeJudge(action: Action, state: TraceState, writes: { method: string; url: string; status: number }[]): void {
    if (action.kind === "navigate" || action.kind === "press") return;
    const path = this.templates.templateOf(state.beforeUrl);
    if (this.templates.templateOf(state.afterUrl) !== path) return;
    if (this.checker.contractsFor(path, action.label).length) return;
    const key = `${path}|${action.kind}|${action.label.replace(/\d+/g, "#").replace(/ with .*$| = .*$/, "")}`;
    if (this.judged.has(key)) return;
    const { removed, added } = snapshotDiff(state.before, state.after);
    const okWrite = writes.some((w) => w.status >= 200 && w.status < 300);
    if (!okWrite && ![...removed, ...added].some((l) => /\d/.test(l))) return;
    const count = this.judgesPerPath.get(path) ?? 0;
    const share = this.brain.budget().shares.judge;
    if (count >= MAX_JUDGES_PER_PATH || this.brain.budget().off || share.used >= share.total) return;
    this.judged.add(key);
    this.judgesPerPath.set(path, count + 1);
    const job = (async () => {
      const res = await this.brain.run(withShot(
        judgeStepTask({
          path,
          actionLabel: action.label,
          target: state.target,
          removed,
          added,
          writes,
          after: capLines(state.after, SNAPSHOT_CHARS),
        }),
        this.shotOf(state),
      ));
      if (!res.ok || !res.value.properties.length) return;
      const unbound = this.checker.ground(res.value.probes, state.after);
      const { added: props, violations } = this.checker.add({
        drafts: res.value.properties,
        probes: res.value.probes,
        unbound,
        url: state.beforeUrl,
        scopePath: path,
        surfaceId: state.surfaceId,
        source: "judge-step",
      });
      this.opts.log(
        `Judged ${action.label}: ${res.value.correct ? "looks right" : "looks wrong"} — ${res.value.reason.slice(0, 120)} (${props.length} contract${props.length === 1 ? "" : "s"} active)`,
      );
      this.report(violations);
    })().catch((err) => this.opts.log(`judge-step failed: ${err instanceof Error ? err.message : String(err)}`, "warn"));
    this.pending.add(job);
    void job.finally(() => this.pending.delete(job));
  }

  /** Declared claims not yet placed on any screen. */
  pendingDeclared(): DeclaredClaim[] {
    return [...this.declared.values()].filter((d) => !d.propertyIds.length && d.triedSurfaces.size < MAX_PLACEMENTS).map((d) => d.claim);
  }

  /** Is this property the developer's (never retired as wrong)? */
  isDeclared(propertyId: string): boolean {
    return [...this.declared.values()].some((d) => d.propertyIds.includes(propertyId));
  }

  /**
   * Offer pending claims to the screen the last step ended on, with the actions the caller
   * just enumerated there, and wait for the answer (the exercise phase visits pages on purpose).
   */
  async placeHere(controls: string[], deadlineAt: number): Promise<void> {
    const s = this.lastState;
    if (!s) return;
    const job = this.maybePlace(s.afterSurfaceId, s.after, s.afterUrl, s.shot, controls);
    if (job) await Promise.race([job, new Promise((r) => setTimeout(r, Math.max(0, deadlineAt - Date.now())))]);
  }

  /** What became of each declared claim (declared.json). */
  declaredOutcomes(): DeclaredOutcome[] {
    return [...this.declared.values()].map((d) => {
      const stats = d.propertyIds.map((id) => this.checker.statsOf(id));
      const checked = stats.reduce((n, s) => n + s.held + s.violated, 0);
      const violated = stats.some((s) => s.violated > 0);
      const status: DeclaredOutcome["status"] = !d.propertyIds.length ? "not-placed" : violated ? "violated" : checked ? "held" : "unchecked";
      const note = !this.enabled
        ? "the model is off, so claims cannot be read"
        : status === "not-placed"
          ? d.triedSurfaces.size
            ? `offered to ${d.triedSurfaces.size} screen(s) of ${d.claim.page}; ${d.notes.at(-1) ?? "none showed what it is about"}`
            : `no screen of ${d.claim.page} was reached`
          : status === "unchecked"
            ? "placed, but its action or state never came up in this run"
            : undefined;
      return { ...d.claim, status, propertyIds: d.propertyIds, checked, ...(note ? { note } : {}) };
    });
  }

  private maybePlace(surfaceId: string, snapshot: string, url: string, shot: string | undefined, controls?: string[]): Promise<void> | null {
    if (!this.enabled || !this.declared.size || !snapshot) return null;
    const path = scopePathOf(url);
    const due = [...this.declared.values()].filter(
      (d) => !d.propertyIds.length && !this.placing.has(d.claim.id) && !d.triedSurfaces.has(surfaceId) &&
        d.triedSurfaces.size < MAX_PLACEMENTS && pathMatches(scopeOfPage(d.claim.page), path),
    );
    if (!due.length) return null;
    const share = this.brain.budget().shares.spec;
    if (share.used >= share.total) return null;
    for (const d of due) {
      d.triedSurfaces.add(surfaceId);
      this.placing.add(d.claim.id);
    }
    const labels = [...new Set([...(controls ?? this.opts.controlsOf?.(surfaceId) ?? []), ...controlLabels(snapshot)])];
    const job = this.place(due, { surfaceId, snapshot, url, shot }, labels)
      .catch((err) => this.opts.log(`Placing declared claims on ${surfaceId} failed: ${err instanceof Error ? err.message : String(err)}`, "warn"))
      .finally(() => {
        for (const d of due) this.placing.delete(d.claim.id);
      });
    this.pending.add(job);
    void job.finally(() => this.pending.delete(job));
    return job;
  }

  private async place(due: DeclaredState[], at: { surfaceId: string; snapshot: string; url: string; shot?: string }, controls: string[]): Promise<void> {
    const path = scopePathOf(at.url);
    const snapshot = capLines(at.snapshot, SNAPSHOT_CHARS);
    const claims = due.map((d) => ({ ref: d.claim.id, claim: d.claim.claim, when: d.claim.when, kind: d.claim.kind }));
    const shot = at.shot && this.opts.screenshot ? (() => { try { return this.opts.screenshot!(at.shot!); } catch { return null; } })() : null;
    const first = await this.brain.run(withShot(declaredClaimsTask({ path, snapshot, controls, claims }), shot));
    let { probes, properties } = first.value;
    let notHere = first.value.notHere;
    let unbound = properties.length ? this.checker.ground(probes, at.snapshot) : [];
    if (unbound.length) {
      const repaired = await this.brain.run(declaredClaimsTask({ path, snapshot, controls, claims, repair: { unresolved: unbound, previous: probes } }));
      if (repaired.ok && repaired.value.properties.length) {
        ({ probes, properties, notHere } = repaired.value);
        unbound = this.checker.ground(probes, at.snapshot);
      }
    }
    for (const d of due) {
      const drafts = properties.filter((p) => p.ref === d.claim.id).map(({ ref: _ref, ...draft }) => draft);
      if (!drafts.length) {
        const why = notHere.find((n) => n.ref === d.claim.id)?.reason;
        d.notes.push(why ? `${at.surfaceId}: ${why}` : `${at.surfaceId}: not written`);
        continue;
      }
      const { added, violations } = this.checker.add({
        drafts,
        probes,
        unbound,
        url: at.url,
        scopePath: scopeOfPage(d.claim.page),
        surfaceId: at.surfaceId,
        source: "declared",
        declaredId: d.claim.id,
      });
      if (added.length) d.propertyIds.push(...added.map((p) => p.id));
      else d.notes.push(`${at.surfaceId}: what it reads is not on this screen`);
      this.opts.log(
        added.length
          ? `Declared ${d.claim.id} placed on ${at.surfaceId} (${path}): ${added.map((p) => p.id).join(", ")}`
          : `Declared ${d.claim.id} not placed on ${at.surfaceId}: its readings matched nothing`,
      );
      this.report(violations);
    }
  }

  private maybeSpecify(state: TraceState): void {
    const surfaceId = state.afterSurfaceId;
    if (this.specifiedSurfaces.has(surfaceId)) return;
    this.specifiedSurfaces.add(surfaceId);
    const path = this.templates.templateOf(state.afterUrl);
    const specs = this.specsPerPath.get(path) ?? 0;
    const existing = this.checker.all().filter((p) => p.scopePath === path);
    if (specs >= MAX_SPECS_PER_PATH || existing.length >= MAX_PROPERTIES_PER_PATH) return;
    const share = this.brain.budget().shares.spec;
    if (this.brain.budget().off || share.used >= share.total) return;
    this.specsPerPath.set(path, specs + 1);
    const job = this.specify(state, path, existing.map((p) => p.claim)).catch((err) => {
      this.opts.log(`Specification of ${surfaceId} failed: ${err instanceof Error ? err.message : String(err)}`, "warn");
    });
    this.pending.add(job);
    void job.finally(() => this.pending.delete(job));
  }

  private async specify(state: TraceState, path: string, known: string[]): Promise<void> {
    const snapshot = capLines(state.after, SNAPSHOT_CHARS);
    const controls = controlLabels(state.after);
    const first = await this.brain.run(withShot(specSurfaceTask({ path, snapshot, controls, known }), this.shotOf(state)));
    let { probes, properties } = first.value;
    if (!properties.length) return;
    let unbound = this.checker.ground(probes, state.after);
    if (unbound.length) {
      // One repair attempt with the list of failures (§10A.2).
      const repaired = await this.brain.run(
        specSurfaceTask({ path, snapshot, controls, known, repair: { unresolved: unbound, previous: probes } }),
      );
      if (repaired.ok && repaired.value.properties.length) {
        probes = repaired.value.probes;
        properties = repaired.value.properties;
        unbound = this.checker.ground(probes, state.after);
      }
    }
    const { added, violations } = this.checker.add({
      drafts: properties,
      probes: probes as Probe[],
      unbound,
      url: state.afterUrl,
      scopePath: path,
      surfaceId: state.afterSurfaceId,
      source: "spec-surface",
    });
    this.opts.log(`Specified ${state.afterSurfaceId} (${path}): ${added.length} propert${added.length === 1 ? "y" : "ies"} active, ${properties.length - added.length} unbound`);
    this.report(violations);
  }
}

/** Cut a snapshot at a line boundary. */
function capLines(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.lastIndexOf("\n", max);
  return `${text.slice(0, cut > 0 ? cut : max)}\n(... snapshot truncated)`;
}

/**
 * Labels of the controls on a screen, in the same form the action recorder uses, so the
 * model can name a contract's trigger. Values in fill and select labels vary, so those
 * are given as patterns.
 */
export function controlLabels(snapshot: string): string[] {
  const out = new Set<string>();
  for (const n of descendants(parseAriaSnapshot(snapshot))) {
    if (!n.name) continue;
    const name = n.name.replace(/"/g, "");
    if (["button", "link", "checkbox", "switch", "tab", "menuitem", "radio"].includes(n.role)) out.add(`Click "${name}"`);
    else if (["textbox", "searchbox", "spinbutton"].includes(n.role)) out.add(`/^Fill "${escapeRegex(name)}" with /`);
    else if (n.role === "combobox" || n.role === "listbox") out.add(`/^Select "${escapeRegex(name)}" = /`);
  }
  out.add("Reload the page");
  return [...out].slice(0, 60);
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}
