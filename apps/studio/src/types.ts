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
  verdict?: { decision: string; note?: string; at: string };
}

export interface ModelCallView {
  id: string;
  task: string;
  servedModel: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  latencyMs: number;
  tokensPerSec: number | null;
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
