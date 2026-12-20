import type { DesignIssueView, FindingView, FixRecordView, GraphView, ModelCallView, PlanReviewBody, PlanView, RunSummary } from "./types";

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

/** The server's write token, given to this page in a meta tag (PRD §15.4). */
const TOKEN = typeof document !== "undefined" ? (document.querySelector('meta[name="gremlin-token"]')?.getAttribute("content") ?? "") : "";

function post(url: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { "x-gremlin-token": TOKEN };
  if (body !== undefined) headers["content-type"] = "application/json";
  return fetch(url, { method: "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

export const api = {
  status: () => fetch("/api/status").then((r) => json<{ brain: "direct" | "opencode" | "off"; keySet: boolean }>(r)),
  check: (url: string) => fetch(`/api/check?url=${encodeURIComponent(url)}`).then((r) => json<{ ok: boolean; status?: number; error?: string }>(r)),
  /** Where Gremlin is pointed for this project, and who chose it (PRD §15.4) */
  target: () => fetch("/api/target").then((r) => json<{ target: { url: string; from: string; at: string } | null; suggested: string | null }>(r)),
  runs: () => fetch("/api/runs").then((r) => json<{ runs: RunSummary[] }>(r)).then((d) => d.runs),
  run: (id: string) => fetch(`/api/runs/${id}`).then((r) => json<RunSummary>(r)),
  findings: (id: string) => fetch(`/api/runs/${id}/findings`).then((r) => json<{ findings: FindingView[] }>(r)).then((d) => d.findings),
  graph: (id: string) => fetch(`/api/runs/${id}/graph`).then((r) => json<GraphView>(r)),
  /** A run's design issues as saved (design.json): every page each one was measured on */
  design: (id: string) => fetch(`/api/runs/${id}/design`).then((r) => json<{ issues: DesignIssueView[] }>(r)).then((d) => d.issues),
  ledger: (id: string) => fetch(`/api/runs/${id}/ledger`).then((r) => json<{ calls: ModelCallView[] }>(r)).then((d) => d.calls),
  startRun: (body: Record<string, unknown>) =>
    post("/api/runs", body).then((r) => json<RunSummary>(r)),
  stopRun: (id: string) => post(`/api/runs/${id}/stop`).then((r) => json<{ ok: boolean }>(r)),
  verdict: (runId: string, findingId: string, body: { decision: string; note?: string; severityOverride?: string; ignoreSimilar?: boolean }) =>
    post(`/api/findings/${findingId}/verdict?runId=${encodeURIComponent(runId)}`, body).then((r) => json<FindingView>(r)),
  replay: (runId: string, findingId: string) =>
    post(`/api/findings/${findingId}/replay?runId=${encodeURIComponent(runId)}`).then((r) =>
      json<{ attempts: number; reproduced: number }>(r),
    ),
  /** Hand a finding or design issue to the coding agent's session (the Fix button). The prompt always comes back, to copy when no session is open. */
  fix: async (runId: string, body: { kind: "finding" | "design"; id: string; note?: string; send?: boolean; followUp?: boolean }) => {
    const r = await post(`/api/runs/${encodeURIComponent(runId)}/fix`, body);
    const d = (await r.json().catch(() => ({}))) as { prompt?: string; sent?: boolean; error?: string; code?: string };
    if (!d.prompt) throw new Error(d.error ?? `Request failed (${r.status})`);
    return { prompt: d.prompt, sent: d.sent === true, error: d.error ?? null, code: d.code ?? null };
  },
  /** Settle for a fix (accept it), or take that back */
  settle: (runId: string, id: string, settled: boolean) => post(`/api/runs/${encodeURIComponent(runId)}/fix/settle`, { id, settled }).then((r) => json<{ record: FixRecordView }>(r)),
  /** Shoot the section a design issue was measured in, as the app is now */
  look: (runId: string, issueId: string) =>
    post(`/api/runs/${encodeURIComponent(runId)}/design/${encodeURIComponent(issueId)}/look`, {}).then((r) => json<{ look: NonNullable<FixRecordView["look"]> }>(r)),
  /** When each fix went to the agent, and each finding's latest replay */
  fixes: (runId: string) => fetch(`/api/runs/${encodeURIComponent(runId)}/fixes`).then((r) => json<{ fixes: Record<string, FixRecordView> }>(r)).then((d) => d.fixes),
  /** A run's learned design system, and whether the project has accepted one (PRD §15.6) */
  designSystem: (runId: string) =>
    fetch(`/api/design-system?runId=${encodeURIComponent(runId)}`).then((r) => json<{ runId: string | null; system: unknown | null; accepted: boolean }>(r)),
  /** Accept a run's learned system into the project: gremlin.design.json and DESIGN.md */
  acceptDesignSystem: (runId: string) => post("/api/design-system/accept", { runId }).then((r) => json<{ files: string[]; runId: string }>(r)),
  /** Keep one drift issue's style as an intended variant of the accepted system */
  acceptVariant: (runId: string, issueId: string) => post("/api/design-system/variant", { runId, issueId }).then((r) => json<{ ok: boolean }>(r)),
  /** The project's plan (gremlin.plan.json), or null before the first plan */
  plan: () => fetch("/api/plan").then((r) => json<{ plan: PlanView | null; errors: string[]; file: string }>(r)),
  /** Save the team's check of the plan; runs follow it, nothing waits for it */
  reviewPlan: (body: PlanReviewBody) => post("/api/plan/review", body).then((r) => json<{ plan: PlanView; declared: string[]; unknown: string[] }>(r)),
  /** Write the static report (a POST: it writes files) and return its artifact URL. */
  report: (runId: string) =>
    post(`/api/runs/${encodeURIComponent(runId)}/report`).then((r) => json<{ htmlPath: string; url: string }>(r)),
};

export function artifactUrl(runId: string, relPath: string): string {
  return `/artifacts/${runId}/${relPath.split("\\").join("/")}`;
}
