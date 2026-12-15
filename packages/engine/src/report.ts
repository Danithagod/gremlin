/**
 * Static HTML report (PRD 16.7.7). One self-contained file that opens from disk: evidence
 * is linked relatively inside the run folder, so the folder can be zipped and shared.
 * Styled to match the Studio: warm paper, deep ink, a loud primer-lime gremlin.
 */

import fs from "node:fs";
import path from "node:path";
import type { Finding } from "@gremlin/core";

const GREMLIN_SVG = `<svg class="mark" viewBox="0 0 64 64" aria-hidden="true">
  <rect x="2.5" y="2.5" width="59" height="59" rx="15" fill="#c7ec4a" stroke="#141b2e" stroke-width="3"/>
  <path d="M18.8 21.6 L10.4 6.2 L25 15.3 Q32 13.5 39 15.3 L53.6 6.2 L45.2 21.6 Q51.6 27.8 50.7 37.2 Q48.6 51.4 32 55.2 Q15.4 51.4 13.3 37.2 Q12.4 27.8 18.8 21.6 Z" fill="#141b2e"/>
  <path d="M15.4 11.6 L20.4 19.6 L17.1 20.8 Z" fill="#c7ec4a"/>
  <path d="M48.6 11.6 L43.6 19.6 L46.9 20.8 Z" fill="#c7ec4a"/>
  <circle cx="25.6" cy="31.4" r="5.4" fill="#c7ec4a"/>
  <circle cx="27.3" cy="32.3" r="2.4" fill="#141b2e"/>
  <circle cx="39.5" cy="30.8" r="4.2" fill="#c7ec4a"/>
  <circle cx="40.5" cy="31.4" r="1.8" fill="#141b2e"/>
  <path d="M22.6 41.4 L27 45 L31.4 41.7 L35.8 45 L40 41.4 L43.4 43.1" fill="none" stroke="#c7ec4a" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const CSS = `
  :root{
    --paper:#f6f3e9; --card:#fffdf7; --ink:#141b2e; --ink-soft:#565e6e;
    --border:rgba(20,27,46,.14); --primer:#c7ec4a; --blueprint:#2447b8;
    --tag-red:#c8281e; --tag-yellow:#e3a917; --tag-green:#2e7d4f; --tape:#101625;
  }
  *{box-sizing:border-box}
  body{margin:0;color:var(--ink);font-family:B612,system-ui,sans-serif;font-size:14px;line-height:1.6;
    background-color:var(--paper);
    background-image:radial-gradient(rgba(20,27,46,.1) 1px,transparent 1px);background-size:22px 22px}
  .topbar{height:4px;background:var(--primer)}
  .wrap{max-width:1000px;margin:0 auto;padding:28px 24px 72px}
  header{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:18px}
  .brand{display:flex;align-items:center;gap:10px;font-family:"Barlow Condensed",system-ui,sans-serif;
    font-size:28px;font-weight:600;letter-spacing:-.01em;line-height:1}
  .mark{width:34px;height:34px;flex:none;transform:rotate(-3deg);filter:drop-shadow(2px 2px 0 var(--ink))}
  .annotation{font-family:"B612 Mono",monospace;font-size:10.5px;letter-spacing:.14em;text-transform:uppercase;color:var(--ink-soft)}
  .pill{display:inline-flex;flex:none;align-items:center;gap:6px;border:1px solid var(--border);background:var(--card);
    border-radius:999px;padding:4px 10px;font-family:"B612 Mono",monospace;font-size:10.5px;letter-spacing:.06em;white-space:nowrap}
  .dot{width:6px;height:6px;border-radius:50%;background:var(--primer);box-shadow:0 0 0 1px var(--ink)}
  h1{font-family:"Barlow Condensed",system-ui,sans-serif;font-size:52px;font-weight:600;line-height:.95;
    letter-spacing:-.01em;margin:10px 0 8px}
  h1 .soft{color:var(--ink-soft);display:block}
  .mark-word{position:relative;display:inline-block;isolation:isolate}
  .mark-word::after{content:"";position:absolute;left:-.06em;right:-.06em;bottom:.08em;height:.32em;
    background:var(--primer);z-index:-1;border-radius:2px;transform:rotate(-1deg)}
  .lede{max-width:62ch;color:var(--ink-soft);margin:0 0 6px;font-size:14px}
  .runline{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:18px}
  .runline code{font-family:"B612 Mono",monospace;font-size:11.5px;background:var(--card);border:1px solid var(--border);
    border-radius:8px;padding:3px 8px}
  h2{font-family:"Barlow Condensed",system-ui,sans-serif;font-size:28px;font-weight:600;margin:34px 0 12px;
    display:flex;align-items:center;gap:8px}
  h2::before{content:"";width:8px;height:8px;border-radius:2px;background:var(--primer);box-shadow:0 0 0 1px var(--ink)}
  .counts{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px;margin:16px 0 6px}
  .count{background:var(--card);border:1px solid var(--border);border-radius:16px;padding:12px 14px}
  .count b{display:block;font-family:"Barlow Condensed",system-ui,sans-serif;font-size:32px;line-height:1;
    font-weight:600;font-variant-numeric:tabular-nums;margin-bottom:6px}
  .count span{font-family:"B612 Mono",monospace;font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:var(--ink-soft)}
  .count.hot b{color:var(--tag-red)}
  .tag{display:inline-flex;align-items:center;gap:8px;background:var(--card);border:1px solid var(--border);
    border-left:5px solid var(--tag-grey,var(--border));border-radius:8px;padding:5px 10px;
    font-family:"B612 Mono",monospace;font-size:11px;letter-spacing:.04em;text-transform:uppercase}
  .tag .id{font-weight:700}
  .tag.red{border-left-color:var(--tag-red)} .tag.yellow{border-left-color:var(--tag-yellow)}
  .tag.green{border-left-color:var(--tag-green)} .tag.grey{border-left-color:#8a93a3}
  .finding{position:relative;background:var(--card);border:1px solid var(--border);border-radius:18px;
    margin:16px 0;padding:18px 20px 20px;overflow:hidden}
  .finding::before{content:"";position:absolute;left:0;top:0;bottom:0;width:5px;background:#8a93a3}
  .finding.red::before{background:var(--tag-red)} .finding.yellow::before{background:var(--tag-yellow)}
  .finding.green::before{background:var(--tag-green)}
  .finding h3{margin:10px 0 2px;font-size:17px;line-height:1.4;overflow-wrap:anywhere}
  .box,ol.steps li,.lede,td,.finding .meta{overflow-wrap:anywhere}
  .finding .meta{font-family:"B612 Mono",monospace;font-size:10.5px;letter-spacing:.1em;text-transform:uppercase;color:var(--ink-soft)}
  .grid2{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:12px 0}
  .box{background:rgba(246,243,233,.6);border:1px solid var(--border);border-radius:12px;padding:10px 12px}
  .box.bad{border-color:rgba(200,40,30,.25);background:rgba(200,40,30,.045)}
  .box h4{margin:0 0 4px;font-family:"B612 Mono",monospace;font-size:10px;letter-spacing:.12em;
    text-transform:uppercase;color:var(--ink-soft)}
  .box.bad h4{color:var(--tag-red)}
  pre,code,.mono{font-family:"B612 Mono",monospace;font-size:12px}
  pre{background:var(--tape);color:#e4ecd4;border-radius:12px;padding:14px;overflow:auto;max-height:340px;
    border:1px solid rgba(20,27,46,.25)}
  ol.steps{margin:6px 0 0;padding-left:0;list-style:none;counter-reset:step}
  ol.steps li{counter-increment:step;position:relative;padding-left:30px;margin:5px 0}
  ol.steps li::before{content:counter(step);position:absolute;left:0;top:1px;width:20px;height:20px;
    display:flex;align-items:center;justify-content:center;border-radius:6px;background:var(--primer);
    color:var(--ink);font-family:"B612 Mono",monospace;font-size:10.5px;font-weight:700;
    box-shadow:0 0 0 1px rgba(20,27,46,.6)}
  .evidence{display:flex;gap:12px;flex-wrap:wrap;margin-top:14px}
  .shot{border:1px solid var(--border);border-radius:10px;padding:5px;background:var(--card);
    box-shadow:3px 3px 0 var(--ink)}
  .shot img{display:block;max-width:420px;width:100%;height:auto;border-radius:6px;border:1px solid var(--border)}
  .shot span{display:block;font-family:"B612 Mono",monospace;font-size:10px;color:var(--ink-soft);padding-top:5px}
  .stamp{display:inline-block;margin-top:12px;border:2.5px solid var(--tag-red);border-radius:8px;
    padding:4px 10px;font-family:"Barlow Condensed",system-ui,sans-serif;font-size:19px;font-weight:600;
    letter-spacing:.12em;text-transform:uppercase;transform:rotate(-2deg);color:var(--tag-red);background:rgba(255,253,247,.7)}
  .stamp.clear{border-color:var(--tag-green);color:var(--tag-green)}
  .stamp.other{border-color:#8a93a3;color:#565e6e}
  table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--border);
    border-radius:14px;overflow:hidden}
  th,td{text-align:left;padding:9px 12px;border-bottom:1px dashed var(--border);vertical-align:top}
  tr:last-child td{border-bottom:0}
  th{font-family:"B612 Mono",monospace;font-size:10px;text-transform:uppercase;letter-spacing:.12em;
    color:var(--ink-soft);background:rgba(20,27,46,.035)}
  td{font-size:13px}
  .muted{color:var(--ink-soft)}
  footer{margin-top:36px;padding-top:14px;border-top:1px dashed var(--border);display:flex;
    justify-content:space-between;gap:12px;flex-wrap:wrap;font-family:"B612 Mono",monospace;
    font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:var(--ink-soft)}
  @media (max-width:640px){.grid2{grid-template-columns:1fr}h1{font-size:40px}.wrap{padding:20px 16px 48px}}
  @media print{body{background:#fff}.finding,.shot{box-shadow:none}.finding{break-inside:avoid}}
`;

const escapeHtml = (s: string): string =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Evidence paths are stored with the platform separator; HTML needs forward slashes. */
const webPath = (p: string): string => p.split("\\").join("/");

function tagClass(f: Finding): string {
  if (f.verdict?.decision === "not-a-bug") return "green";
  if (f.verdict?.decision === "bug") return "red";
  if (f.status === "confirmed") return "red";
  if (f.status === "flaky") return "yellow";
  return "grey";
}

function stampHtml(f: Finding): string {
  if (!f.verdict) return "";
  const decision = f.verdict.decision;
  const label = decision === "bug" ? "Bug confirmed" : decision === "not-a-bug" ? "Cleared" : decision === "duplicate" ? "Duplicate" : "Needs info";
  const tone = decision === "bug" ? "" : decision === "not-a-bug" ? " clear" : " other";
  return `<div class="stamp${tone}">${escapeHtml(label)}${f.verdict.note ? ` <span class="mono" style="font-size:10px;letter-spacing:.02em;text-transform:none">— ${escapeHtml(f.verdict.note)}</span>` : ""}</div>`;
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
          <span>${escapeHtml(webPath(e.path))}</span></div>`,
        )
        .join("");
      const script = f.repro
        ? `<p class="mono muted">Reproduction: ${escapeHtml(webPath(f.repro.scriptPath))} — reproduced ${f.repro.reproduced} of ${f.repro.attempts}</p>`
        : "";
      const tone = tagClass(f);
      return `<article class="finding ${tone === "red" ? "red" : tone === "yellow" ? "yellow" : tone === "green" ? "green" : ""}">
        <div class="tag ${tone}"><span class="id">${escapeHtml(f.id)}</span> ${escapeHtml(f.status)} · ${escapeHtml(f.severity)}</div>
        <h3>${escapeHtml(f.title)}</h3>
        <div class="meta">confidence ${Math.round(f.confidence * 100)}% · ${escapeHtml(f.category)}</div>
        <div class="grid2">
          <div class="box"><h4>Expected</h4>${escapeHtml(f.expected)}</div>
          <div class="box bad"><h4>What happened</h4>${escapeHtml(f.actual)}</div>
        </div>
        <h4 class="annotation">Steps to reproduce</h4>
        <ol class="steps">${f.steps.map((s) => `<li>${escapeHtml(s)}</li>`).join("")}</ol>
        ${script}
        ${stampHtml(f)}
        ${shots ? `<div class="evidence">${shots}</div>` : ""}
      </article>`;
    })
    .join("");

  const ledgerHtml = input.ledger.length
    ? `<table><thead><tr><th>Task</th><th>Model</th><th>Latency</th><th>Tokens/s</th><th>Cached</th></tr></thead><tbody>
      ${input.ledger
        .map(
          (c) =>
            `<tr><td class="mono">${escapeHtml(c.task)}</td><td class="mono">${escapeHtml(c.servedModel ?? "—")}</td><td>${c.latencyMs} ms</td><td>${c.tokensPerSec ?? "—"}</td><td>${c.cached ? "yes" : "no"}</td></tr>`,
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
<body><div class="topbar"></div><div class="wrap">
<header>
  <div>
    <div class="brand">${GREMLIN_SVG}Gremlin</div>
    <div class="annotation" style="margin-top:8px">exploratory test report</div>
  </div>
  <span class="pill"><span class="dot"></span>mischief, verified</span>
</header>
<h1>What the <span class="mark-word">gremlin</span> broke.<span class="soft">Findings, evidence and what it left alone.</span></h1>
<p class="lede">Every finding below was re-checked in a clean browser before it reached this page. Evidence files live next to this report.</p>
<div class="runline">
  <span class="annotation">target</span><code>${escapeHtml(input.url)}</code>
  <span class="annotation" style="margin-left:6px">run</span><code>${escapeHtml(input.runId)}</code>
</div>
<div class="counts">
  <div class="count hot"><b>${confirmed.length}</b><span>confirmed</span></div>
  <div class="count"><b>${flaky.length}</b><span>flaky</span></div>
  <div class="count"><b>${input.totals.surfaces}</b><span>screens</span></div>
  <div class="count"><b>${input.totals.steps}</b><span>steps</span></div>
  <div class="count"><b>${(input.totals.durationMs / 60000).toFixed(1)}m</b><span>run time</span></div>
  <div class="count"><b>${input.totals.modelCalls}</b><span>model calls</span></div>
  ${precision !== null ? `<div class="count"><b>${precision}%</b><span>reviewed as real bugs</span></div>` : ""}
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
<footer><span>Generated by Gremlin · evidence files live next to this report</span><span>gremlins: aviation folklore since the 1920s</span></footer>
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
