/**
 * Verification (PRD 12.5): run a generated repro script three times in fresh browser
 * contexts, using Playwright's test runner. Spawns the runner rather than importing it,
 * so nothing but target-web ever touches Playwright (PRD 22.5).
 */

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";

export interface VerifyResult {
  attempts: number;
  reproduced: number;
  output: string;
}

const require = createRequire(import.meta.url);

export async function verifyRepro(specPath: string, attempts = 3): Promise<VerifyResult> {
  const cliJs = require.resolve("@playwright/test/cli");
  const specDir = path.dirname(specPath);

  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [cliJs, "test", path.basename(specPath), "--repeat-each", String(attempts), "--workers=1", "--reporter=line"],
      { cwd: specDir, windowsHide: true },
    );
    let out = "";
    child.stdout?.on("data", (c) => (out += c));
    child.stderr?.on("data", (c) => (out += c));
    child.on("error", (e) => resolve({ attempts, reproduced: 0, output: String(e) }));
    child.on("close", (code) => {
      const passed = /(\d+) passed/.exec(out);
      const failed = /(\d+) failed/.exec(out);
      let reproduced = 0;
      if (passed) reproduced = Number(passed[1]);
      else if (code === 0) reproduced = attempts;
      else if (failed) reproduced = Math.max(0, attempts - Number(failed[1]));
      resolve({ attempts, reproduced, output: out.slice(-4000) });
    });
  });
}
