/**
 * Reproduction script generation (PRD 12.4). Emits a standalone Playwright test from the
 * recorded locator recipes, ending with an assertion that re-checks the signal. Written
 * by code, never by the model (PRD 6.3).
 */

import type { Signal } from "@gremlin/core";
import type { Action, ReproScripts } from "@gremlin/core";
import { SETTLE_INIT_SCRIPT } from "./settle.js";
import { inspectLayout } from "./layout.js";

export const webScripts: ReproScripts = { generateReproScript, generateSoakRepro };

export function generateReproScript(args: {
  findingId: string;
  title: string;
  startUrl: string;
  steps: { action: Action }[];
  signal: Signal | null;
  /** 0-based index of the offending step within `steps` */
  offendingStepIndex: number;
}): string {
  const { findingId, title, startUrl, steps, signal } = args;
  const last = args.offendingStepIndex;

  const leadSteps = steps.slice(0, last);
  const leadCode = leadSteps
    .map((step, i) => `  // step ${i + 1}: ${step.action.label.replace(/[\r\n\u2028\u2029]/g," ")}\n  await performStep(page, ${i});`)
    .join("\n");

  const detail = (signal?.data ?? {}) as Record<string, unknown>;
  const request = String(detail.request ?? "").split(" ")[1];
  const endpoint = JSON.stringify(String(detail.url ?? request ?? "").split("?")[0]);
  const assertion = (() => {
    switch (signal?.detector) {
      case "js.exception":
        return `  expect(errors.some(e => e.includes(${JSON.stringify(signal.message.replace(/^Uncaught exception: /, ""))}))).toBe(true);`;
      case "console.error":
        return `  expect(consoleErrors.some(e => e.includes(${JSON.stringify(signal.message.replace(/^Console error: /, ""))}))).toBe(true);`;
      case "net.failed":
        return `  for (let i = 0; i < 40 && !failed.includes(${endpoint}); i++) await page.waitForTimeout(50);\n  expect(failed.includes(${endpoint})).toBe(true);`;
      case "net.slow":
        return `  for (let i = 0; i < 100 && !responses.some(r => r.url === ${endpoint} && r.ms > 3000); i++) await page.waitForTimeout(50);\n  expect(responses.some(r => r.url === ${endpoint} && r.ms > 3000)).toBe(true);`;
      case "net.4xx":
      case "net.5xx":
      case "nav.404":
        return `  for (let i = 0; i < 40 && !responses.some(r => r.url === ${endpoint} && r.status === ${Number(detail.status)}); i++) await page.waitForTimeout(50);\n  expect(responses.some(r => r.url === ${endpoint} && r.status === ${Number(detail.status)})).toBe(true);`;
      case "perf.slow-interaction":
        return `  expect(Math.max(0,...metrics.interactions.map((i:{ duration:number })=>i.duration))).toBeGreaterThan(${Number(detail.interactionMs)>500?500:200});`;
      case "perf.long-task":
        return "  expect(metrics.longTaskTotalMs).toBeGreaterThan(300);";
      case "perf.layout-shift":
        return "  expect(metrics.layoutShift).toBeGreaterThan(0.1);";
      case "layout.clipped-text":
      case "layout.overlap":
      case "layout.small-target": {
        const key = signal.detector === "layout.overlap" ? "overlaps" : signal.detector === "layout.small-target" ? "small" : "clipped";
        return `  const layout = await page.evaluate(${inspectLayout.toString()});\n  expect(layout.${key}.length).toBeGreaterThan(0);`;
      }
      case "form.silent-failure":
        return `  for (let i = 0; i < 40 && !(responses.some(r => r.url === ${endpoint} && r.status >= 400) || failed.includes(${endpoint})); i++) await page.waitForTimeout(50);
  expect(responses.some(r => r.url === ${endpoint} && r.status >= 400) || failed.includes(${endpoint})).toBe(true);
  expect(await page.locator('body').innerText()).toBe(previousText);`;
      case "form.duplicate-submit":
        return `  const isDuplicate = () => writes.some((r, i) => r.url === ${endpoint} && writes.slice(0, i).some(p => p.body === r.body && p.method === r.method && p.url === r.url));
  for (let i = 0; i < 40 && !isDuplicate(); i++) await page.waitForTimeout(50);
  expect(isDuplicate()).toBe(true);`;
      case "nav.back-broken":
        return `  await page.goBack({ waitUntil: 'load' }).catch(() => null);\n  await page.waitForTimeout(500);\n  const back = await page.evaluate(() => ({ url: location.href, text: document.body.innerText.replace(/\\s+/g, ' ').trim() }));\n  expect(back.url + '|' + back.text, 'going back should not break or change the previous screen').not.toBe(before.url + '|' + before.text);`;
      case "nav.blank":
        return `  const text = (await page.locator('body').innerText()).replace(/\\s+/g, ' ').trim();\n  expect(text.length, 'expected an almost-empty page').toBeLessThan(40);`;
      case "form.unescaped-reflection":
        return `  expect(await page.locator('[data-gremlin-marker]').count(), 'expected the typed markup to render as an element').toBeGreaterThan(0);`;
      case "nav.stuck-loading":
        return `  expect(await page.locator('[role="status"], [aria-busy="true"], .spinner, .loading').count(), 'expected a loading indicator to stay on screen').toBeGreaterThan(0);`;
      case "form.accepts-invalid":
        return `  for (let i = 0; i < 40 && writes.length === 0; i++) await page.waitForTimeout(50);
  expect(metrics.invalidSubmit && writes.length > 0).toBe(true);`;
      case "layout.overflow-x":
        return `  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);\n  expect(overflow, 'expected the page to scroll sideways').toBe(true);`;
      case "a11y.violation": {
        if (detail.id === "html-has-lang") {
          return `  expect(await page.evaluate(() => Boolean(document.documentElement.getAttribute('lang'))), 'expected the html element to have no lang attribute').toBe(false);`;
        }
        return `  const unnamed = await page.evaluate(() => Array.from(document.querySelectorAll('button, a[href], [role="button"], [role="link"]')).filter((el) => { const h = el; const r = h.getBoundingClientRect(); const st = getComputedStyle(h); if (!r.width || !r.height || st.visibility === 'hidden' || st.display === 'none') return false; if ((h.getAttribute('aria-label') || '').trim() || (h.getAttribute('aria-labelledby') || '').trim() || (h.getAttribute('title') || '').trim()) return false; const text = (h.innerText || h.textContent || '').trim(); if (/[\\p{L}\\p{N}]/u.test(text)) return false; if (h.querySelector("img[alt]:not([alt='']), svg title")) return false; return true; }).length);\n  expect(unnamed, 'expected a control with no accessible name').toBeGreaterThan(0);`;
      }
      case "layout.broken-image":
        return `  const broken = await page.evaluate(() => Array.from(document.images).filter((im) => im.complete && im.naturalWidth === 0).length);\n  expect(broken, 'expected an image to fail loading').toBeGreaterThan(0);`;
      case "control.dead":
        return `  // the control must do nothing visible: same URL, same text, same DOM size
  const after = await snapshotState(page);
  expect(after.url, 'the page must not navigate').toBe(before.url);
  expect(after.text, 'the page text must not change').toBe(before.text);
  expect(after.nodes, 'the page DOM must not change').toBe(before.nodes);`;
      case "control.timeout":
        return "  expect(timeout).toBe(true);";
      case "page.crash":
        return "  expect(crashed).toBe(true);";
      default:
        return "  test.skip(true, 'No automated assertion available for this observation');";
    }
  })();

  const stateBeforeNeeded = signal?.detector === "control.dead" || signal?.detector === "nav.back-broken";

  return `// Generated by Gremlin for finding ${findingId}: ${title.replace(/[\r\n\u2028\u2029]/g, " ")}
// Re-run with: npx playwright test <this-file>
import { test, expect } from '@playwright/test';

const START_URL = ${JSON.stringify(startUrl)};

// The recorded actions, in order.
const actions = ${JSON.stringify(steps.map((s) => ({ kind: s.action.kind, payload: s.action.payload })), null, 2)} as {
  kind: 'click' | 'fill' | 'select' | 'press' | 'navigate';
  payload: { locator: Record<string, unknown>; value?: string; option?: string; key?: string; doubleClick?: boolean; repeat?:number; duringLoad?:boolean; throttle?:number; zoom?:number; elementRole?:string };
};

function locatorFor(page: import('@playwright/test').Page, recipe: Record<string, unknown>) {
  if (recipe.strategy === 'role') {
    const name = String(recipe.name);
    // Names with digits ("Cart 0") match any digit run; others match exactly.
    const matcher = /\\d/.test(name)
      ? new RegExp('^' + name.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&').replace(/\\d+/g, '\\\\d+') + '$', 'i')
      : name;
    return page.getByRole(recipe.role as never, { name: matcher, exact: typeof matcher === 'string' }).nth(Number(recipe.index ?? 0));
  }
  if (recipe.strategy === 'testid') return page.locator('[data-testid="' + recipe.testId + '"]');
  if (recipe.strategy === 'label') return page.getByLabel(String(recipe.label)).nth(Number(recipe.index ?? 0));
  return page.locator(String(recipe.css));
}

async function performStep(page: import('@playwright/test').Page, index: number, waitMs = 100) {
  const action = actions[index];
  const payload = action.payload;
  if (action.kind === 'click') {
    const loc = locatorFor(page, payload.locator);
    if (payload.duringLoad) await page.reload({ waitUntil: 'commit' });
    if (payload.repeat) await loc.click({ clickCount: payload.repeat, timeout: 5000 });
    else if (payload.doubleClick) {
      await loc.dblclick({ timeout: 10000 });
    } else {
      await loc.click({ timeout: 10000 });
    }
  }
  else if (action.kind === 'fill') {
    const loc = locatorFor(page, payload.locator);
    await loc.fill(String(payload.value ?? ''), { timeout: 5000 });
    if (payload.elementRole === 'spinbutton') await loc.blur({timeout:500});
  }
  else if (action.kind === 'select') await locatorFor(page, payload.locator).selectOption(String(payload.option!), { timeout: 10000 });
  else if (action.kind === 'press') await page.keyboard.press(String(payload.key ?? 'Escape'));
  else if (action.kind === 'navigate' && payload.key === 'reload') {
    const vp = payload.viewport as { width: number; height: number } | undefined;
    if (vp) await page.setViewportSize(vp);
    if (payload.throttle) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", {rate: payload.throttle});
    }
    await page.reload({ waitUntil: 'load' });
    if (payload.zoom) await page.evaluate(z => document.documentElement.style.zoom = String(z), payload.zoom);
  }
  await page.waitForLoadState('load');
  await page.waitForTimeout(waitMs);
}

async function snapshotState(page: import('@playwright/test').Page) {
  return page.evaluate(() => ({ url: location.href, text: document.body.innerText.replace(/\\s+/g, ' ').trim(), nodes: document.querySelectorAll('*').length }));
}

for (let attempt = 1; attempt <= Number(process.env.GREMLIN_REPEATS || 1); attempt++)
test(${JSON.stringify(findingId + " " + title)} + ' #' + attempt, async ({ page }) => {
  await page.addInitScript({content: ${JSON.stringify(SETTLE_INIT_SCRIPT)}});
  await page.goto(START_URL, { waitUntil: 'load' });
  await page.waitForTimeout(200);
${leadCode.length ? `\n  // replay the recorded trail up to the problem\n${leadCode}\n` : ""}
  // instrument, then perform the final step once: ${steps[last]?.action.label.replace(/[\r\n\u2028\u2029]/g," ") ?? ""}
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  let crashed = false;
  page.on('crash', () => {crashed=true;});
  const responses: {url:string;status:number;method:string;body:string|null;ms:number}[] = [];
  const consoleErrors: string[] = [];
  const failed: string[] = [];
  page.on('console', m => {if(m.type()==='error') consoleErrors.push(m.text());});
  page.on('requestfailed', r => failed.push(r.url().split('?')[0]));
  page.on('response', r => {
    const req=r.request();
    responses.push({url:r.url().split('?')[0],status:r.status(),method:req.method(),body:req.postData(),ms:req.timing().responseStart});
  });
  const previousText = await page.locator('body').innerText();
  await page.evaluate(() => (window as any).__gremlinResetStep());
  ${stateBeforeNeeded ? `  // Wait for the replayed screen to finish rendering before snapshotting it.
  let before = await snapshotState(page);
  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(150);
    const stable = await snapshotState(page);
    if (stable.url === before.url && stable.text === before.text && stable.nodes === before.nodes) break;
    before = stable;
  }` : ""}
  let timeout = false;
  try { await performStep(page, actions.length - 1, 450); }
  catch(error) {
    timeout = error instanceof Error && error.name === 'TimeoutError';
    if (!crashed && !(timeout && ${signal?.detector === "control.timeout"})) throw error;
  }
  const writes = responses.filter(r => r.status >= 200 && r.status < 300 && ['POST','PATCH','PUT'].includes(r.method));
  const metrics = crashed ? null : await page.evaluate(() => (window as any).__gremlinSettleState());

${assertion}
});
`;
}

/** A soak finding's script: replay the loop and assert the DOM really grows. */
export function generateSoakRepro(args: {
  findingId: string;
  title: string;
  startUrl: string;
  pathActions: { kind: string; payload: unknown }[];
  loopActions: { kind: string; payload: unknown }[];
  repetitions: number;
  metric: string;
  grewPercent: number;
}): string {
  const { findingId, title, startUrl, pathActions, loopActions, repetitions, metric, grewPercent } = args;
  return `// Generated by Gremlin for finding ${findingId}: ${title.replace(/[\r\n\u2028\u2029]/g, " ")}
