/**
 * Reproduction script generation (PRD 12.4). Emits a standalone Playwright test from the
 * recorded locator recipes, ending with an assertion that re-checks the signal. Written
 * by code, never by the model (PRD 6.3).
 */

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Signal } from "@gremlin/core";
import type { Action, FlagCheck, ReproScripts } from "@gremlin/core";
import { SETTLE_INIT_SCRIPT, SETTLE_RULES } from "./settle.js";
import { inspectLayout } from "./layout.js";
import { readTransient } from "./motion.js";

/**
 * The compiled property evaluator from packages/core (aria.js + spec.js), inlined into a
 * property finding's script so it checks exactly what the run checked and stays
 * standalone (PRD v2 §10A.7 step 3).
 */
let evaluatorSource: string | null = null;
function bundledEvaluator(): string {
  if (evaluatorSource) return evaluatorSource;
  const dir = path.dirname(fileURLToPath(import.meta.resolve("@gremlin/core")));
  const strip = (code: string) =>
    code
      .replace(/^import .*$/gm, "")
      .replace(/^export \{\};?$/gm, "")
      .replace(/^\/\/# sourceMappingURL=.*$/gm, "")
      .replace(/^export (?=(function|const|let|class|async))/gm, "");
  evaluatorSource = `${strip(fs.readFileSync(path.join(dir, "aria.js"), "utf8"))}\n${strip(fs.readFileSync(path.join(dir, "spec.js"), "utf8"))}`;
  return evaluatorSource;
}

/** axe-core's browser build, injected by a replay that checks an accessibility rule. */
function axeBuild(): string | null {
  try {
    return createRequire(import.meta.url).resolve("axe-core/axe.min.js");
  } catch {
    return null;
  }
}

/** Locator and step replay shared by every generated script (template text, not code). */
const STEP_HELPERS = `function locatorFor(page: import('@playwright/test').Page, recipe: Record<string, unknown>) {
  if (recipe.strategy === 'role') {
    const name = String(recipe.name);
    // The whole name in any case (CSS can capitalise what the page reads), any digit run ("Cart 0").
    const matcher = new RegExp('^' + name.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&').replace(/\\d+/g, '\\\\d+') + (recipe.role === 'combobox' || recipe.role === 'listbox' ? '' : '$'), 'i');
    return page.getByRole(recipe.role as never, { name: matcher, exact: typeof matcher === 'string' }).nth(Number(recipe.index ?? 0));
  }
  if (recipe.strategy === 'testid') return page.locator('[data-testid="' + recipe.testId + '"]');
  if (recipe.strategy === 'label') return page.getByLabel(String(recipe.label)).nth(Number(recipe.index ?? 0));
  return page.locator(String(recipe.css));
}

// On a sign-up screen an email gets a fresh tag on every replay: the first attempt created the
// account, so the same address would stop every later attempt at "already registered".
async function replayValue(page: import('@playwright/test').Page, value: string): Promise<string> {
  // A password the agent typed: the script only holds its token. Gremlin passes the value in
  // GREMLIN_PRIVATE when it replays; without it (run by hand, or after a restart) a test password.
  const secret = /^\\[private (\\d+)\\]$/.exec(value);
  if (secret) return (JSON.parse(process.env.GREMLIN_PRIVATE || '[]') as string[])[Number(secret[1]) - 1] ?? 'Gremlin-test-' + Math.random().toString(36).slice(2, 10) + '-1A';
  if (!/^[^@\\s]+@[^@\\s]+\\.[A-Za-z]{2,}$/.test(value)) return value;
  const signup = await page.evaluate(() => /sign ?up|register|create (an |your )?account|join/i.test(location.pathname + ' ' + document.title + ' ' + (document.querySelector('h1, h2')?.textContent || ''))).catch(() => false);
  return signup ? value.replace('@', '+r' + Date.now().toString(36) + Math.floor(Math.random() * 1e4) + '@') : value;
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
    await loc.fill(await replayValue(page, String(payload.value ?? '')), { timeout: 5000 });
    if (payload.elementRole === 'spinbutton') await loc.blur({timeout:500});
  }
  else if (action.kind === 'select') await locatorFor(page, payload.locator).selectOption(String(payload.option!), { timeout: 10000 });
  else if (action.kind === 'press') await page.keyboard.press(String(payload.key ?? 'Escape'));
  else if (action.kind === 'navigate' && payload.key === 'goto') await page.goto(new URL(String(payload.url), START_URL).href, { waitUntil: 'load' });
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
  // The last step waits as long as the run did; earlier steps cap the wait sooner.
  await settle(page, waitMs >= 400 ? ${SETTLE_RULES.capMs} : 2500, waitMs);
}

/**
 * Wait as the run waited after each step (decision, 19 Dec 2026): no request in flight for
 * ${SETTLE_RULES.quietRequestsMs} ms and the page unchanged for ${SETTLE_RULES.quietDomMs} ms, at least minMs, at most capMs.
 * A fixed pause was too short on a slower machine and the replay then saw a half-drawn screen.
 */
async function settle(page: import('@playwright/test').Page, capMs = ${SETTLE_RULES.capMs}, minMs = 60) {
  const t0 = Date.now();
  await page.waitForTimeout(Math.min(minMs, 60));
  let quietSince = 0;
  while (Date.now() - t0 < capMs) {
    const s = await page.evaluate(() => (window as any).__gremlinSettleState?.() ?? null).catch(() => null);
    const now = Date.now();
    if (!s) {
      // The page is between documents, or has no settle script: a short fixed pause instead.
      if (now - t0 >= Math.max(minMs, 500)) return;
      await page.waitForTimeout(50);
      continue;
    }
    if (s.inflight > 0) quietSince = 0;
    else if (!quietSince) quietSince = now;
    if (quietSince && now - quietSince >= ${SETTLE_RULES.quietRequestsMs} && s.sinceMutationMs >= ${SETTLE_RULES.quietDomMs} && now - t0 >= minMs) return;
    await page.waitForTimeout(${SETTLE_RULES.pollMs});
  }
}
`;

export const webScripts: ReproScripts = { generateReproScript, generateSoakRepro };

const OPEN_START = "await page.goto(START_URL, { waitUntil: 'load' });";
const IMPORT_TEST = "import { test, expect } from '@playwright/test';";

/**
 * Script generators for a run that signed in (--login module or --auth storage state): each
 * replay signs in the same way before its steps. Without this every replay of an app behind a
 * login landed on the login page and nothing was confirmed (marketing-os, 19 Dec).
 */
export function scriptsFor(setup: { loginFile?: string; authFile?: string }): ReproScripts {
  const loginFile = setup.loginFile ? path.resolve(setup.loginFile) : null;
  const authFile = setup.authFile ? path.resolve(setup.authFile) : null;
  if (!loginFile && !authFile) return webScripts;
  const withSetup = (script: string) => {
    let out = script;
    if (authFile) out = out.replace(IMPORT_TEST, `${IMPORT_TEST}\n\n// The run's saved sign-in (--auth).\ntest.use({ storageState: ${JSON.stringify(authFile)} });`);
    if (loginFile) {
      const login = `${OPEN_START}\n  // Let the app finish its own redirects first (to its login page, say), as the run did.\n  await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});\n  // Sign in with the run's login module (--login), then start where the run started.\n  await (await import(${JSON.stringify(pathToFileURL(loginFile).href)})).default(page);\n  ${OPEN_START}`;
      out = out.split(OPEN_START).join(login);
    }
    return out;
  };
  return {
    generateReproScript: (input) => withSetup(generateReproScript(input)),
    generateSoakRepro: (input) => withSetup(generateSoakRepro(input)),
  };
}

/**
 * The run's origin limit, kept by every replay (security audit, 21 Dec 2026). The run blocks
 * navigations to other origins in every tab and at every redirect hop, and turns off service
 * workers and downloads; a replay types the same values, agent-typed passwords included, so it
 * keeps the same limits. Code for the generated script.
 */
export function scopeGuard(startUrl: string): string {
  return `// The run's origin limit: no navigation leaves these origins, in any tab or at any redirect.
const ALLOWED_ORIGINS = ${JSON.stringify([new URL(startUrl).origin])};
test.use({ serviceWorkers: 'block', acceptDownloads: false });

async function keepToOrigins(page: import('@playwright/test').Page) {
  const context = page.context();
  await context.route('**/*', (route) => {
    const request = route.request();
    if (request.isNavigationRequest() && !ALLOWED_ORIGINS.includes(new URL(request.url()).origin)) return route.abort('blockedbyclient');
    return route.continue();
  });
  // Routes see only the first hop of a redirect chain; the browser's own interception sees each one.
  const guard = async (p: import('@playwright/test').Page) => {
    const cdp = await context.newCDPSession(p);
    cdp.on('Fetch.requestPaused', ({ requestId, request }) => {
      const allowed = ALLOWED_ORIGINS.includes(new URL(request.url).origin);
      void cdp.send(allowed ? 'Fetch.continueRequest' : 'Fetch.failRequest', allowed ? { requestId } : { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
    });
    await cdp.send('Fetch.enable', { patterns: [{ resourceType: 'Document' }] });
  };
  await guard(page);
  context.on('page', (p) => { void guard(p).catch(() => {}); });
}
`;
}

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
  if (signal?.detector.startsWith("spec.")) return generatePropertyRepro({ ...args, signal });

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
        return `  await page.goBack({ waitUntil: 'load' }).catch(() => null);\n  await settle(page, ${SETTLE_RULES.capMs}, 500);\n  const back = await page.evaluate(() => ({ url: location.href, text: document.body.innerText.replace(/\\s+/g, ' ').trim() }));\n  expect(back.url + '|' + back.text, 'going back should not break or change the previous screen').not.toBe(before.url + '|' + before.text);`;
      case "nav.blank":
        return `  const text = (await page.locator('body').innerText()).replace(/\\s+/g, ' ').trim();\n  expect(text.length, 'expected an almost-empty page').toBeLessThan(40);`;
      case "form.unescaped-reflection":
        return `  expect(await page.locator('[data-gremlin-marker]').count(), 'expected the typed markup to render as an element').toBeGreaterThan(0);`;
      case "nav.stuck-loading":
        // The same count the run made (motion.ts), so a replay agrees with what was seen.
        return `  expect((await page.evaluate(${readTransient.toString()})).indicators, 'expected a loading indicator to stay on screen').toBeGreaterThan(0);`;
      case "form.accepts-invalid": {
        // The same way of being invalid as in the run (empty, wrong format, ...), not just any.
        const reasons = [...new Set(((detail.fields ?? []) as { reason?: string }[]).map((f) => String(f.reason ?? "")).filter(Boolean))];
        return `  for (let i = 0; i < 40 && writes.length === 0; i++) await page.waitForTimeout(50);
  expect(metrics.invalidSubmit && writes.length > 0).toBe(true);${reasons.length ? `
  const reasons = new Set((metrics.invalidFields ?? []).map((f: { reason: string }) => f.reason));
  for (const r of ${JSON.stringify(reasons)}) expect(reasons.has(r), 'expected a field to be accepted while ' + r).toBe(true);` : ""}`;
      }
      case "layout.overflow-x":
        return `  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);\n  expect(overflow, 'expected the page to scroll sideways').toBe(true);`;
      case "a11y.violation": {
        if (detail.id === "html-has-lang") {
          return `  expect(await page.evaluate(() => Boolean(document.documentElement.getAttribute('lang'))), 'expected the html element to have no lang attribute').toBe(false);`;
        }
        // Only a missing name has a standalone check; any other rule (contrast, focus, ...)
        // must not be "confirmed" by an unrelated unnamed control on the same page.
        if (detail.id !== "button-name" && detail.id !== "link-name") {
          // Any other rule (contrast, ARIA, ...) is replayed by axe itself, that rule only, and
          // must flag the same element: an unrelated element failing it confirms nothing.
          const target = Array.isArray(detail.target) && detail.target.length && detail.target.every((s) => typeof s === "string") ? detail.target as string[] : null;
          const axe = axeBuild();
          if (!target || !axe || typeof detail.id !== "string") {
            return "  test.skip(true, 'No automated assertion available for this accessibility rule');";
          }
          return `  await page.addScriptTag({ path: ${JSON.stringify(axe)} });
  const flagged = await page.evaluate(async ([rule, target]) => {
    const result = await (window as any).axe.run({ exclude: [".tsqd-parent-container", ".ReactQueryDevtools"] }, { runOnly: { type: "rule", values: [rule] }, resultTypes: ["violations"] });
    return result.violations.some((v: any) => v.nodes.some((n: any) => JSON.stringify(n.target) === target));
  }, [${JSON.stringify(detail.id)}, ${JSON.stringify(JSON.stringify(target))}]);
  expect(flagged, ${JSON.stringify(`expected axe rule ${detail.id} to flag the same element (${target.join(" ")})`)}).toBe(true);`;
        }
        return `  const unnamed = await page.evaluate(() => Array.from(document.querySelectorAll('button, a[href], [role="button"], [role="link"]')).filter((el) => { const h = el; const r = h.getBoundingClientRect(); const st = getComputedStyle(h); if (!r.width || !r.height || st.visibility === 'hidden' || st.display === 'none') return false; if ((h.getAttribute('aria-label') || '').trim() || (h.getAttribute('aria-labelledby') || '').trim() || (h.getAttribute('title') || '').trim()) return false; const text = (h.innerText || h.textContent || '').trim(); if (/[\\p{L}\\p{N}]/u.test(text)) return false; if (h.querySelector("img[alt]:not([alt='']), svg title")) return false; return true; }).length);\n  expect(unnamed, 'expected a control with no accessible name').toBeGreaterThan(0);`;
      }
      case "a11y.escape-not-closing":
        return `  await settle(page, ${SETTLE_RULES.capMs}, 600);\n  expect(await page.locator(${JSON.stringify(String(detail.css ?? "body"))}).first().isVisible(), 'expected the panel to stay open after Escape').toBe(true);`;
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
      case "agent.flagged":
        return agentCheckCode(detail.check as FlagCheck | undefined, String(detail.expected ?? ""));
      default:
        return "  test.skip(true, 'No automated assertion available for this observation');";
    }
  })();

  const stateBeforeNeeded = signal?.detector === "control.dead" || signal?.detector === "nav.back-broken";

  return `// Generated by Gremlin for finding ${findingId}: ${title.replace(/[\r\n\u2028\u2029]/g, " ")}
// Re-run with: npx playwright test <this-file>
import { test, expect } from '@playwright/test';

// The run explored with reduced motion (carousels and intro animations hold still); so does the replay.
test.use({ reducedMotion: 'reduce' });

const START_URL = ${JSON.stringify(startUrl)};
${scopeGuard(startUrl)}

// The recorded actions, in order.
const actions = ${JSON.stringify(steps.map((s) => ({ kind: s.action.kind, payload: s.action.payload })), null, 2)} as {
  kind: 'click' | 'fill' | 'select' | 'press' | 'navigate';
  payload: { locator: Record<string, unknown>; value?: string; option?: string; key?: string; doubleClick?: boolean; repeat?:number; duringLoad?:boolean; throttle?:number; zoom?:number; elementRole?:string };
};

${STEP_HELPERS}
async function snapshotState(page: import('@playwright/test').Page) {
  return page.evaluate(() => ({ url: location.href, text: document.body.innerText.replace(/\\s+/g, ' ').trim(), nodes: document.querySelectorAll('*').length }));
}

for (let attempt = 1; attempt <= Number(process.env.GREMLIN_REPEATS || 1); attempt++)
test(${JSON.stringify(findingId + " " + title)} + ' #' + attempt, async ({ page }) => {
  await keepToOrigins(page);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await page.addInitScript({content: ${JSON.stringify(SETTLE_INIT_SCRIPT)}});
  await page.goto(START_URL, { waitUntil: 'load' });
  await settle(page, ${SETTLE_RULES.capMs}, 200);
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

/**
 * A property finding's script (PRD v2 §10A.7): replay the trail, capture the snapshot
 * before and after the last step (after a reload for persists), and evaluate the same
 * property with the bundled evaluator. The test passes when the property is false.
 */
function generatePropertyRepro(args: {
  findingId: string;
  title: string;
  startUrl: string;
  steps: { action: Action }[];
  signal: Signal;
  offendingStepIndex: number;
}): string {
  const { findingId, title, startUrl, steps, signal } = args;
  const last = args.offendingStepIndex;
  const data = (signal.data ?? {}) as { property?: unknown; actionLabel?: string };
  const lead = steps
    .slice(0, last)
    .map((step, i) => `  // step ${i + 1}: ${step.action.label.replace(/[\r\n\u2028\u2029]/g, " ")}\n  await performStep(page, ${i});`)
    .join("\n");
  return `// Generated by Gremlin for finding ${findingId}: ${title.replace(/[\r\n\u2028\u2029]/g, " ")}
// Property reproduction: the same claim, checked by the same evaluator Gremlin ran.
// Re-run with: npx playwright test <this-file>
// @ts-nocheck
import { test, expect } from '@playwright/test';

// The run explored with reduced motion (carousels and intro animations hold still); so does the replay.
test.use({ reducedMotion: 'reduce' });

const START_URL = ${JSON.stringify(startUrl)};
${scopeGuard(startUrl)}

// The property that was false, as Gremlin checked it.
const PROPERTY = ${JSON.stringify(data.property ?? null, null, 2)};
const ACTION_LABEL = ${JSON.stringify(steps[last]?.action.label ?? data.actionLabel ?? "")};

// The recorded actions, in order.
const actions = ${JSON.stringify(steps.map((s) => ({ kind: s.action.kind, payload: s.action.payload })), null, 2)};

${STEP_HELPERS}
/** The accessibility snapshot once three reads 200 ms apart agree (the screen has settled). */
async function settledSnapshot(page) {
  let previous = '';
  let same = 0;
  for (let i = 0; i < 30; i++) {
    const now = await page.locator('body').ariaSnapshot({ timeout: 2000 }).catch(() => '');
    same = now && now === previous ? same + 1 : 0;
    if (same >= 2) return now;
    previous = now;
    await page.waitForTimeout(200);
  }
  return previous;
}

// ---- Gremlin's property evaluator (packages/core aria.js + spec.js), bundled ----
${bundledEvaluator()}
// ---- end of bundled evaluator ----

for (let attempt = 1; attempt <= Number(process.env.GREMLIN_REPEATS || 1); attempt++)
test(${JSON.stringify(findingId + " " + title)} + ' #' + attempt, async ({ page }) => {
  await keepToOrigins(page);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await page.addInitScript({content: ${JSON.stringify(SETTLE_INIT_SCRIPT)}});
  await page.goto(START_URL, { waitUntil: 'load' });
  await settle(page, ${SETTLE_RULES.capMs}, 200);
${lead.length ? `\n  // replay the recorded trail up to the problem\n${lead}\n` : ""}
  const before = await settledSnapshot(page);
  const beforeUrl = page.url();
  const finalAction = actions[actions.length - 1];
  let target;
  if (finalAction.payload?.locator && ['click', 'fill', 'select'].includes(finalAction.kind)) {
    target = await locatorFor(page, finalAction.payload.locator).first().evaluate((el) => {
      const box = el.closest('tr, li, article, [role="row"], [role="listitem"], [role="article"]');
      const text = (box?.textContent ?? '').replace(/\\s+/g, ' ').trim();
      return text ? text.slice(0, 300) : undefined;
    }, undefined, { timeout: 2000 }).catch(() => undefined);
  }
  // the last step: ${steps[last]?.action.label.replace(/[\r\n\u2028\u2029]/g, " ") ?? ""}
  await performStep(page, actions.length - 1, 450);
  if (PROPERTY.kind === 'persists') {
    await page.reload({ waitUntil: 'load' });
    await settle(page, ${SETTLE_RULES.capMs}, 300);
  }
  // An invariant belongs to one screen: wait for the app to get there (slow requests).
  if (PROPERTY.kind === 'invariant') {
    for (let i = 0; i < 25 && !pathMatches(PROPERTY.scopePath, scopePathOf(page.url())); i++) await page.waitForTimeout(200);
  }
  const after = await settledSnapshot(page);
  const result = checkProperty(PROPERTY, {
    after,
    before,
    path: scopePathOf(PROPERTY.kind === 'invariant' ? page.url() : beforeUrl),
    actionLabel: ACTION_LABEL,
    target,
  });
  const explain = result.values.map((v) => v.expr + ' = ' + JSON.stringify(v.value)).join('\\n');
  expect(result.applies, 'the property must apply to this step').toBe(true);
  expect(result.result, PROPERTY.claim + '\\n' + explain).toBe(false);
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

