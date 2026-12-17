/** Core data model. PRD section 8. Web-specific data lives only in `payload` fields. */

export type TargetKind = "web" | "mcp" | "chat-agent" | "desktop" | "flutter";

export type Category =
  | "crash"
  | "error"
  | "network"
  | "performance"
  | "degradation"
  | "layout"
  | "accessibility"
  | "form"
  | "navigation"
  | "dead-control"
  | "functional"
  /** Measured drift from the project's design system (design review) */
  | "design";

export type Risk = "safe" | "destructive" | "external" | "unknown";

export type Severity = "critical" | "high" | "medium" | "low";

export type FindingStatus = "candidate" | "confirmed" | "flaky" | "not-reproduced";

export interface EvidenceRef {
  kind: "screenshot" | "video" | "log" | "network" | "script" | "trace" | "har";
  path: string; // relative to the run folder
  note?: string;
}

export interface Surface {
  id: string;
  /** Identity hash, stable within a run. See fingerprint.ts */
  fingerprint: string;
  /** Human name, filled in by the Brain when available */
  label?: string;
  /** Compact text summary of the surface, shown to the model */
  summary: string;
  /** Target-specific detail, e.g. url + flags for the web target */
  payload: unknown;
}

export interface Action {
  id: string;
  kind: "click" | "fill" | "select" | "press" | "navigate";
  label: string;
  risk: Risk;
  /** Target-specific detail, e.g. the locator recipe and value for the web target */
  payload: unknown;
}

export interface Signal {
  id: string;
  detector: string;
  category: Category;
  weight: number;
  message: string;
  data: unknown;
  stepId: string;
  /** ms since run start */
  at: number;
}

export interface Observation {
  stepId: string;
  before: string; // surface id
  after: string; // surface id
  durationMs: number;
  settleMs: number;
  settleCapped: boolean;
  signals: Signal[];
  evidence: EvidenceRef[];
  /** Slowest interaction in the step, from the event-timing observer. Null if none. */
  interactionMs?: number | null;
  /** Set when the action itself failed (timeout, element gone). */
  actionError?: string;
  /** Same-origin write requests answered during the step (method, public URL, status). */
  writes?: { method: string; url: string; status: number }[];
  /**
   * Observable state for the property checker (PRD v2 §10A.1): full, redacted text
   * snapshots before and after the step, the URLs, and the visible text of the row, list
   * item or card that contained the acted-on control (captured before acting).
   */
  state?: { before: string; after: string; beforeUrl: string; afterUrl: string; target?: string };
}

export interface ReproInfo {
  /** Outcome actually asserted by this script, independent of model-written text. */
  check?: { detector: string; route: string; action: string; trail: string[]; message: string; data: unknown };
  scriptPath: string;
  attempts: number;
  reproduced: number;
}

export interface Verdict {
  findingId: string;
  decision: "bug" | "not-a-bug" | "duplicate" | "needs-info";
  severityOverride?: Severity;
  note?: string;
  /** Reviewer asked to suppress similar findings on future runs (PRD 14.2.2) */
  ignoreSimilar?: boolean;
  at: string; // ISO time
}

export interface Finding {
  id: string; // "GR-014"
  title: string;
  category: Category;
  severity: Severity;
  confidence: number;
  status: FindingStatus;
  expected: string;
  actual: string;
  steps: string[];
  stepIds: string[];
  signalIds: string[];
  /** Detector names behind this finding, e.g. ["net.5xx"] */
  detectors: string[];
  evidence: EvidenceRef[];
  repro: ReproInfo | null;
  dedupeKey: string;
  verdict?: Verdict;
}

export interface ModelCall {
  id: string;
  task: string;
  servedModel: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  latencyMs: number;
  tokensPerSec: number | null;
  /** Prompt tokens the provider served from its own prefix cache (cheaper, faster) */
  cachedPromptTokens?: number | null;
  /** True when a screenshot was attached */
  vision?: boolean;
  cached: boolean;
  ok: boolean;
  error?: string;
}

export interface Budgets {
  steps: number;
  timeMs: number;
  modelCalls: number;
  maxDepth: number;
  perSurfaceActions: number;
}

/**
 * "agent": a coding agent chooses every step through the MCP tools (an agent session);
 * Gremlin records, checks and verifies. The other modes pick steps themselves.
 */
export type ModeName = "explore" | "chaos" | "soak" | "mission" | "agent";

export interface RunConfig {
  url: string;
  modes: ModeName[];
  budgets: Budgets;
  allowDestructive: boolean;
  allowedOrigins: string[];
  headed: boolean;
  authFile?: string;
  loginFile?: string;
  vision: boolean;
}

