/**
 * Verification (PRD 12.5): run a generated repro script three times in fresh browser
 * contexts, using Playwright's test runner. Spawns the runner rather than importing it,
 * so nothing but target-web ever touches Playwright (PRD 22.5).
 */

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";
import { redact } from "@gremlin/core";

export interface VerifyResult {
  attempts: number;
  reproduced: number;
  output: string;
}

const require = createRequire(import.meta.url);

/** Count only explicit runner results. A process failure or deadline is not a failed assertion. */
export function parseVerification(output: string, attempts: number): VerifyResult {
  try {
    const { stats, errors } = JSON.parse(output);
    const { expected, unexpected, skipped, flaky } = stats;
    if (!errors?.length && !skipped && !flaky && Number.isInteger(expected) && expected >= 0 &&
        Number.isInteger(unexpected) && unexpected >= 0 && expected + unexpected === attempts) {
      return { attempts, reproduced: expected, output: expected === attempts ? "" : unexpected + " replay attempts failed" };
    }
    // Stopped at the first failed attempt (--max-failures=1): it can no longer reproduce
    // every time, so the attempts left were skipped. Counted as run: the failure was real.
    const stoppedEarly = Array.isArray(errors) && errors.length === 1 && /stopped early after 1 maximum allowed failure/i.test(String(errors[0]?.message ?? ""));
    if (stoppedEarly && !flaky && unexpected === 1 && Number.isInteger(expected) && Number.isInteger(skipped) && expected + unexpected + skipped === attempts) {
      return { attempts, reproduced: expected, output: `replay attempt ${expected + 1} failed; the rest were skipped` };
    }
    // Every attempt skipped itself: the script has no automated check for this kind of finding.
    if (!errors?.length && Number.isInteger(skipped) && skipped === attempts && !expected && !unexpected) {
      return { attempts: 0, reproduced: 0, output: "the script has no automated check for this kind of finding" };
    }
    // The runner could not run the script at all (it failed to load, found no test): say why.
    const first = Array.isArray(errors) ? String(errors[0]?.message ?? "").split("\n")[0]!.trim() : "";
    if (first) return { attempts: 0, reproduced: 0, output: redact(first).slice(0, 200) };
  } catch { /* a partial reporter stream is inconclusive */ }
  return { attempts: 0, reproduced: 0, output: "Verification interrupted, skipped or incomplete" };
}

/**
 * Scripts live in the user's .gremlin folder and import @playwright/test. Installed from npm,
 * that package sits beside Gremlin, not above the script, so point Node's resolution at it.
 */
function testRunnerNodePath(): string {
  const modules = path.dirname(path.dirname(path.dirname(require.resolve("@playwright/test/package.json"))));
  return [modules, process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
}

/**
 * The copy of a script that verification runs. The script imports @playwright/test by name, so
 * it can be re-run by hand; but from the project's folder Node finds the project's own
 * node_modules first, and Playwright applies the nearest tsconfig.json's paths, so a project
 * could put its own code in place of the test runner (security audit, 21 Dec 2026). The copy
 * imports Gremlin's own @playwright/test by absolute path, from a folder of its own whose
 * tsconfig.json ends Playwright's search and whose package.json keeps it CommonJS.
 */
export function prepareVerifyCopy(specPath: string): { dir: string; spec: string } {
  const runner = require.resolve("@playwright/test").split(path.sep).join("/");
  const dir = fs.mkdtempSync(path.join(path.dirname(specPath), ".verify-"));
  const code = fs.readFileSync(specPath, "utf8").replace(/(\bfrom\s*)(['"])@playwright\/test\2/g, (_m, from: string) => `${from}${JSON.stringify(runner)}`);
  fs.writeFileSync(path.join(dir, "package.json"), '{ "type": "commonjs" }\n');
  fs.writeFileSync(path.join(dir, "tsconfig.json"), '{ "compilerOptions": {} }\n');
  const spec = path.join(dir, path.basename(specPath));
  fs.writeFileSync(spec, code);
  return { dir, spec };
}

export async function verifyRepro(specPath: string, attempts = 3, deadlineAt = Infinity, privateValues: string[] = []): Promise<VerifyResult> {
  const cliJs = require.resolve("@playwright/test/cli");
  const remaining = Math.floor(deadlineAt - Date.now());
  if (remaining < 1500) return parseVerification("", attempts);
  // New scripts register one test per attempt so a single worker can reuse Chromium.
  // Playwright gives each test a fresh context. Retain support for previous exports.
  const batched = fs.readFileSync(specPath, "utf8").includes("process.env.GREMLIN_REPEATS");
  // In a project whose package.json says "type": "module", Playwright would load the script as
  // an ES module, and ES module imports ignore NODE_PATH: @playwright/test is then not found
  // and nothing replays (seen live, 18 Dec, on a project outside this repo). Marking the
  // script's own folder CommonJS keeps resolution on NODE_PATH, wherever the project is.
  const marker = path.join(path.dirname(specPath), "package.json");
  if (!fs.existsSync(marker)) fs.writeFileSync(marker, '{ "type": "commonjs" }\n');
  // A finding is confirmed only when every attempt reproduces it, so the first failed attempt
  // settles it: stop there instead of waiting out the rest (a failing replay waits on timeouts).
  const copy = prepareVerifyCopy(specPath);
  const args = [cliJs, "test", path.basename(specPath), "--workers=1", "--reporter=json", "--max-failures=1"];
  if (!batched) args.push("--repeat-each", String(attempts));
  if (Number.isFinite(remaining)) args.push("--global-timeout", String(Math.max(1, remaining - 1200)));
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd: copy.dir, windowsHide: true,
      // The run's private values reach the replay in memory, never in its file.
      env: { ...process.env, GREMLIN_REPEATS: String(attempts), GREMLIN_LLM_API_KEY: undefined, NODE_PATH: testRunnerNodePath(), GREMLIN_PRIVATE: JSON.stringify(privateValues) },
      timeout: Number.isFinite(remaining) ? remaining : undefined,
    });
    let out = "";
    child.stdout?.on("data", (c) => (out += c));
    child.stderr?.resume();
    const cleanup = () => fs.rmSync(copy.dir, { recursive: true, force: true, maxRetries: 3 });
    child.on("error", (e) => { cleanup(); resolve({ attempts: 0, reproduced: 0, output: redact(String(e)) }); });
    child.on("close", (code) => {
      cleanup();
      const result = parseVerification(out, attempts);
      if (code !== 0 && result.reproduced === attempts) return resolve(parseVerification("", attempts));
      resolve(result);
    });
  });
}
