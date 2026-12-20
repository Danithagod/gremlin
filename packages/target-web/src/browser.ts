/**
 * The Chromium build this copy of Playwright needs. Gremlin installs it itself (PRD §15.4): a
 * person should never have to run `playwright install`. Running the install also registers
 * this Playwright with Playwright's browser cache; an unregistered one (a Bun install, say)
 * can have its build deleted when another project installs a newer Playwright.
 */

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { chromium } from "playwright";

/** True when the Chromium this Playwright launches is on disk. */
export function browserInstalled(): boolean {
  try {
    return fs.existsSync(chromium.executablePath());
  } catch {
    return false;
  }
}

let pending: Promise<boolean> | null = null;

/** True while ensureBrowser is installing. */
export function browserInstalling(): boolean {
  return pending !== null;
}

function playwrightCli(): string | null {
  const require = createRequire(import.meta.url);
  for (const spec of ["playwright/package.json", "playwright"]) {
    try {
      const resolved = require.resolve(spec);
      let dir = path.dirname(resolved);
      while (!fs.existsSync(path.join(dir, "cli.js")) && path.dirname(dir) !== dir) dir = path.dirname(dir);
      const cli = path.join(dir, "cli.js");
      if (fs.existsSync(cli)) return cli;
    } catch {
      // try the next way to find it
    }
  }
  return null;
}

/**
 * Install (when missing) and register the Chromium this Playwright uses; resolves true when
 * it is there. One install at a time; a call while one runs waits for it.
 */
export function ensureBrowser(log?: (line: string) => void): Promise<boolean> {
  if (pending) return pending;
  const cli = playwrightCli();
  if (!cli) return Promise.resolve(browserInstalled());
  const missing = !browserInstalled();
  if (missing) log?.("Installing Chromium for Playwright (first time only, about 150 MB)...");
  pending = new Promise<boolean>((resolve) => {
    const child = spawn(process.execPath, [cli, "install", "chromium"], { stdio: "ignore", windowsHide: true });
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      const ok = browserInstalled();
      if (missing) log?.(ok ? "Chromium installed." : "Chromium could not be installed. Run: npx playwright install chromium");
      resolve(ok);
    };
    child.on("error", done);
    child.on("exit", done);
  }).finally(() => {
    pending = null;
  });
  return pending;
}