// ---------------------------------------------------------------------------
// Web-target payload types. Only these know a browser exists.
// ---------------------------------------------------------------------------

/** How to find an element again, for performing and for generated repro scripts. */
export type LocatorRecipe =
  | { strategy: "role"; role: string; name: string; index: number }
  | { strategy: "testid"; testId: string }
  | { strategy: "label"; label: string; index: number }
  | { strategy: "css"; css: string };

export interface WebSurfacePayload {
  url: string;
  title: string;
  hasDialog: boolean;
  hasMenu: boolean;
}

export interface WebActionPayload {
  locator: LocatorRecipe;
  value?: string;
  option?: string;
  key?: string;
  elementRole?: string;
  /** Set on external links: recorded and never followed */
  href?: string;
  /** For navigate with key "goto": a same-origin path (and query) to open directly */
  url?: string;
  /** Path a link points to (for URL templates and coverage); the link is still clicked */
  linkPath?: string;
  /** Set on collapsed disclosure controls (aria-expanded="false"): they reveal hidden UI */
  opens?: boolean;
  /** Set on viewport-swing reloads, so the action replays at the same size */
  viewport?: { width: number; height: number };
  /** Set on chaos double-submit actions: two clicks dispatched back to back */
  doubleClick?: boolean;
  repeat?: number;
  duringLoad?: boolean;
  throttle?: number;
  zoom?: number;
}

// ---------------------------------------------------------------------------
// Target interface (PRD 8.2). The engine depends only on this.
// ---------------------------------------------------------------------------

export interface TargetConfig {
  url: string;
  allowedOrigins: string[];
  headed: boolean;
  authFile?: string;
  loginFile?: string;
  vision: boolean;
  allowDestructive: boolean;
  perSurfaceActionCap: number;
}

export interface ReproScripts {
  generateReproScript(input: {
    findingId: string; title: string; startUrl: string;
    steps: { action: Action }[]; signal: Signal; offendingStepIndex: number;
  }): string;
  generateSoakRepro(input: {
    findingId: string; title: string; startUrl: string;
    pathActions: { kind: string; payload: unknown }[]; loopActions: { kind: string; payload: unknown }[];
    repetitions: number; metric: string; grewPercent: number;
  }): string;
}

export interface Target {
  readonly scripts?: ReproScripts;
  kind: TargetKind;
  open(config: TargetConfig): Promise<void>;
  observe(): Promise<Surface>;
  actions(surface: Surface): Promise<Action[]>;
  perform(action: Action, stepId?: string): Promise<Observation>;
  reset(): Promise<void>;
  close(): Promise<void>;
  clip?(stepId: string, outFile: string): Promise<boolean>;
  /** A screenshot of the screen as it is now, for an agent to look at. */
  capture?(outFile: string): Promise<boolean>;
}

/**
 * What an agent says the screen should show, in a form Gremlin can check by itself when it
 * replays the steps. It states the correct behaviour: the bug is confirmed when it fails.
 * An element is found by role and accessible name, or by CSS selector.
 */
export type FlagCheck =
  | { kind: "text"; text: string; shouldBe: "visible" | "absent" }
  | { kind: "element"; role?: string; name?: string; css?: string; shouldBe: "visible" | "hidden" | "enabled" | "disabled" }
  | { kind: "count"; role?: string; name?: string; css?: string; equals: number }
  | { kind: "value"; role?: string; name?: string; css?: string; equals: string }
  | { kind: "url"; contains: string };

/**
 * Detectors that describe the screen a step landed on, not what the step did. A broken
 * image or a missing label on a 404 page is its own problem, never a symptom of the 404,
 * and its route is the screen it was seen on.
 */
export function isScreenLevel(detector: string): boolean {
  return detector.startsWith("a11y.") || detector.startsWith("layout.");
}

/**
 * A run's state, one definition for the server, the MCP tools and the Studio (PRD §15.4).
 * starting → running → finishing → completed, with stopping → stopped and failed.
 * Findings are stable only in the final states.
 */
export type RunState = "starting" | "running" | "finishing" | "stopping" | "completed" | "stopped" | "failed";

export const RUN_STATES: readonly RunState[] = ["starting", "running", "finishing", "stopping", "completed", "stopped", "failed"];

export const FINAL_RUN_STATES: readonly RunState[] = ["completed", "stopped", "failed"];

export function isFinalRunState(state: RunState): boolean {
  return FINAL_RUN_STATES.includes(state);
}
