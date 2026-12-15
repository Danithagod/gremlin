/**
 * Static HTML report (PRD 16.7.7). One self-contained file that opens from disk: evidence
 * is linked relatively inside the run folder, so the folder can be zipped and shared.
 */

import fs from "node:fs";
import path from "node:path";
import type { Finding } from "@gremlin/core";

const TOKENS = `
  --hangar:#E7EAEC; --panel:#F6F7F8; --ink:#17233A; --ink-soft:#4A5768;
  --rivet:#B4BCC4; --blueprint:#2447B8; --tag-red:#C8281E; --tag-yellow:#E3A917;
  --tag-green:#2E7D4F; --primer:#B9C24B;
`;

const CSS = `
  :root{${TOKENS}}
  *{box-sizing:border-box}
  body{margin:0;background:var(--hangar);color:var(--ink);
    font-family:B612,system-ui,sans-serif;font-size:15px;line-height:1.55}
  .wrap{max-width:980px;margin:0 auto;padding:32px 24px 64px}
  header{border-bottom:2px solid var(--ink);padding-bottom:16px;margin-bottom:24px}
  .brand{display:flex;align-items:center;gap:10px;font-family:"Barlow Condensed",system-ui,sans-serif;
    font-size:28px;font-weight:600;letter-spacing:.02em}
  .mark{width:16px;height:16px;background:var(--primer);border:1.5px solid var(--ink);border-radius:2px}
  .muted{color:var(--ink-soft)}
  h1{font-family:"Barlow Condensed",system-ui,sans-serif;font-size:40px;font-weight:600;margin:16px 0 8px}
  h2{font-family:"Barlow Condensed",system-ui,sans-serif;font-size:24px;font-weight:600;margin:40px 0 12px;
    border-bottom:1px solid var(--rivet);padding-bottom:6px}
  .counts{display:flex;gap:24px;flex-wrap:wrap;margin:16px 0}
  .count{background:var(--panel);border:1px solid var(--rivet);padding:12px 16px;min-width:120px}
  .count b{display:block;font-family:"Barlow Condensed",system-ui,sans-serif;font-size:32px;font-weight:600;font-variant-numeric:tabular-nums}
  .tag{display:inline-flex;align-items:center;gap:8px;background:var(--panel);border:1px solid var(--rivet);
    border-left-width:4px;padding:8px 12px;font-family:"B612 Mono",monospace;font-size:12px}
  .tag.red{border-left-color:var(--tag-red)} .tag.yellow{border-left-color:var(--tag-yellow)}
  .tag.green{border-left-color:var(--tag-green)} .tag.grey{border-left-color:var(--rivet)}
  .finding{background:var(--panel);border:1px solid var(--rivet);margin:20px 0;padding:20px}
  .finding h3{margin:0 0 4px;font-size:18px;line-height:1.35}
  .finding .id{font-family:"Barlow Condensed",system-ui,sans-serif;font-size:20px;font-weight:600;letter-spacing:.03em}
  .grid2{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:12px 0}
  .box{background:#fff;border:1px solid var(--rivet);padding:12px}
  .box h4{margin:0 0 6px;font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:var(--ink-soft)}
  pre,code,.mono{font-family:"B612 Mono",monospace;font-size:12.5px}
  pre{background:#fff;border:1px solid var(--rivet);padding:12px;overflow:auto;max-height:320px}
  ol.steps{margin:8px 0 0;padding-left:22px}
  .evidence{display:flex;gap:12px;flex-wrap:wrap;margin-top:12px}
  .shot{border:1px solid var(--rivet);padding:4px;background:#fff}
  .shot img{display:block;max-width:420px;width:100%;height:auto}
  .shot span{display:block;font-size:11px;color:var(--ink-soft);padding-top:4px}
  table{width:100%;border-collapse:collapse;background:var(--panel)}
  th,td{text-align:left;padding:8px 12px;border-bottom:1px solid var(--rivet);vertical-align:top}
  th{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--ink-soft)}
  .verdict{font-weight:700}
  @media print{body{background:#fff}.finding{break-inside:avoid}}
`;

const escapeHtml = (s: string): string =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Evidence paths are stored with the platform separator; HTML needs forward slashes. */
const webPath = (p: string): string => p.split("\\").join("/");

function tagClass(f: Finding): string {
  if (f.status === "confirmed") return "red";
  if (f.status === "flaky") return "yellow";
  if (f.status === "not-reproduced") return "grey";
  return "grey";
}

export interface ReportInput {
  runId: string;
  runFolder: string;
  url: string;
  findings: Finding[];
  totals: { steps: number; surfaces: number; signals: number; modelCalls: number; durationMs: number };
  unexercised: { label: string; reason: string }[];
  ledger: { task: string; servedModel: string | null; latencyMs: number; tokensPerSec: number | null; cached: boolean; ok: boolean }[];
  config: unknown;
}

