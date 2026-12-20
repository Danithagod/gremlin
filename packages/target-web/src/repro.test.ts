import { expect, it } from "vitest";
import type { Action, Signal } from "@gremlin/core";
import { generateReproScript, scriptsFor, webScripts } from "./repro.js";

const click = (label: string): Action => ({
  id: label, kind: "click", label, risk: "safe",
  payload: { locator: { strategy: "role", role: "button", name: label, index: 0 } },
});
const signal = (detector: string, message = "msg", data: unknown = {}): Signal => ({
  id: "s1", detector, category: "error", weight: 0.5, message, data, stepId: "st_1", at: 0,
});
const script = (s: Signal) =>
  generateReproScript({
    findingId: "GR-001", title: "Test", startUrl: "http://localhost:1/",
    steps: [{ action: click('Click "Apply"') }], signal: s, offendingStepIndex: 0,
  });

it("asserts the specific observation instead of a generic error check", () => {
  expect(script(signal("perf.slow-interaction", "slow", { interactionMs: 800 }))).toContain("toBeGreaterThan(500)");
  expect(script(signal("layout.broken-image", "broken", { brokenImages: 1 }))).toContain("naturalWidth === 0");
  expect(script(signal("a11y.violation", "lang", { id: "html-has-lang" }))).toContain("getAttribute('lang')");
  expect(script(signal("some.unknown"))).toContain("No automated assertion available");
});

it("waits for the replayed screen and for network responses before asserting", () => {
  const dead = script(signal("control.dead", "dead"));
  expect(dead).toContain("snapshotState(page)");
  expect(dead).toContain("let before = await snapshotState(page)");
  expect(dead).toContain("stable.text === before.text");
  const invalid = script(signal("form.accepts-invalid", "invalid"));
  expect(invalid).toContain("for (let i = 0; i < 40 && writes.length === 0");
  const slow = script(signal("net.slow", "slow", { url: "http://localhost:1/api/x" }));
  expect(slow).toContain("r.ms > 3000");
  expect(slow).toContain("waitForTimeout(50)");
});

it("replays an accepted invalid form only when the same kind of invalid value goes through", () => {
  const malformed = script(signal("form.accepts-invalid", "invalid", { fields: [{ field: "Email", reason: "wrong format" }] }));
  expect(malformed).toContain('for (const r of ["wrong format"])');
  expect(malformed).toContain("metrics.invalidFields");
  // An older signal without field details keeps the plain check.
  expect(script(signal("form.accepts-invalid", "invalid"))).not.toContain("metrics.invalidFields");
});

it("matches a control's name in any case, and grants the clipboard as a person's browser does", () => {
  const s = script(signal("control.dead", "dead"));
  expect(s).toContain("const matcher = new RegExp('^'");
  expect(s).not.toContain(": name;");
  expect(s).toContain("grantPermissions(['clipboard-read', 'clipboard-write'])");
});

it("signs in before replaying when the run signed in, the same way it did", () => {
  const input = {
    findingId: "GR-002", title: "Save does nothing", startUrl: "http://localhost:5173/dashboard",
    steps: [{ action: click('Click "Save"') }], signal: signal("control.dead", "dead"), offendingStepIndex: 0,
  };
  expect(scriptsFor({})).toBe(webScripts);
  const login = scriptsFor({ loginFile: "/work/app/login.mjs" }).generateReproScript(input);
  // The login module runs once the start page has settled, then the replay starts from the start page again.
  expect(login).toMatch(/await page\.goto\(START_URL[^\n]*\n[^\n]*redirects[^\n]*\n\s*await page\.waitForLoadState\('networkidle'[^\n]*\n[^\n]*login module[^\n]*\n\s*await \(await import\("file:\/\/\/[^"]*login\.mjs"\)\)\.default\(page\);\n\s*await page\.goto\(START_URL/);
  const auth = scriptsFor({ authFile: "/work/app/auth.json" }).generateSoakRepro({
    findingId: "GR-003", title: "Leak", startUrl: "http://localhost:5173/", pathActions: [], loopActions: [], repetitions: 12, metric: "domNodes", grewPercent: 40,
  });
  expect(auth).toMatch(/test\.use\(\{ storageState: "[^"]*auth\.json" \}\);/);
  expect(auth).not.toContain("login module");
});

it("keeps the run's origin limit in every replay it writes", () => {
  const s = script(signal("control.dead", "dead"));
  expect(s).toContain('const ALLOWED_ORIGINS = ["http://localhost:1"];');
  expect(s).toContain("test.use({ serviceWorkers: 'block', acceptDownloads: false });");
  expect(s.indexOf("await keepToOrigins(page);")).toBeLessThan(s.indexOf("await page.goto(START_URL"));
  const soak = webScripts.generateSoakRepro({
    findingId: "GR-009", title: "Grows", startUrl: "http://localhost:2/x", pathActions: [], loopActions: [], repetitions: 3, metric: "nodes", grewPercent: 50,
  });
  expect(soak).toContain('const ALLOWED_ORIGINS = ["http://localhost:2"];');
  expect(soak.indexOf("await keepToOrigins(page);")).toBeLessThan(soak.indexOf("await page.goto(START_URL"));
});