// The run explored with reduced motion (carousels and intro animations hold still); so does the replay.
test.use({ reducedMotion: 'reduce' });

const START_URL = ${JSON.stringify(startUrl)};
${scopeGuard(startUrl)}
const path = ${JSON.stringify(pathActions, null, 2)} as { kind: string; payload: Record<string, unknown> }[];
const loop = ${JSON.stringify(loopActions, null, 2)} as { kind: string; payload: Record<string, unknown> }[];

function locatorFor(page: import('@playwright/test').Page, recipe: Record<string, unknown>) {
  if (recipe.strategy === 'role') {
    const name = String(recipe.name);
    // The whole name in any case (CSS can capitalise what the page reads), any digit run ("Cart 0").
    const matcher = new RegExp('^' + name.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&').replace(/\\d+/g, '\\\\d+') + (recipe.role === 'combobox' || recipe.role === 'listbox' ? '' : '$'), 'i');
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
  await keepToOrigins(page);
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

/**
 * The check an agent gave with a flag, as test code. The check states the correct
 * behaviour; the bug reproduces when it does not hold, so the test expects it to fail.
 */
export function agentCheckCode(check: FlagCheck | undefined, expected: string): string {
  if (!check) return "  test.skip(true, 'The flag has no check');";
  const q = (v: unknown) => JSON.stringify(v);
  const locate = (c: { role?: string; name?: string; css?: string }) =>
    c.css ? `page.locator(${q(c.css)})` : `page.getByRole(${q(c.role ?? "button")} as any${c.name ? `, { name: ${q(c.name)} }` : ""})`;
  let holds: string;
  switch (check.kind) {
    case "text":
      holds = `(await page.locator('body').innerText()).includes(${q(check.text)})`;
      if (check.shouldBe === "absent") holds = `!${holds}`;
      break;
    case "element": {
      const loc = `${locate(check)}.first()`;
      holds = {
        visible: `await ${loc}.isVisible().catch(() => false)`,
        hidden: `!(await ${loc}.isVisible().catch(() => false))`,
        enabled: `await ${loc}.isEnabled({ timeout: 2000 }).catch(() => false)`,
        disabled: `await ${loc}.isDisabled({ timeout: 2000 }).catch(() => false)`,
      }[check.shouldBe];
      break;
    }
    case "count":
      holds = `(await ${locate(check)}.count()) === ${Number(check.equals)}`;
      break;
    case "value": {
      const loc = `${locate(check)}.first()`;
      holds = `((await ${loc}.inputValue({ timeout: 2000 }).catch(() => null)) ?? (await ${loc}.innerText({ timeout: 2000 }).catch(() => ""))).trim() === ${q(check.equals)}`;
      break;
    }
    case "url":
      holds = `page.url().includes(${q(check.contains)})`;
      break;
    default:
      return "  test.skip(true, 'Unknown check kind');";
  }
  return `  // The agent's expectation: ${expected.replace(/[\r\n\u2028\u2029]/g, " ").slice(0, 200)}
  await settle(page, ${SETTLE_RULES.capMs}, 500);
  const holds = ${holds};
  expect(holds, ${q(`expected: ${expected}`.slice(0, 300))}).toBe(false);`;
}
