import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { generateReproScript } from "./repro.js";
import { parseVerification, verifyRepro } from "./verify.js";

const report = (stats: Record<string, number>, errors: string[] = []) =>
  JSON.stringify({ stats: { expected: 0, unexpected: 0, skipped: 0, flaky: 0, ...stats }, errors: errors.map((message) => ({ message })) });
const STOPPED = "\u001b[31mTesting stopped early after 1 maximum allowed failures.\u001b[39m";

describe("reading a replay's result", () => {
  it("counts every attempt when all ran", () => {
    expect(parseVerification(report({ expected: 3 }), 3)).toMatchObject({ attempts: 3, reproduced: 3 });
    expect(parseVerification(report({ expected: 2, unexpected: 1 }), 3)).toMatchObject({ attempts: 3, reproduced: 2 });
  });

  it("settles a replay stopped at its first failure: not reproduced, or flaky when an earlier attempt passed", () => {
    expect(parseVerification(report({ unexpected: 1, skipped: 2 }, [STOPPED]), 3)).toMatchObject({ attempts: 3, reproduced: 0 });
    expect(parseVerification(report({ expected: 1, unexpected: 1, skipped: 1 }, [STOPPED]), 3)).toMatchObject({ attempts: 3, reproduced: 1 });
  });

  it("calls anything else inconclusive: a deadline, a crash, or skipped attempts without a failure", () => {
    expect(parseVerification("", 3).attempts).toBe(0);
    expect(parseVerification(report({ skipped: 3 }), 3)).toMatchObject({ attempts: 0, output: "the script has no automated check for this kind of finding" });
    expect(parseVerification(report({ unexpected: 1, skipped: 2 }, ["Timed out waiting 60s for the test suite to run"]), 3).attempts).toBe(0);
    expect(parseVerification(report({ unexpected: 1, skipped: 2 }, [STOPPED, "worker crashed"]), 3).attempts).toBe(0);
  });

  it("says why a replay could not run at all", () => {
    const missing = "Error: Cannot find package '@playwright/test' imported from C:\\app\\repro.spec.ts\nDid you mean ...";
    expect(parseVerification(report({}, [missing]), 3)).toEqual({
      attempts: 0, reproduced: 0, output: "Error: Cannot find package '@playwright/test' imported from C:\\app\\repro.spec.ts",
    });
  });
});

describe("running a replay", () => {
  it("runs in a project that is an ES module and has no Playwright of its own", async () => {
    const project = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-esm-"));
    try {
      fs.writeFileSync(path.join(project, "package.json"), '{ "type": "module" }');
      const dir = path.join(project, ".gremlin", "runs", "r1", "findings", "GR-001");
      fs.mkdirSync(dir, { recursive: true });
      const spec = path.join(dir, "repro.spec.ts");
      fs.writeFileSync(spec, `import { test, expect } from '@playwright/test';
const attempts = Number(process.env.GREMLIN_REPEATS ?? 1);
for (let attempt = 1; attempt <= attempts; attempt++) test('replay #' + attempt, () => { expect(1).toBe(1); });
`);
      expect(await verifyRepro(spec, 3, Date.now() + 60_000)).toMatchObject({ attempts: 3, reproduced: 3 });
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  }, 60_000);

  it("replays an accessibility rule with axe on the same element, and only that element", async () => {
    // Port (19 Dec): contrast and ARIA findings had no check, so none could ever be confirmed.
    const server = http.createServer((_, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<!doctype html><html lang="en"><body style="background:#fff"><main><h1>Readable</h1><p id="faint" style="color:#cccccc">Faint caption text</p><p id="plain">Plain text</p></main></body></html>`);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-axe-"));
    const write = (name: string, target: string[]) => {
      const spec = path.join(dir, name, "repro.spec.ts");
      fs.mkdirSync(path.dirname(spec), { recursive: true });
      fs.writeFileSync(spec, generateReproScript({
        findingId: "GR-001", title: "Faint caption", startUrl: url,
        steps: [{ action: { id: "esc", kind: "press", label: "Press Escape", risk: "safe", payload: { locator: { strategy: "css", css: "body" }, key: "Escape" } } }],
        signal: { id: "s1", detector: "a11y.violation", category: "accessibility", weight: 0.3, message: "contrast", data: { id: "color-contrast", impact: "serious", target }, stepId: "st_1", at: 0 },
        offendingStepIndex: 0,
      }));
      return spec;
    };
    try {
      expect(await verifyRepro(write("same", ["#faint"]), 3, Date.now() + 90_000)).toMatchObject({ attempts: 3, reproduced: 3 });
      expect(await verifyRepro(write("other", ["#plain"]), 3, Date.now() + 90_000)).toMatchObject({ attempts: 3, reproduced: 0 });
    } finally {
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