export function buildReportHtml(input: ReportInput): string {
  const confirmed = input.findings.filter((f) => f.status === "confirmed");
  const flaky = input.findings.filter((f) => f.status === "flaky");
  const reviewed = input.findings.filter((f) => f.verdict);
  const realBugs = reviewed.filter((f) => f.verdict?.decision === "bug");
  const precision = reviewed.length ? Math.round((realBugs.length / reviewed.length) * 100) : null;

  const findingsHtml = input.findings
    .map((f) => {
      const shots = f.evidence
        .filter((e) => e.kind === "screenshot")
        .slice(0, 2)
        .map(
          (e) => `<div class="shot"><img src="${escapeHtml(webPath(e.path))}" alt="${escapeHtml(f.id)} evidence">
          <span class="mono">${escapeHtml(webPath(e.path))}</span></div>`,
        )
        .join("");
      const script = f.repro
        ? `<p class="mono muted">Reproduction: ${escapeHtml(webPath(f.repro.scriptPath))} — reproduced ${f.repro.reproduced} of ${f.repro.attempts}</p>`
        : "";
      return `<article class="finding">
        <div class="tag ${tagClass(f)}"><span class="id">${escapeHtml(f.id)}</span> ${escapeHtml(f.status)} · ${escapeHtml(f.severity)}</div>
        <h3>${escapeHtml(f.title)}</h3>
        <div class="grid2">
          <div class="box"><h4>Expected</h4>${escapeHtml(f.expected)}</div>
          <div class="box"><h4>What happened</h4>${escapeHtml(f.actual)}</div>
        </div>
        <h4>Steps to reproduce</h4>
        <ol class="steps">${f.steps.map((s) => `<li>${escapeHtml(s)}</li>`).join("")}</ol>
        ${script}
        ${shots ? `<div class="evidence">${shots}</div>` : ""}
        ${f.verdict ? `<p class="verdict">Reviewer: ${escapeHtml(f.verdict.decision)}${f.verdict.note ? ` — ${escapeHtml(f.verdict.note)}` : ""}</p>` : ""}
      </article>`;
    })
    .join("");

  const ledgerHtml = input.ledger.length
    ? `<table><thead><tr><th>Task</th><th>Model</th><th>Latency</th><th>Tokens/s</th><th>Cached</th></tr></thead><tbody>
      ${input.ledger
        .map(
          (c) =>
            `<tr><td>${escapeHtml(c.task)}</td><td class="mono">${escapeHtml(c.servedModel ?? "—")}</td><td>${c.latencyMs} ms</td><td>${c.tokensPerSec ?? "—"}</td><td>${c.cached ? "yes" : "no"}</td></tr>`,
        )
        .join("")}
      </tbody></table>`
    : `<p class="muted">No model calls in this run (the model was off).</p>`;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Gremlin report — ${escapeHtml(input.url)}</title>
<style>
@font-face{font-family:B612;src:url("fonts/b612-regular.woff2") format("woff2");font-weight:400;font-display:swap}
@font-face{font-family:B612;src:url("fonts/b612-bold.woff2") format("woff2");font-weight:700;font-display:swap}
@font-face{font-family:"B612 Mono";src:url("fonts/b612-mono.woff2") format("woff2");font-display:swap}
@font-face{font-family:"Barlow Condensed";src:url("fonts/barlow-condensed-600.woff2") format("woff2");font-weight:600;font-display:swap}
${CSS}
</style></head>
<body><div class="wrap">
<header>
  <div class="brand"><span class="mark"></span>Gremlin</div>
  <div class="muted mono">${escapeHtml(input.runId)}</div>
</header>
<h1>What the gremlin broke</h1>
<p class="muted">Exploratory test of <span class="mono">${escapeHtml(input.url)}</span></p>
<div class="counts">
  <div class="count"><b>${confirmed.length}</b>confirmed</div>
  <div class="count"><b>${flaky.length}</b>flaky</div>
  <div class="count"><b>${input.totals.surfaces}</b>screens</div>
  <div class="count"><b>${input.totals.steps}</b>steps</div>
  <div class="count"><b>${(input.totals.durationMs / 60000).toFixed(1)}m</b>run time</div>
  <div class="count"><b>${input.totals.modelCalls}</b>model calls</div>
  ${precision !== null ? `<div class="count"><b>${precision}%</b>reviewed as real bugs</div>` : ""}
</div>

<h2>Findings</h2>
${findingsHtml || `<p class="muted">No findings were raised in this run.</p>`}

<h2>Deliberately not exercised</h2>
${
  input.unexercised.length
    ? `<table><thead><tr><th>Action</th><th>Why</th></tr></thead><tbody>${input.unexercised
        .map((u) => `<tr><td>${escapeHtml(u.label)}</td><td>${escapeHtml(u.reason)}</td></tr>`)
        .join("")}</tbody></table>`
    : `<p class="muted">Every discovered action was exercised.</p>`
}

<h2>Model calls</h2>
${ledgerHtml}

<h2>Run configuration</h2>
<pre>${escapeHtml(JSON.stringify(input.config, null, 2))}</pre>
<p class="muted">Generated by Gremlin. Evidence files live next to this report.</p>
</div></body></html>`;
}

/** Write report.html into the run folder and copy fonts next to it. */
export function writeReport(runFolder: string, html: string, fontDir: string): string {
  const out = path.join(runFolder, "report.html");
  fs.writeFileSync(out, html);
  const target = path.join(runFolder, "fonts");
  if (fs.existsSync(fontDir)) {
    fs.mkdirSync(target, { recursive: true });
    for (const f of fs.readdirSync(fontDir)) {
      fs.copyFileSync(path.join(fontDir, f), path.join(target, f));
    }
  }
  return out;
}
