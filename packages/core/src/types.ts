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
  /** The plan feature whose pages hold the step that raised it (PRD §9.11) */
  feature?: string;
  /** Findings in features this one depends on, broken in the same run: a likely cause */
  mayBeCausedBy?: string[];
  /** Project files that likely hold the cause (PRD §12.1): stack frames first, then label matches */
  suspects?: { file: string; line?: number; why: string }[];
  /** One sentence, labelled as a guess (triage or adjudication) */
  hypothesis?: string;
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
export type ModeName = "explore" | "chaos" | "soak" | "mission" | "agent" | "plan";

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
  /** Pages to review for design in runs Gremlin drives itself (default 3; 0 turns it off) */
  designPages?: number;
  /**
   * Check the claims in the project's gremlin.properties.json (default true). The eval turns
   * it off: a claim declared for a planted bug would hand the answer to the run.
   */
  declaredProperties?: boolean;
  /**
   * Read and write the project's gremlin.plan.json and gremlin.design.json (default true).
   * The eval turns it off for the same reason as declared claims.
   */
  projectFiles?: boolean;
  /** Understand and plan only (gremlin_plan with a URL): explore, write the plan, stop. */
  planOnly?: boolean;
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
  /** Agent sessions: password fields are offered as fills the agent must give a value for */
  privateFields?: boolean;
  /** The run, for private values typed in it */
  runId?: string;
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
  /** Design review (web): measured facts, a screenshot from the top, an outlined crop. */
  designFacts?(tokens: DesignTokens | null): Promise<DesignFacts>;
  designShot?(outFile: string, maxHeight?: number): Promise<boolean>;
  designCrop?(boxes: DesignBox[], label: string, outFile: string): Promise<boolean>;
  /** The learned design system (§15.6): the styles of the components on the current screen. */
  designComponents?(): Promise<ComponentSamples>;
  setViewport?(width: number, height: number): Promise<void>;
  /** Where the target is now (for design review and agent sessions) */
  currentUrl?(): string;
  /** What mapping saw, for the plan's site profile: parts that changed on their own, what pages draw with */
  siteFacts?(): { movingParts: boolean; media: string[] };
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

// ---------------------------------------------------------------------------
// Design review: measured facts about a rendered screen, never a model's impression.
// ---------------------------------------------------------------------------

export type DesignFactKind =
  | "font-fallback"
  | "font-outlier"
  | "type-scale"
  | "spacing-off-grid"
  | "color-outlier"
  | "radius-outlier"
  | "misaligned"
  | "clipped-text"
  | "contrast"
  | "image-distorted"
  | "image-broken"
  | "text-spill"
  | "height-mismatch"
  | "offscreen"
  /** The same kind of component drawn almost like an established variant, on another page (§15.6) */
  | "component-drift";

export interface DesignBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One measured departure from the screen's own system or the project's tokens. */
export interface DesignFact {
  id: string;
  kind: DesignFactKind;
  /** What was measured, in a sentence with the numbers */
  message: string;
  /** The measured value, e.g. "Arial", "13px", "#3b82f6", "6px" */
  value: string;
  /** What the rest of the screen or the tokens use instead */
  expected: string;
  /** Where the expectation came from */
  basis: "tokens" | "page";
  /** A selector that finds the element again, and a short text sample */
  selector: string;
  sample: string;
  /** Page coordinates (CSS pixels) of up to three affected elements */
  boxes: DesignBox[];
  /** How many elements share this departure */
  count: number;
  /** Contrast: the text colour the CSS sets (before opacity) and the background behind it in CSS */
  css?: { fg: string; bg: string };
  /**
   * The project's tokens this measurement is near (decision, 19 Dec 2026): for contrast,
   * "--text-light on --surface"; for a colour, its nearest token. Contrast failures with the
   * same token pair are one problem, whichever element or page shows them.
   */
  token?: string;
}

export interface DesignFacts {
  url: string;
  viewport: { width: number; height: number };
  /** Full page height, and how much of it the screenshot shows (it stops at a limit) */
  pageHeight: number;
  shotHeight?: number;
  /** What the screen mostly uses, for the model and the report */
  system: {
    fonts: { family: string; rendered: string; count: number }[];
    sizes: { px: number; count: number }[];
    colors: { hex: string; count: number }[];
    radii: { px: number; count: number }[];
    spacingGrid: number | null;
  };
  facts: DesignFact[];
}

/** What the project says its design is (gremlin.config.json "design"), read from its files. */
export interface DesignReference {
  /** Files the values came from, relative to the project */
  sources: string[];
  fonts: string[];
  colors: string[];
  /** Spacing and radius values from the tokens, in px */
  spacing: number[];
  radii: number[];
  /** Pictures of how it should look (paths), and free notes from the user */
  images: string[];
  notes: string;
  /** Tokens the files name (CSS variables, JSON token paths), with their resolved values */
  named?: { name: string; value: string; kind: "color" | "font" | "radius" | "spacing" }[];
  /** The files were found in the project by Gremlin because none were set (decision, 19 Dec 2026) */
  auto?: boolean;
}

/** The parts of a design reference the measurement compares against. */
export interface DesignTokens {
  fonts: string[];
  colors: string[];
  spacing: number[];
  radii: number[];
}

/**
 * One design issue on one screen. "measured" issues rest on measured facts the model cited;
 * "opinion" issues are what the model saw with no measurement behind them, kept apart and
 * never counted as findings.
 */
export interface DesignIssue {
  id: string; // "DS-003"
  title: string;
  severity: "high" | "medium" | "low";
  basis: "measured" | "opinion";
  why: string;
  fix: string;
  url: string;
  /** Every page (path) the same measurements were taken on; `url` is the first */
  pages?: string[];
  /** Viewports it was measured at, e.g. ["1280x800", "390x844"] */
  viewports: string[];
  facts: DesignFact[];
  /** The token pair (or token) every measurement in the issue shares: fix it once there */
  token?: string;
  /** Run-relative paths: an outlined crop, and the screenshot the model saw */
  crop: string | null;
  shot: string | null;
  verdict?: "bug" | "not-a-bug";
  /** Cross-screen drift (§15.6): the established variant's crop and page, to compare with `crop` */
  compare?: { crop: string | null; url: string; label: string };
}

// ---------------------------------------------------------------------------
// The learned design system (PRD §15.6): component styles sampled on every screen.
// ---------------------------------------------------------------------------

export type ComponentKind = "button" | "input" | "select" | "link" | "h1" | "h2" | "h3" | "badge";

/** The style of one component, rounded so equal-looking components compare equal. */
export interface ComponentStyle {
  bg: string; // "#rrggbb" or "none"
  fg: string;
  border: string; // "1px #rrggbb" or "none"
  font: string; // first family, lower case
  size: number; // px
  weight: number;
  radius: number; // px
  height: number; // px
  padX: number; // px
}

export interface ComponentSample {
  kind: ComponentKind;
  style: ComponentStyle;
  text: string;
  selector: string;
  box: DesignBox;
}

export interface ComponentSamples {
  url: string;
  viewport: { width: number; height: number };
  components: ComponentSample[];
}
