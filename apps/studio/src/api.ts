import type { FindingView, GraphView, ModelCallView, RunSummary } from "./types";

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  runs: () => fetch("/api/runs").then((r) => json<{ runs: RunSummary[] }>(r)).then((d) => d.runs),
  run: (id: string) => fetch(`/api/runs/${id}`).then((r) => json<RunSummary>(r)),
  findings: (id: string) => fetch(`/api/runs/${id}/findings`).then((r) => json<{ findings: FindingView[] }>(r)).then((d) => d.findings),
  graph: (id: string) => fetch(`/api/runs/${id}/graph`).then((r) => json<GraphView>(r)),
  ledger: (id: string) => fetch(`/api/runs/${id}/ledger`).then((r) => json<{ calls: ModelCallView[] }>(r)).then((d) => d.calls),
  startRun: (body: Record<string, unknown>) =>
    fetch("/api/runs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => json<RunSummary>(r)),
  stopRun: (id: string) => fetch(`/api/runs/${id}/stop`, { method: "POST" }).then((r) => json<{ ok: boolean }>(r)),
  verdict: (runId: string, findingId: string, body: { decision: string; note?: string; severityOverride?: string; ignoreSimilar?: boolean }) =>
    fetch(`/api/findings/${findingId}/verdict?runId=${encodeURIComponent(runId)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).then((r) => json<FindingView>(r)),
  replay: (runId: string, findingId: string) =>
    fetch(`/api/findings/${findingId}/replay?runId=${encodeURIComponent(runId)}`, { method: "POST" }).then((r) =>
      json<{ attempts: number; reproduced: number }>(r),
    ),
};

export function artifactUrl(runId: string, relPath: string): string {
  return `/artifacts/${runId}/${relPath.split("\\").join("/")}`;
}