// Soak reproduction: replay the loop ${repetitions} times and check that ${metric} keeps growing.
// Re-run with: npx playwright test <this-file>
import { test, expect } from '@playwright/test';

const START_URL = ${JSON.stringify(startUrl)};
const path = ${JSON.stringify(pathActions, null, 2)} as { kind: string; payload: Record<string, unknown> }[];
const loop = ${JSON.stringify(loopActions, null, 2)} as { kind: string; payload: Record<string, unknown> }[];

function locatorFor(page: import('@playwright/test').Page, recipe: Record<string, unknown>) {
  if (recipe.strategy === 'role') {
    const name = String(recipe.name);
    const matcher = /\\d/.test(name)
      ? new RegExp('^' + name.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&').replace(/\\d+/g, '\\\\d+') + '$', 'i')
      : name;
    return page.getByRole(recipe.role as never, { name: matcher, exact: typeof matcher === 'string' }).nth(Number(recipe.index ?? 0));
  }
  if (recipe.strategy === 'testid') return page.locator('[data-testid="' + recipe.testId + '"]');
  if (recipe.strategy === 'label') return page.getByLabel(String(recipe.label)).nth(Number(recipe.index ?? 0));
  return page.locator(String(recipe.css));
}

async function act(page: import('@playwright/test').Page, action: { kind: string; payload: Record<string, unknown> }) {
  const p = action.payload;
  if (action.kind === 'click') await locatorFor(page, p.locator as Record<string, unknown>).click({ timeout: 10000 });
  else if (action.kind === 'fill') await locatorFor(page, p.locator as Record<string, unknown>).fill(String(p.value ?? ''), { timeout: 10000 });
  else if (action.kind === 'select') await locatorFor(page, p.locator as Record<string, unknown>).selectOption(String(p.option!), { timeout: 10000 });
  else if (action.kind === 'press') await page.keyboard.press(String(p.key ?? 'Escape'));
  else if (action.kind === 'navigate' && p.key === 'reload') {
    const vp = p.viewport as { width: number; height: number } | undefined;
    if (vp) await page.setViewportSize(vp);
    await page.reload({ waitUntil: 'load' });
  }
  await page.waitForTimeout(120);
}

const METRIC = ${JSON.stringify(metric)};
const THRESHOLD = METRIC === 'latencyMs' ? 50 : 20;

async function readMetric(page: import('@playwright/test').Page, client: { send: (method: string) => Promise<{ metrics: { name: string; value: number }[] }> }) {
  await client.send('HeapProfiler.collectGarbage').catch(() => {});
  const { metrics } = await client.send('Performance.getMetrics');
  const pick = (name: string) => metrics.find((m) => m.name === name)?.value ?? 0;
  if (METRIC === 'domNodes') return pick('Nodes');
  if (METRIC === 'heapMB') return Number((pick('JSHeapUsedSize') / 1048576).toFixed(2));
  if (METRIC === 'listeners') return pick('JSEventListeners');
  return 0;
}

for (let attempt = 1; attempt <= Number(process.env.GREMLIN_REPEATS || 1); attempt++)
test(${JSON.stringify(findingId + " " + title)} + ' #' + attempt, async ({ page }) => {
  test.setTimeout(240000);
  await page.goto(START_URL, { waitUntil: 'load' });
  for (const action of path) await act(page, action);
  const client = await page.context().newCDPSession(page);
  await client.send('Performance.enable');
  await client.send('HeapProfiler.enable').catch(() => {});

  let before: number;
  let after: number;
  if (METRIC === 'latencyMs') {
    const t0 = Date.now();
    for (const action of loop) await act(page, action);
    before = Date.now() - t0;
    for (let i = 1; i < ${repetitions}; i++) {
      const t = Date.now();
      for (const action of loop) await act(page, action);
      after = Date.now() - t;
    }
    after ??= before;
  } else {
    before = await readMetric(page, client);
    for (let i = 0; i < ${repetitions}; i++) {
      for (const action of loop) await act(page, action);
    }
    after = await readMetric(page, client);
  }
  const grew = ((after - before) / Math.max(before, 1)) * 100;

  console.log(METRIC, 'before', before, 'after', after, 'grew %', grew.toFixed(1));
  // The original run measured ${grewPercent}% growth in ${metric}.
  expect(grew, 'the loop should keep growing ' + METRIC).toBeGreaterThan(THRESHOLD);
});
`;
}
