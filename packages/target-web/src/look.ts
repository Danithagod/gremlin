/**
 * "Look again" (decisions, 21 Dec 2026, asked for by Danish): one fresh screenshot of the page
 * section a design issue was measured in, after the agent changed the code, to set beside what
 * Gremlin saw. Read-only: it opens the page, lets it settle and shoots the region. It clicks and
 * types nothing, and documents from any other origin are refused.
 */

import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

const PAD = 48;
const MAX_HEIGHT = 900;

/**
 * The region around the measured elements: all of them when they sit together, else the first
 * group (elements far apart down the page would make a strip too tall to compare).
 */
export function regionOf(groups: Box[][], pageWidth: number): Region | null {
  const union = (boxes: Box[]): Region | null => {
    const real = boxes.filter((b) => Number.isFinite(b.x) && Number.isFinite(b.y) && b.w > 0 && b.h > 0);
    if (!real.length) return null;
    const x0 = Math.max(0, Math.min(...real.map((b) => b.x)) - PAD);
    const y0 = Math.max(0, Math.min(...real.map((b) => b.y)) - PAD);
    const x1 = Math.min(pageWidth, Math.max(...real.map((b) => b.x + b.w)) + PAD);
    const y1 = Math.max(...real.map((b) => b.y + b.h)) + PAD;
    return { x: Math.round(x0), y: Math.round(y0), width: Math.max(1, Math.round(x1 - x0)), height: Math.max(1, Math.round(y1 - y0)) };
  };
  const all = union(groups.flat());
  if (all && all.height <= MAX_HEIGHT) return all;
  for (const g of groups) {
    const one = union(g);
    if (one) return { ...one, height: Math.min(one.height, MAX_HEIGHT) };
  }
  return null;
}

export interface LookOptions {
  url: string;
  viewport: { width: number; height: number };
  region: Region;
  outFile: string;
  /** Only this origin's documents load */
  origin: string;
  /** The run's saved session, when it had one */
  storageState?: string;
  timeoutMs?: number;
}

export async function lookAgain(o: LookOptions): Promise<{ file: string; finalUrl: string; region: Region }> {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: o.viewport,
      serviceWorkers: "block",
      acceptDownloads: false,
      ...(o.storageState && fs.existsSync(o.storageState) ? { storageState: o.storageState } : {}),
    });
    await context.route("**/*", (route) => {
      const req = route.request();
      if (req.isNavigationRequest() && new URL(req.url()).origin !== o.origin) return route.abort("blockedbyclient");
      return route.continue();
    });
    const page = await context.newPage();
    await page.goto(o.url, { waitUntil: "load", timeout: o.timeoutMs ?? 20_000 });
    await page.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(250);
    const height = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0));
    const y = Math.min(o.region.y, Math.max(0, height - 1));
    const region = { x: o.region.x, y, width: Math.min(o.region.width, o.viewport.width - o.region.x), height: Math.max(1, Math.min(o.region.height, height - y)) };
    fs.mkdirSync(path.dirname(o.outFile), { recursive: true });
    await page.screenshot({ path: o.outFile, fullPage: true, clip: region, animations: "disabled" });
    return { file: o.outFile, finalUrl: page.url(), region };
  } finally {
    await browser.close();
  }
}
