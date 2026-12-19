/**
 * Static HTML report (PRD 16.7.7). One self-contained file that opens from disk: evidence
 * is linked relatively inside the run folder, so the folder can be zipped and shared.
 * Styled to match the Studio (PRD 16): natural neutral greys, sage accent, clay for bugs.
 */

import fs from "node:fs";
import path from "node:path";
import type { DesignIssue, Finding } from "@gremlin/core";

const GREMLIN_SVG = `<svg class="mark" viewBox="0 0 44 44" aria-hidden="true">
  <circle cx="22" cy="22" r="21" fill="#2a2826"/>
  <path d="M31 14.5 A11 11 0 1 0 33 22 H24" fill="none" stroke="#f8f8f6" stroke-width="3.4" stroke-linecap="round"/>
  <circle cx="22" cy="22" r="3.4" fill="#9ea691"/>
</svg>`;

const CSS = `
  :root{
    --ground:#e9e8e4; --card:#fff; --paper:#f8f8f6; --muted:#f1efeb; --ink:#2a2826; --ink-soft:#67635f;
    --line:#dedcd7; --ring:#8b8784; --sage:#9ea691; --oat:#e2d9ca; --clay:#a85a3f;
    --soft:0 4px 14px rgba(60,55,45,.08);
  }
  *{box-sizing:border-box}
  body{margin:0;color:var(--ink);font-family:Mulish,system-ui,sans-serif;font-size:14px;line-height:1.6;background:var(--ground)}
  .topbar{display:none}
  .wrap{max-width:1000px;margin:0 auto;padding:16px 16px 64px}
  header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:16px;margin-bottom:12px;
    background:var(--card);border-radius:18px;box-shadow:var(--soft);padding:10px 14px}
  .brand{display:flex;align-items:center;gap:10px;font-size:18px;font-weight:700;line-height:1}
  .mark{width:30px;height:30px;flex:none}
  .annotation{font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--ink-soft)}
  .pill{display:inline-flex;flex:none;align-items:center;gap:6px;background:var(--muted);border-radius:999px;
    padding:4px 10px;font-size:12px;font-weight:600;color:var(--ink-soft);white-space:nowrap}
  .dot{width:7px;height:7px;border-radius:50%;background:var(--sage)}
  .intro{background:var(--card);border-radius:20px;box-shadow:var(--soft);padding:28px 28px 22px}
  h1{font-size:44px;font-weight:500;line-height:1.06;text-transform:uppercase;letter-spacing:.005em;margin:0 0 10px}
  h1 .soft{color:var(--ink-soft);display:block;font-size:.5em;line-height:1.3;margin-top:8px;text-transform:none;font-weight:400}
  .mark-word{font-weight:500}
  .lede{max-width:64ch;color:var(--ink-soft);margin:0 0 10px;font-size:15px}
  .runline{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:6px}
  .runline code{background:var(--muted);border-radius:8px;padding:3px 8px}
  h2{font-size:20px;font-weight:700;margin:30px 4px 12px}
  .counts{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;margin:16px 0 0}
  .count{background:var(--paper);border:1.5px solid var(--line);border-radius:14px;padding:12px 14px}
  .count b{display:block;font-size:28px;line-height:1.1;font-weight:600;font-variant-numeric:tabular-nums;margin-bottom:4px}
  .count span{font-size:12px;color:var(--ink-soft)}
  .count.hot b{color:var(--clay)}
  .tag{display:inline-flex;align-items:center;gap:8px;border-radius:6px;padding:2px 8px;background:var(--oat);
    font-size:11px;font-weight:700;letter-spacing:.02em;text-transform:uppercase}
  .tag .id{font-family:"JetBrains Mono",monospace;font-weight:500}
  .tag.red{background:var(--clay);color:#fff} .tag.green{background:rgba(158,166,145,.45)}
  .tag.yellow{background:var(--oat)} .tag.grey{background:var(--muted);color:var(--ink-soft)}
  .finding{position:relative;background:var(--card);border-radius:20px;box-shadow:var(--soft);margin:12px 0;padding:20px 22px 22px}
  .finding h3{margin:10px 0 2px;font-size:18px;font-weight:600;line-height:1.35;overflow-wrap:anywhere}
  .box,ol.steps li,.lede,td,.finding .meta{overflow-wrap:anywhere}
  .finding .meta{font-size:12px;color:var(--ink-soft)}
  .grid2{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:14px 0}
  .box{background:var(--paper);border:1.5px solid var(--line);border-radius:14px;padding:10px 12px}
  .box.bad{border-color:rgba(168,90,63,.35);background:rgba(168,90,63,.05)}
  .box h4{margin:0 0 4px;font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--ink-soft)}
  .box.bad h4{color:var(--clay)}
  pre,code,.mono{font-family:"JetBrains Mono",monospace;font-size:12px}
  pre{background:var(--paper);border:1.5px solid var(--line);border-radius:14px;padding:14px;overflow:auto;max-height:340px}
  ol.steps{margin:6px 0 0;padding-left:0;list-style:none;counter-reset:step}
  ol.steps li{counter-increment:step;position:relative;padding-left:30px;margin:5px 0}
  ol.steps li::before{content:counter(step);position:absolute;left:0;top:2px;width:20px;height:20px;
    display:flex;align-items:center;justify-content:center;border-radius:50%;background:var(--oat);
    font-size:11px;font-weight:700}
  .evidence{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}
  .shot{border-radius:14px;padding:6px;background:var(--paper);border:1.5px solid var(--line)}
  .shot img{display:block;max-width:420px;width:100%;height:auto;border-radius:10px}
  .shot span{display:block;font-family:"JetBrains Mono",monospace;font-size:10.5px;color:var(--ink-soft);padding-top:5px}
  .stamp{display:inline-block;margin-top:12px;border:1.5px solid var(--clay);border-radius:10px;padding:4px 10px;
    font-size:13px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--clay);background:var(--paper)}
  .stamp.clear{border-color:var(--sage);color:#55654c}
  .stamp.other{border-color:var(--ring);color:var(--ink-soft)}
  table{width:100%;border-collapse:separate;border-spacing:0;background:var(--card);border-radius:18px;box-shadow:var(--soft);overflow:hidden}
  th,td{text-align:left;padding:9px 14px;border-bottom:1.5px solid var(--muted);vertical-align:top}
  tr:last-child td{border-bottom:0}
  th{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--ink-soft)}
  td{font-size:13px}
  .muted{color:var(--ink-soft)}
  footer{margin-top:32px;padding:0 4px;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;font-size:12px;color:var(--ink-soft)}
  @media (max-width:640px){.grid2{grid-template-columns:1fr}h1{font-size:34px}.wrap{padding:12px 10px 40px}.intro{padding:20px 18px}}
  @media print{body{background:#fff}.finding,.intro,table,header{box-shadow:none;border:1.5px solid var(--line)}.finding{break-inside:avoid}}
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
  /** Design issues; read from design.json in the run folder when not given */
  design?: DesignIssue[];
}

function readDesign(runFolder: string): DesignIssue[] {
  const file = path.join(runFolder, "design.json");
  try {
    return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as { issues: DesignIssue[] }).issues : [];
  } catch {
    return [];
  }
}

function designHtml(issues: DesignIssue[]): string {
  const measured = issues.filter((i) => i.basis === "measured");
  const opinions = issues.filter((i) => i.basis === "opinion");
  if (!issues.length) return `<p class="muted">No design issues: either nothing was measured out of line, or no page was reviewed.</p>`;
  const order = { high: 0, medium: 1, low: 2 } as const;
  const cards = measured
    .slice()
    .sort((a, b) => order[a.severity] - order[b.severity])
    .map((i) => {
      const facts = i.facts
        .map((f) => `<li><span class="mono">${escapeHtml(f.kind)}</span> ${escapeHtml(f.message)} <span class="mono muted">${escapeHtml(f.selector)}</span></li>`)
        .join("");
      const page = (() => {
        try {
          const u = new URL(i.url);
          return u.pathname + u.hash;
        } catch {
          return i.url;
        }
      })();
      const tone = i.severity === "high" ? "red" : i.severity === "medium" ? "yellow" : "grey";
      return `<article class="finding">
        <div class="tag ${tone}"><span class="id">${escapeHtml(i.id)}</span> design · ${escapeHtml(i.severity)}</div>
        <h3>${escapeHtml(i.title)}</h3>
        <div class="meta">${escapeHtml(i.pages && i.pages.length > 1 ? i.pages.join(", ") : page)} · ${escapeHtml(i.viewports.join(", "))}${i.token ? ` · token ${escapeHtml(i.token)}` : ""}${i.verdict ? ` · reviewed: ${escapeHtml(i.verdict)}` : ""}</div>
        <div class="grid2">
          <div class="box"><h4>Why it matters</h4>${escapeHtml(i.why || "—")}</div>
          <div class="box"><h4>Fix</h4>${escapeHtml(i.fix || "—")}</div>
        </div>
        <h4 class="annotation">Measured</h4>
        <ol class="steps">${facts}</ol>
        ${i.crop ? `<div class="evidence"><div class="shot"><img src="${escapeHtml(webPath(i.crop))}" alt="${escapeHtml(i.id)} outlined"><span>${escapeHtml(webPath(i.crop))}</span></div></div>` : ""}
      </article>`;
    })
    .join("");
  const ops = opinions.length
    ? `<table><thead><tr><th>Opinion (nothing measured)</th><th>Why</th><th>Page</th></tr></thead><tbody>${opinions
        .map((o) => `<tr><td>${escapeHtml(o.title)}</td><td>${escapeHtml(o.why)}</td><td class="mono">${escapeHtml(o.url)}</td></tr>`)
        .join("")}</tbody></table>`
    : "";
  return `<p class="lede">Each issue rests on measurements from the rendered page (computed styles and layout, taken twice); the model judged which are real and grouped them. What it saw without a measurement is listed apart as opinion.</p>${cards || `<p class="muted">No measured design issues.</p>`}${ops}`;
}

export function buildReportHtml(input: ReportInput): string {
  const confirmed = input.findings.filter((f) => f.status === "confirmed");
  const flaky = input.findings.filter((f) => f.status === "flaky");
  const reviewed = input.findings.filter((f) => f.verdict);
  const realBugs = reviewed.filter((f) => f.verdict?.decision === "bug");
  const precision = reviewed.length ? Math.round((realBugs.length / reviewed.length) * 100) : null;

  const design = input.design ?? readDesign(input.runFolder);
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
@font-face{font-family:Mulish;src:url("fonts/mulish.woff2") format("woff2-variations"),url("fonts/mulish.woff2") format("woff2");font-weight:200 1000;font-display:swap}
@font-face{font-family:"JetBrains Mono";src:url("fonts/jetbrains-mono.woff2") format("woff2-variations"),url("fonts/jetbrains-mono.woff2") format("woff2");font-weight:100 800;font-display:swap}
${CSS}
</style></head>
<body><div class="topbar"></div><div class="wrap">
<header>
  <div>
    <div class="brand">${GREMLIN_SVG}Gremlin</div>
    <div class="annotation" style="margin-top:6px">exploratory test report</div>
  </div>
  <span class="pill"><span class="dot"></span>exploratory testing, verified</span>
</header>
<section class="intro">
<h1>What the <span class="mark-word">gremlin</span> broke<span class="soft">Findings, evidence and what it left alone.</span></h1>
<p class="lede">Every finding below was re-checked in a clean browser before it reached this page. Evidence files live next to this report.</p>
<div class="runline">
  <span class="annotation">target</span><code>${escapeHtml(input.url)}</code>
  <span class="annotation" style="margin-left:6px">run</span><code>${escapeHtml(input.runId)}</code>
</div>
<div class="counts">
  <div class="count hot"><b>${confirmed.length}</b><span>confirmed</span></div>
  <div class="count"><b>${flaky.length}</b><span>flaky</span></div>
  ${design.length ? `<div class="count"><b>${design.filter((i) => i.basis === "measured").length}</b><span>design issues</span></div>` : ""}
  <div class="count"><b>${input.totals.surfaces}</b><span>screens</span></div>
  <div class="count"><b>${input.totals.steps}</b><span>steps</span></div>
  <div class="count"><b>${(input.totals.durationMs / 60000).toFixed(1)}m</b><span>run time</span></div>
  <div class="count"><b>${input.totals.modelCalls}</b><span>model calls</span></div>
  ${precision !== null ? `<div class="count"><b>${precision}%</b><span>reviewed as real bugs</span></div>` : ""}
</div>
</section>

<h2>Findings</h2>
${findingsHtml || `<p class="muted">No findings were raised in this run.</p>`}

<h2>Design</h2>
${designHtml(design)}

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
<footer><span>Generated by Gremlin · evidence files live next to this report</span><span>${escapeHtml(input.runId)}</span></footer>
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
