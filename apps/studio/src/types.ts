export interface RunSummary {
  runId: string;
  status: "running" | "completed" | "stopped" | "failed";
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
  summaryText?: string;
  precision?: number;
}

export interface StepView {
  stepId: string;
  surfaceId: string;
  afterSurfaceId: string;
  actionLabel: string;
  durationMs: number;
  settleMs: number;
  interactionMs: number | null;
  screenshotBefore: string | null;
  screenshotAfter: string | null;
  at: number;
}

export interface SignalView {
  id: string;
  detector: string;
  category: string;
  weight: number;
  message: string;
  stepId: string;
  at: number;
}

export interface FindingView {
  id: string;
  title: string;
  category: string;
  severity: "critical" | "high" | "medium" | "low";
  confidence: number;
  status: string;
  expected: string;
  actual: string;
  steps: string[];
  stepIds: string[];
  signalIds: string[];
  evidence: { kind: string; path: string; note?: string }[];
  repro: { scriptPath: string; attempts: number; reproduced: number } | null;
  dedupeKey: string;
  detectors?: string[];
  verdict?: { decision: string; note?: string; at: string; severityOverride?: FindingView["severity"]; ignoreSimilar?: boolean };
}

export interface ModelCallView {
  id: string;
  task: string;
  servedModel: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  latencyMs: number;
  tokensPerSec: number | null;
  cachedPromptTokens?: number | null;
  vision?: boolean;
  cached: boolean;
  ok: boolean;
  error?: string;
}

export interface SurfaceView {
  surfaceId: string;
  fingerprint: string;
  url: string;
  depth: number;
  summary: string;
  at: number;
}

export interface ReviewDraft {
  note: string;
  severityOverride?: FindingView["severity"];
  ignoreSimilar: boolean;
}

export interface GraphView {
  nodes: { id: string; url: string; depth: number; label?: string }[];
  edges: { from: string; to: string; actionLabel: string; stepId: string }[];
}

export interface MetricSample {
  loopId: string;
  iteration: number;
  metrics: Record<string, number>;
  stepIndex: number;
}

export interface BudgetView {
  steps: number;
  timeMs: number;
  modelCalls: number;
}

/** A design issue (design.json, "design.issue" events). */
/** A fix sent from the Studio, and the finding's latest replay (server: fixes.json in the run folder). */
export interface FixRecordView {
  sentAt?: number;
  replay?: { at: number; attempts: number; reproduced: number };
  /** When the person settled for the fix; null when they took that back */
  settledAt?: number | null;
  /** The latest Look again: a fresh shot of the measured section */
  look?: { at: number; path: string; region: { x: number; y: number; width: number; height: number } };
}

export interface DesignIssueView {
  id: string;
  title: string;
  severity: "high" | "medium" | "low";
  basis: "measured" | "opinion";
  why: string;
  fix: string;
  url: string;
  /** Every page the same measurements were taken on; `url` is the first */
  pages?: string[];
  viewports: string[];
  facts: { id: string; kind: string; message: string; value: string; expected: string; basis: "tokens" | "page"; selector: string; sample: string; token?: string; boxes?: { x: number; y: number; w: number; h: number }[] }[];
  /** The token pair (or token) all its measurements share: fix it once there */
  token?: string;
  crop: string | null;
  shot: string | null;
  /** Component drift: the established component on other pages, to set beside this one */
  compare?: { crop: string; url: string; label: string } | null;
}

/** The plan a run wrote or reused (gremlin.plan.json, PRD §9.11) */
export interface PlanView {
  app: string;
  /** The origin the plan was made for */
  origin?: string;
  /** Facts measured while mapping, the model's reading of the app, and what the team confirmed */
  profile?: {
    measured: { routing: "hash" | "path"; screens: number; movingParts: boolean; media: string[]; signIn: boolean; stepMs?: number };
    audience: string;
    character: string;
    intentional: string[];
    intended: string[];
    reviewed?: boolean;
  };
  features: {
    id: string;
    name: string;
    purpose: string;
    pages: string[];
    dependsOn: string[];
    scenarios: {
      id: string; title: string; goal: string; success: string; kind: "happy" | "edge" | "hostile"; risk: "high" | "medium" | "low";
      /** Unticked by the team: not run */
      skip?: boolean;
      /** Added by the team */
      byTeam?: boolean;
    }[];
  }[];
  questions: { id: string; question: string; why: string; default: string; answer?: string; claim?: { page: string; claim: string } }[];
}

/** What the team decided when they checked the plan */
export interface PlanReviewBody {
  answers: { id: string; answer: string }[];
  skip: string[];
  added: { feature: string; title: string }[];
  intended: string[];
  audience: string;
  character: string;
}

/** What happened to each feature by the end of the run (plan-result.json) */
export interface PlanResultView {
  app: string;
  planned: boolean;
  reused: boolean;
  features: {
    id: string;
    name: string;
    status: "ok" | "broken" | "blocked" | "not-reached";
    coverage: { seen: number; tried: number; screens: number };
    scenarios: { id: string; title: string; kind: "happy" | "edge" | "hostile"; ended: string; steps: number }[];
    findings: string[];
    blockedBy?: string[];
  }[];
  unplanned: string[];
}

/** The learned design system, as counted at the end of the design pass */
export interface DesignSystemView {
  variants: number;
  drift: number;
  screens: number;
  /** Text tokens on surface tokens under WCAG AA, checked in code, with the pages it was measured on */
  tokenContrast?: { text: string; surface: string; ratio: number; fails: "body" | "all"; seenOn: string[] }[];
  /** The token files used, and whether Gremlin found them itself */
  reference?: { sources: string[]; auto: boolean };
}
