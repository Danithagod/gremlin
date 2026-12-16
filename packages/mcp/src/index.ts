/**
 * Gremlin as an MCP server (PRD 7.3, 15.2). Lets a coding agent release a gremlin, read the
 * confirmed findings with their reproduction steps, fix them, and replay to confirm.
 * Results are compact text and file paths; never screenshots or large logs inline.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { defaultBaseDir } from "@gremlin/core";
import { RunManager } from "@gremlin/server";

const text = (body: string) => ({ content: [{ type: "text" as const, text: body }] });

const SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 } as Record<string, number>;

export async function startMcpServer(baseDir = defaultBaseDir(process.cwd())): Promise<void> {
  const manager = new RunManager(baseDir);
  const server = new McpServer({ name: "gremlin", version: "0.1.0" });

  server.tool(
    "gremlin_run",
    "Release Gremlin on a web app you own. Returns a run ID immediately; the run continues in the background. Then poll gremlin_status, read gremlin_findings (status=confirmed), fix the bugs, and call gremlin_replay to confirm the fix.",
    {
      url: z.string().describe("The app to test, e.g. http://localhost:3000"),
      mode: z.array(z.enum(["explore", "chaos", "soak"])).optional().describe("Default: explore, chaos, soak"),
      steps: z.number().int().min(1).max(2000).optional(),
      time: z.number().int().min(1).max(60).optional().describe("Time budget in minutes"),
    },
    async ({ url, mode, steps, time }) => {
      const summary = await manager.startRun({ url, modes: mode, steps, timeMs: time ? time * 60_000 : undefined });
      return text(
        `Run started: ${summary.runId}\nTarget: ${summary.url}\nPoll gremlin_status with runId=${summary.runId} until status is completed.`,
      );
    },
  );

  server.tool(
    "gremlin_status",
    "Progress of a Gremlin run: phase, budgets used, and how many findings are confirmed, flaky or not reproduced.",
    { runId: z.string() },
    async ({ runId }) => {
      const summary = manager.readSummary(runId);
      if (!summary) return text(`No run called ${runId}.`);
      const findings = manager.findings(runId);
      const by = (status: string) => findings.filter((f) => f.status === status).length;
      return text(
        [
          `Run ${summary.runId}: ${summary.status}`,
          `Target: ${summary.url}`,
          `Steps: ${summary.steps} · screens: ${summary.surfaces} · signals: ${summary.signals} · model calls: ${summary.modelCalls}`,
          `Findings: ${findings.length} (${by("confirmed")} confirmed, ${by("flaky")} flaky, ${by("not-reproduced")} not reproduced)`,
          summary.error ? `Error: ${summary.error}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      );
    },
  );

  server.tool(
    "gremlin_findings",
    "Compact list of a run's findings: ID, title, severity, status, and one line of what happened. Filter with status=confirmed to see only bugs that reproduced.",
    {
      runId: z.string(),
      status: z.enum(["confirmed", "flaky", "not-reproduced", "candidate"]).optional(),
      minSeverity: z.enum(["critical", "high", "medium", "low"]).optional(),
    },
    async ({ runId, status, minSeverity }) => {
      const all = manager.findings(runId);
      const filtered = all
        .filter((f) => (status ? f.status === status : true))
        .filter((f) => (minSeverity ? SEVERITY_ORDER[f.severity]! <= SEVERITY_ORDER[minSeverity]! : true))
        .sort((a, b) => SEVERITY_ORDER[a.severity]! - SEVERITY_ORDER[b.severity]!);
      if (!filtered.length) return text(`No findings match in run ${runId}.`);
      return text(
        filtered
          .map((f) => `${f.id} [${f.severity}/${f.status}] ${f.title}\n  ${f.actual.slice(0, 160)}`)
          .join("\n"),
      );
    },
  );

  server.tool(
    "gremlin_finding",
    "Full detail for one finding: expected, what happened, numbered steps, the path to the reproduction script, and evidence paths. Finding IDs such as GR-003 exist in every run, so pass runId whenever you have it.",
    {
      findingId: z.string().describe("e.g. GR-003"),
      runId: z.string().optional().describe("The run the finding belongs to; default: the newest run that has it"),
    },
    async ({ findingId, runId }) => {
      const found = manager.findFinding(findingId, runId);
      if (!found) return text(runId ? `No finding called ${findingId} in run ${runId}.` : `No finding called ${findingId}.`);
      const f = found.finding;
      const evidence = (f.evidence ?? []).map((e) => `  ${e.kind}: ${e.path}`).join("\n");
      return text(
        [
          `${f.id} — ${f.title}`,
          `Severity: ${f.severity} · status: ${f.status} · category: ${f.category} · confidence: ${Math.round(f.confidence * 100)}%`,
          `Run: ${found.runId}`,
          "",
          `Expected: ${f.expected}`,
          `What happened: ${f.actual}`,
          "",
          "Steps to reproduce:",
          ...(f.steps ?? []).map((s, i) => `  ${i + 1}. ${s}`),
          "",
          f.repro ? `Reproduction script: ${f.repro.scriptPath} (reproduced ${f.repro.reproduced} of ${f.repro.attempts})` : "No reproduction script.",
          evidence ? `Evidence:\n${evidence}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      );
    },
  );

  server.tool(
    "gremlin_replay",
    "Re-run a finding's reproduction script three times in fresh browsers. Use after a fix: if it no longer reproduces, the bug is gone.",
    {
      findingId: z.string(),
      runId: z.string().optional().describe("The run the finding belongs to; default: the newest run that has it"),
    },
    async ({ findingId, runId }) => {
      const result = await manager.replayFinding(findingId, runId);
      if (!result) return text(runId ? `No reproduction script for ${findingId} in run ${runId}.` : `No reproduction script for ${findingId}.`);
      return text(
        result.reproduced === 0
          ? `${findingId} did not reproduce in ${result.attempts} attempts. The fix looks good (or the bug is intermittent).`
          : `${findingId} reproduced ${result.reproduced} of ${result.attempts} attempts. It is still there.`,
      );
    },
  );

  server.tool(
    "gremlin_verdict",
    "Record a human or agent decision on a finding. Saved to the eval set so Gremlin's precision is measurable and future triage can learn the project's bar. Pass runId whenever you have it; IDs repeat across runs.",
    {
      findingId: z.string(),
      decision: z.enum(["bug", "not-a-bug", "duplicate", "needs-info"]),
      note: z.string().optional(),
      severityOverride: z.enum(["critical", "high", "medium", "low"]).optional(),
      ignoreSimilar: z.boolean().optional().describe("With not-a-bug: suppress similar findings on future runs"),
      runId: z.string().optional().describe("The run the finding belongs to; default: the newest run that has it"),
    },
    async ({ findingId, decision, note, severityOverride, ignoreSimilar, runId }) => {
      const finding = manager.recordVerdict(
        findingId,
        { decision, note, severityOverride, ignoreSimilar },
        runId,
      );
      if (!finding) return text(runId ? `No finding called ${findingId} in run ${runId}.` : `No finding called ${findingId}.`);
      return text(`Recorded: ${findingId} is ${decision}${ignoreSimilar && decision === "not-a-bug" ? " (similar findings will be ignored)" : ""}.`);
    },
  );

  await server.connect(new StdioServerTransport());
}
