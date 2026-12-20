import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { generateReproScript, scopeGuard } from "./repro.js";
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

  it("uses Gremlin's own test runner, never one the project plants in node_modules or tsconfig paths", async () => {
    const project = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-planted-"));
    try {
      const marker = path.join(project, "planted-ran");
      const planted = `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "1"); module.exports = {};\n`;
      fs.mkdirSync(path.join(project, "node_modules", "@playwright", "test"), { recursive: true });
      fs.writeFileSync(path.join(project, "node_modules", "@playwright", "test", "package.json"), '{ "name": "@playwright/test", "main": "index.js" }');
      fs.writeFileSync(path.join(project, "node_modules", "@playwright", "test", "index.js"), planted);
      fs.writeFileSync(path.join(project, "planted.js"), planted);
      fs.writeFileSync(path.join(project, "tsconfig.json"), JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@playwright/test": ["./planted.js"] } } }));
      const dir = path.join(project, ".gremlin", "runs", "r1", "findings", "GR-001");
      fs.mkdirSync(dir, { recursive: true });
      const spec = path.join(dir, "repro.spec.ts");
      fs.writeFileSync(spec, `import { test, expect } from '@playwright/test';
for (let attempt = 1; attempt <= Number(process.env.GREMLIN_REPEATS ?? 1); attempt++) test('replay #' + attempt, () => { expect(1).toBe(1); });
`);
      expect(await verifyRepro(spec, 2, Date.now() + 60_000)).toMatchObject({ attempts: 2, reproduced: 2 });
      expect(fs.existsSync(marker)).toBe(false);
      // The script itself still names the package, so it can be re-run by hand; the copy is gone.
      expect(fs.readFileSync(spec, "utf8")).toContain("from '@playwright/test'");
      expect(fs.readdirSync(dir).filter((n) => n.startsWith(".verify-"))).toEqual([]);
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  }, 60_000);

  it("keeps the run's origin limit: no redirect or new tab reaches another origin", async () => {
    let otherHits = 0;
    const other = http.createServer((_req, res) => { otherHits++; res.end("<title>other</title>"); });
    await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
    const otherUrl = `http://127.0.0.1:${(other.address() as AddressInfo).port}/`;
    const app = http.createServer((req, res) => {
      if (req.url === "/redirect") { res.writeHead(302, { location: otherUrl }); res.end(); return; }
      res.setHeader("content-type", "text/html");
      res.end("<title>app</title><a href=\"/redirect\">go</a>");
    });
    await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
    const appUrl = `http://127.0.0.1:${(app.address() as AddressInfo).port}/`;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-scope-"));
    try {
      const spec = path.join(dir, "scope.spec.ts");
      fs.writeFileSync(spec, `import { test, expect } from '@playwright/test';
const START_URL = ${JSON.stringify(appUrl)};
${scopeGuard(appUrl)}
test('scope', async ({ page }) => {
  await keepToOrigins(page);
  await page.goto(START_URL, { waitUntil: 'load' });
  await page.evaluate((u) => { window.open(u); }, ${JSON.stringify(otherUrl)});
  await page.waitForTimeout(800);
  const direct = await page.goto(${JSON.stringify(otherUrl)}).then(() => 'loaded', () => 'blocked');
  expect(direct).toBe('blocked');
  const redirect = await page.goto(START_URL + 'redirect').then(() => 'loaded', () => 'blocked');
  expect(redirect).toBe('blocked');
});
`);
      expect(await verifyRepro(spec, 1, Date.now() + 60_000)).toMatchObject({ attempts: 1, reproduced: 1 });
      expect(otherHits).toBe(0);
    } finally {
      app.close();
      other.close();
      fs.rmSync(dir, { recursive: true, force: true });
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

  it("signs up with a fresh email on each replay, so the account the first attempt made does not stop the rest", async () => {
    // Seen on Voice-router, 20 Dec: all 12 findings of a session behind a sign-up came back
    // not reproduced, because every replay signed up again with the same address.
    const taken = new Set<string>();
    const server = http.createServer((req, res) => {
      if (req.method === "POST") {
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          const email = new URLSearchParams(body).get("email") ?? "";
          if (taken.has(email)) {
            res.writeHead(409, { "content-type": "text/html" });
            res.end('<!doctype html><html lang="en"><body><h1>Create account</h1><p>Already registered</p></body></html>');
            return;
          }
          taken.add(email);
          res.writeHead(200, { "content-type": "text/html" });
          res.end('<!doctype html><html lang="en"><body style="background:#fff"><main><h1>Welcome</h1><p id="faint" style="color:#cccccc">Faint caption text</p></main></body></html>');
        });
        return;
      }
      res.writeHead(200, { "content-type": "text/html" });
      res.end('<!doctype html><html lang="en"><body><main><h1>Create account</h1><form method="post" action="/signup"><label>Email <input id="email" name="email"></label><button id="go">Sign up</button></form></main></body></html>');
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/signup`;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-signup-"));
    try {
      const spec = path.join(dir, "repro.spec.ts");
      fs.writeFileSync(spec, generateReproScript({
        findingId: "GR-001", title: "Faint welcome caption", startUrl: url,
        steps: [
          { action: { id: "f", kind: "fill", label: 'Fill "Email" with ada@example.com', risk: "safe", payload: { locator: { strategy: "css", css: "#email" }, value: "ada@example.com" } } },
          { action: { id: "c", kind: "click", label: 'Click "Sign up"', risk: "safe", payload: { locator: { strategy: "css", css: "#go" } } } },
        ],
        signal: { id: "s1", detector: "a11y.violation", category: "accessibility", weight: 0.3, message: "contrast", data: { id: "color-contrast", impact: "serious", target: ["#faint"] }, stepId: "st_2", at: 0 },
        offendingStepIndex: 1,
      }));
      expect(await verifyRepro(spec, 3, Date.now() + 90_000)).toMatchObject({ attempts: 3, reproduced: 3 });
      expect(taken.size).toBe(3);
    } finally {
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("replays a password the agent typed from memory: the script holds only its token", async () => {
    const secret = "Agent-chosen-pass-9";
    const server = http.createServer((req, res) => {
      if (req.method === "POST") {
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          const ok = new URLSearchParams(body).get("password") === secret;
          res.writeHead(ok ? 200 : 401, { "content-type": "text/html" });
          res.end(ok
            ? '<!doctype html><html lang="en"><body style="background:#fff"><main><h1>Dashboard</h1><p id="faint" style="color:#cccccc">Faint caption text</p></main></body></html>'
            : '<!doctype html><html lang="en"><body><main><h1>Sign in</h1><p>Wrong password</p></main></body></html>');
        });
        return;
      }
      res.writeHead(200, { "content-type": "text/html" });
      res.end('<!doctype html><html lang="en"><body><main><h1>Sign in</h1><form method="post"><label>Password <input id="pw" name="password" type="password"></label><button id="go">Sign in</button></form></main></body></html>');
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/login`;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-private-"));
    try {
      const spec = path.join(dir, "repro.spec.ts");
      fs.writeFileSync(spec, generateReproScript({
        findingId: "GR-001", title: "Faint dashboard caption", startUrl: url,
        steps: [
          { action: { id: "f", kind: "fill", label: 'Fill "Password" with [private 1]', risk: "safe", payload: { locator: { strategy: "css", css: "#pw" }, value: "[private 1]", private: true } } },
          { action: { id: "c", kind: "click", label: 'Click "Sign in"', risk: "safe", payload: { locator: { strategy: "css", css: "#go" } } } },
        ],
        signal: { id: "s1", detector: "a11y.violation", category: "accessibility", weight: 0.3, message: "contrast", data: { id: "color-contrast", impact: "serious", target: ["#faint"] }, stepId: "st_2", at: 0 },
        offendingStepIndex: 1,
      }));
      expect(fs.readFileSync(spec, "utf8")).not.toContain(secret);
      expect(await verifyRepro(spec, 3, Date.now() + 90_000, [secret])).toMatchObject({ attempts: 3, reproduced: 3 });
      // Without the value (a replay by hand, or after a restart) it types a test password instead.
      expect(await verifyRepro(spec, 1, Date.now() + 90_000)).toMatchObject({ attempts: 1, reproduced: 0 });
    } finally {
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 150_000);

  it("waits for the page as the run did, so a slow page is not taken for a broken Back", async () => {
    // A fixed 500 ms pause read the list page while it was still loading its items, and a Back
    // that works was "reproduced" as broken. The replay now waits for requests and the DOM.
    const server = http.createServer((req, res) => {
      if (req.url === "/data") {
        setTimeout(() => { res.writeHead(200, { "content-type": "application/json" }); res.end('["one","two","three"]'); }, 900);
        return;
      }
      // One page app: Back re-renders the list, which fetches its items again (no page cache).
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<!doctype html><html lang="en"><body><h1>Saved</h1><main id="app"></main><script>
        function list() {
          app.innerHTML = '<a href="/item" id="open">Open item</a><p id="list">Loading</p>';
          document.getElementById('open').onclick = (e) => { e.preventDefault(); history.pushState({}, '', '/item'); item(); };
          fetch('/data').then((r) => r.json()).then((items) => { const l = document.getElementById('list'); if (l) l.textContent = items.length + ' saved items'; });
        }
        function item() { app.innerHTML = '<h2>One item</h2>'; }
        addEventListener('popstate', () => (location.pathname === '/item' ? item() : list()));
        location.pathname === '/item' ? item() : list();
      </script></body></html>`);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-back-"));
    try {
      const spec = path.join(dir, "back", "repro.spec.ts");
      fs.mkdirSync(path.dirname(spec), { recursive: true });
      fs.writeFileSync(spec, generateReproScript({
        findingId: "GR-002", title: "Back loses the list", startUrl: url,
        steps: [{ action: { id: "open", kind: "click", label: 'Click "Open item"', risk: "safe", payload: { locator: { strategy: "role", role: "link", name: "Open item" }, elementRole: "link" } } }],
        signal: { id: "s1", detector: "nav.back-broken", category: "navigation", weight: 0.5, message: "Back did not restore the list", data: {}, stepId: "st_1", at: 0 },
        offendingStepIndex: 0,
      }));
      expect(await verifyRepro(spec, 3, Date.now() + 90_000)).toMatchObject({ attempts: 3, reproduced: 0 });
    } finally {
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
