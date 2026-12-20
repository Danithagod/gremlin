import { expect, it } from "vitest";
import { createServer } from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createWebTarget } from "./web-target.js";
import { inspectLayout } from "./layout.js";
import { chromium } from "playwright";
import { Recording } from "./evidence.js";
import { spawnSync } from "node:child_process";

it("checks only visible clipped text and overlapping peers, and mobile-sized targets", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
    await page.setContent(`<style>button{width:60px;height:38px}</style>
      <div id="clip" style="width:40px;overflow:hidden;white-space:nowrap">Clipped words</div>
      <div style="width:40px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">Allowed ellipsis</div>
      <button id="one">One</button><button id="two" style="margin-left:-30px">Two</button>
      <button id="tiny" style="width:20px;height:20px"></button>`);
    const result = await page.evaluate(inspectLayout);
    expect(result.clipped).toEqual(["div#clip"]);
    expect(result.small).toEqual(["button#tiny"]);
    expect(result.overlaps).toEqual(["button#one / button#two"]);
    await page.setContent("<button style='width:60px;height:36px'>Okay</button>");
    expect(await page.evaluate(inspectLayout)).toEqual({ clipped: [], overlaps: [], small: [] });
    // A panel over a backdrop: its controls sit above page links, which a person cannot reach.
    await page.setContent(`<style>a,button{display:block;width:120px;height:40px}</style>
      <a href="#x">Page link</a><a href="#y">Another link</a>
      <div style="position:fixed;inset:0;background:rgba(0,0,0,.6)"><button>Panel action</button><a href="#z">Panel link</a></div>`);
    expect((await page.evaluate(inspectLayout)).overlaps).toEqual([]);
    // A button inside a field that keeps its text clear of it is fine; text under it is not.
    const inset = (pad: number) => `<div style="position:relative;width:300px">
      <input id="q" style="box-sizing:border-box;width:300px;height:40px;padding-right:${pad}px">
      <button id="go" style="position:absolute;right:4px;top:4px;width:64px;height:32px">Check</button></div>`;
    await page.setContent(inset(76));
    expect((await page.evaluate(inspectLayout)).overlaps).toEqual([]);
    await page.setContent(inset(4));
    expect((await page.evaluate(inspectLayout)).overlaps).toEqual(["input#q / button#go"]);
  } finally {
    await browser.close();
  }
}, 15_000);

it("records scoped evidence, detects failed submissions and commits numeric changes immediately", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-test-"));
  const events: { type: string; reason?: string }[] = [];
  const server = createServer((req, res) => {
    if (req.url?.startsWith("/invalid")) { res.writeHead(422); res.end(); return; }
    if (req.url === "/change") { res.writeHead(500); res.end(); return; }
    if (req.url === "/save") { res.writeHead(201); res.end(); return; }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<html lang="en"><title>Testing the web target</title><body>
      <h1>Local test fixture for the Gremlin web target</h1>
      <button>Delete</button><button>Apply coupon</button><a href="/download" download>File</a>
      <a href="https://example.invalid/">External</a>
      <form onsubmit="event.preventDefault(); console.log('testing'); fetch('/invalid?exclude=query',{method:'POST',body:'body-only'})">
        <button>Save</button>
      </form>
      <label>Quantity <input type="number" min="0" value="1" onchange="fetch('/change',{method:'PATCH'})"></label>
      <button onclick="fetch('/save',{method:'POST',body:'one'})">Store</button>
      <button onclick="this.remove()">Hide</button>
      <nav><button class="tab tab-on">General</button><button class="tab">Colors</button><button class="tab">Logos</button></nav>
      <div class="tsqd-parent-container"><button>Offline mode</button></div><button aria-label="Toggle router devtools">R</button>
      <div id="viewport" style="transform: scale(1)">canvas</div><button onclick="document.getElementById('viewport').style.transform='scale(1.25)'">Zoom in</button>
      <div id="spinner"></div><script>setInterval(() => { document.getElementById('spinner').style.width = (Date.now() % 50) + 'px'; }, 30);</script>
      </body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No port assigned");
  const origin = "http://127.0.0.1:" + address.port;
  const target = createWebTarget({ storeDir: dir, emit: (e) => events.push(e), writeSurface: () => {} });
  try {
    try {
      await target.open({ url: origin, allowedOrigins: [origin], headed: false, vision: false, allowDestructive: false, perSurfaceActionCap: 20 });
      const actions = await target.actions(await target.observe());
      expect(actions.some((a) => /Delete|File|External/.test(a.label))).toBe(false);
      // A framework's devtools on a dev server are not the app: their controls are not offered.
      expect(actions.some((a) => /Offline mode|devtools/i.test(a.label))).toBe(false);
      expect(events.filter((e) => e.type === "action.skipped")).toHaveLength(3);
      const submit = await target.perform(actions.find((a) => a.label.includes("Save"))!, "submit");
      expect(submit.signals.map((s) => s.detector)).toEqual(expect.arrayContaining(["net.4xx", "form.silent-failure"]));
      const edit = await target.perform(actions.find((a) => a.kind === "fill")!, "quantity");
      expect(edit.signals.some((s) => s.detector === "net.5xx")).toBe(true);
      const dead = await target.perform(actions.find((a) => a.label.includes("Apply coupon"))!, "dead");
      expect(dead.signals.some((s) => s.detector === "control.dead")).toBe(true);
      const store = actions.find((a) => a.label.includes("Store"))!;
      const once = await target.perform(store, "once");
      expect(once.signals.some((s) => s.detector.startsWith("form."))).toBe(false);
      const twice = await target.perform({ ...store, payload: { ...(store.payload as object), repeat: 2 } }, "twice");
      expect(twice.signals.some((s) => s.detector === "form.duplicate-submit")).toBe(true);
      const hidden = await target.perform(actions.find((a) => a.label.includes("Hide"))!, "hide");
      expect(hidden.signals.some((s) => s.detector === "control.dead")).toBe(false);
      // The open tab, marked only by its styling, is not dead; a tab beside it that does nothing is.
      const openTab = await target.perform(actions.find((a) => a.label.includes("General"))!, "open-tab");
      expect(openTab.signals.some((s) => s.detector === "control.dead")).toBe(false);
      const otherTab = await target.perform(actions.find((a) => a.label.includes("Colors"))!, "other-tab");
      expect(otherTab.signals.some((s) => s.detector === "control.dead")).toBe(true);
      // A click that only moves a transform did something; a running animation beside a dead tab
      // (the spinner above, restyled every 30 ms) did not hide it.
      const zoom = await target.perform(actions.find((a) => a.label.includes("Zoom in"))!, "zoom");
      expect(zoom.signals.some((s) => s.detector === "control.dead")).toBe(false);
      await target.setViewport(1440, 900);
      const reload = actions.find((a) => a.kind === "navigate")!;
      await target.perform(reload, "wide");
      expect(fs.readFileSync(path.join(dir,"steps","wide","after.png")).readUInt32BE(16)).toBe(1280);
    } finally {
      await target.close();
    }
    const har = fs.readFileSync(path.join(dir, "har", "network.har"), "utf8");
    expect(har).not.toMatch(/exclude=query|body-only/);
    expect(JSON.parse(har).log.entries.some((e: { response: {status:number} }) => e.response.status === 422)).toBe(true);
    expect(fs.readFileSync(path.join(dir, "steps", "submit", "console.txt"), "utf8")).toContain("testing");
    expect(fs.readFileSync(path.join(dir, "steps", "submit", "network.json"), "utf8")).not.toMatch(/exclude=query|body-only/);
    if (spawnSync("ffmpeg", ["-version"], { windowsHide: true }).status === 0) {
      expect(await target.clip("submit", path.join(dir, "clip.webm"))).toBe(true);
    }
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, 20_000);

it("discards recordings of private controls", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-test-"));
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ recordVideo: { dir } });
    const page = await context.newPage();
    const recording = new Recording();
    recording.watch(page);
    await page.setContent('<input type="password">');
    await recording.screenshot(page, await context.newCDPSession(page), path.join(dir, "masked.png"), "private");
    await context.close();
    await recording.finish(page);
    expect(fs.readdirSync(dir).some((name) => name.endsWith(".webm"))).toBe(false);
    expect(await recording.clip("private", path.join(dir, "clip.webm"))).toBe(false);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, 10_000);

it("runs a trusted local page setup, detects slow interactions and blocks navigation outside scope", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-test-"));
  const loginFile = path.join(dir, "setup.mjs");
  fs.writeFileSync(loginFile, 'export default async function setup(page) { await page.evaluate(() => document.title = "Prepared"); }');
  let outsideVisits = 0;
  const outside = createServer((_req,res) => { outsideVisits++; res.end(); });
  await new Promise<void>((resolve) => outside.listen(0, "127.0.0.1", resolve));
  const addr = outside.address();
  if (!addr || typeof addr === "string") throw Error("No port assigned");
  const server = createServer((req,res) => {
    if (req.url === "/slow") { setTimeout(() => res.end("ok"), 3200); return; }
    if (req.url === "/redirect") {
      res.writeHead(302, { location: "http://127.0.0.1:" + addr.port });
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<html lang="en"><body>
      <button onclick="fetch('/slow'); setTimeout(() => document.querySelector('p').style.marginTop='300px', 850)">Wait</button>
      <p style="height:320px; background:cyan">Measure movement of the section of visible text below the Wait control.</p>
      <a href="/redirect">Next</a></body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No port assigned");
  const origin = "http://127.0.0.1:" + address.port;
  const events: { type: string }[] = [];
  const target = createWebTarget({storeDir: dir, writeSurface: () => {}, emit: (e) => events.push(e)});
  try {
    try {
      await target.open({url: origin, loginFile, allowedOrigins: [origin], headed:false, vision:false, allowDestructive:false, perSurfaceActionCap:20});
      const surface = await target.observe();
      expect((surface.payload as { title:string }).title).toBe("Prepared");
      const actions = await target.actions(surface);
      const obs = await target.perform(actions.find((a) => a.label.includes("Wait"))!, "wait");
      expect(obs.signals.map((s) => s.detector)).toEqual(expect.arrayContaining(["net.slow","perf.layout-shift"]));
      await target.perform(actions.find((a) => a.label.includes("Next"))!, "next");
      expect(outsideVisits).toBe(0);
      expect(events.some((e) => e.type === "action.skipped")).toBe(true);
    } finally {
      await target.close();
    }
    expect(fs.existsSync(path.join(dir, "trace","trace.zip"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "video"))).toBe(false);
  } finally {
    server.close();
    outside.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, 20_000);

it("reports a declared web font that Chrome did not draw", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-font-"));
  const server = createServer((req, res) => {
    if (req.url !== "/") { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<html lang="en"><title>Fonts</title><style>
      @font-face{font-family:Brandface;src:url(/missing.woff2) format("woff2")}
      body{font-family:Arial,sans-serif} h1{font-family:Brandface,Georgia,serif}
      </style><body><h1>Heading in the brand face</h1><p>Body text</p></body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No port assigned");
  const origin = "http://127.0.0.1:" + address.port;
  const target = createWebTarget({ storeDir: dir, emit: () => {}, writeSurface: () => {} });
  try {
    await target.open({ url: origin, allowedOrigins: [origin], headed: false, vision: false, allowDestructive: false, perSurfaceActionCap: 20 });
    const facts = await target.designFacts(null);
    const fallback = facts.facts.find((f) => f.kind === "font-fallback");
    expect(fallback?.expected).toBe("brandface");
    expect(fallback?.value).toMatch(/georgia/i);
    expect(fallback?.selector).toBe("h1");
    expect(facts.system.fonts.find((f) => f.family === "arial")?.rendered).toMatch(/arial/i);
    expect(await target.designCrop(fallback!.boxes, "F1", path.join(dir, "crop.png"))).toBe(true);
  } finally {
    await target.close();
    server.close();
  }
}, 30_000);

/** A search panel like many docs sites have: a fixed full-window backdrop, no dialog markup. */
const panelPage = (escapeCloses: boolean) => `<html lang="en"><title>Panel</title><body style="margin:0;font:16px Arial">
  <nav><a href="/theming">Theming</a><a href="/intro">Introduction</a></nav>
  <button id="open" onclick="document.getElementById('layer').style.display='block'">Search docs</button>
  <div id="layer" style="display:none;position:fixed;inset:0;z-index:50">
    <div onclick="document.getElementById('layer').style.display='none'" style="position:absolute;inset:0;background:rgba(0,0,0,.6)"></div>
    <div style="position:relative;margin:120px auto;width:400px;background:#fff;padding:16px">
      <input placeholder="Search documentation..."><button onclick="document.getElementById('layer').style.display='none'">×</button>
      <a href="/theming">Theming</a>
      <p>ESC to close</p>
    </div>
  </div>
  <script>${escapeCloses ? "document.addEventListener('keydown',e=>{if(e.key==='Escape')document.getElementById('layer').style.display='none'})" : ""}</script>
</body></html>`;

it("treats a panel that blocks the page as a modal, and reports Escape that does not close it", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-panel-"));
  let escapeCloses = true;
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(req.url === "/" ? panelPage(escapeCloses) : `<html lang="en"><title>Page</title><body><h1>${req.url}</h1><p>Some page content here for the test.</p></body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No port assigned");
  const origin = "http://127.0.0.1:" + address.port;
  const target = createWebTarget({ storeDir: dir, emit: () => {}, writeSurface: () => {} });
  const open = async () => {
    await target.perform({ id: "home", kind: "navigate", label: "Open /", risk: "safe", payload: { locator: { strategy: "css", css: "body" }, key: "goto", url: "/" } });
    const actions = await target.actions(await target.observe());
    await target.perform(actions.find((a) => a.label === 'Click "Search docs"')!);
    return target.actions(await target.observe());
  };
  try {
    await target.open({ url: origin, allowedOrigins: [origin], headed: false, vision: false, allowDestructive: false, perSurfaceActionCap: 30 });
    // With the panel open, only its controls are offered, plus Escape.
    let inPanel = await open();
    const labels = inPanel.map((a) => a.label);
    expect(labels).toContain("Press Escape to close the dialog");
    expect(labels).not.toContain('Click "Introduction"');
    const theming = inPanel.filter((a) => a.label === 'Click "Theming"');
    expect(theming).toHaveLength(1);
    expect((theming[0]!.payload as { locator: { index: number } }).locator.index).toBe(1);

    // Escape works: no signal, panel gone.
    let obs = await target.perform(inPanel.find((a) => a.kind === "press")!);
    expect(obs.signals.map((s) => s.detector)).not.toContain("a11y.escape-not-closing");
    expect((await target.actions(await target.observe())).map((a) => a.label)).toContain('Click "Introduction"');

    // Escape does nothing although the panel says it does: reported.
    escapeCloses = false;
    inPanel = await open();
    obs = await target.perform(inPanel.find((a) => a.kind === "press")!);
    expect(obs.signals.map((s) => s.detector)).toContain("a11y.escape-not-closing");

    // A click on a control under the panel fails at once, as covered, and is not a dead control.
    const behind = { id: "intro", kind: "click" as const, label: 'Click "Introduction"', risk: "safe" as const, payload: { locator: { strategy: "role" as const, role: "link", name: "Introduction", index: 0 }, elementRole: "link" } };
    const t0 = Date.now();
    obs = await target.perform(behind);
    expect(Date.now() - t0).toBeLessThan(4000);
    expect(obs.actionError).toMatch(/covered by/);
    expect(obs.signals.map((s) => s.detector)).not.toContain("control.timeout");
  } finally {
    await target.close();
    server.close();
  }
}, 60_000);

it("reads contrast off the screen, and finds content cut off at the window edge", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-ink-"));
  const server = createServer((req, res) => {
    if (req.url !== "/") { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<html lang="en"><title>Ink</title><style>
      html,body{overflow-x:hidden} body{margin:0;background:#030005;color:#e6e6e6;font:16px Arial,sans-serif}
      a{display:inline-block;padding:12px 24px;margin:16px;text-decoration:none}
      .layered{position:relative;z-index:0;color:#1a2e05}
      .layered span{position:absolute;inset:0;z-index:-1;background:#90ffb5;border-radius:8px}
      .orange{background:#ff6f00;color:#ffffff}
      .wide{width:514px;margin:24px 0 24px -62px;font-size:40px}
      .hero{overflow-x:hidden}
      .track{overflow:hidden;white-space:nowrap} .track div{display:inline-block;width:300px;margin-right:16px;white-space:normal}
      .grad{background:linear-gradient(90deg,#ff6f00,#ff7a10);color:#ffffff}
    </style><body>
      <a class="layered" href="#a"><span></span>Get Started</a>
      <a class="orange" href="#b">View Demo</a>
      <p style="opacity:.3;color:#ffffff;margin:16px">Choose your allegiance.</p>
      <p style="margin:16px">Readable body copy on the dark page.</p>
      <section class="hero"><h1 class="wide">A hero title wider than a phone</h1></section>
      <div class="track"><div><h3>First card</h3></div><div><h3>Second card peeking in</h3></div></div>
      <a class="grad" href="#c">Gradient action</a>
      <nextjs-portal><div style="position:fixed;bottom:8px;left:8px;background:#777;color:#888">N</div></nextjs-portal>
    </body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No port assigned");
  const origin = "http://127.0.0.1:" + address.port;
  const target = createWebTarget({ storeDir: dir, emit: () => {}, writeSurface: () => {} });
  try {
    await target.open({ url: origin, allowedOrigins: [origin], headed: false, vision: false, allowDestructive: false, perSurfaceActionCap: 20 });
    await target.setViewport!(390, 844);
    const facts = await target.designFacts(null);
    const contrast = facts.facts.filter((f) => f.kind === "contrast");
    const samples = contrast.map((f) => f.sample);
    // The label sits on a light fill drawn by a sibling layer: readable, not reported.
    expect(samples).not.toContain("Get Started");
    // White on orange fails, read from the pixels.
    const orange = contrast.find((f) => f.sample === "View Demo");
    expect(orange?.message).toMatch(/read from the screen/);
    expect(Number.parseFloat(orange!.value)).toBeGreaterThan(2.5);
    expect(Number.parseFloat(orange!.value)).toBeLessThan(3.1);
    // Faded text fails although its colour is white.
    expect(samples).toContain("Choose your allegiance.");
    expect(samples).not.toContain("Readable body copy on the dark page.");
    // The dev-server badge is not the app.
    expect(samples).not.toContain("N");
    // Over a gradient there is no background colour in the styles; the pixels have one.
    expect(samples).toContain("Gradient action");
    const off = facts.facts.find((f) => f.kind === "offscreen");
    expect(off?.sample).toBe("A hero title wider than a phone");
    expect(off?.value).toBe("-62..452px");
    expect(off?.count).toBe(1);
  } finally {
    await target.close();
    server.close();
  }
}, 30_000);

it("clicks a control inside a shadow tree, which is not covered by its own host", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-shadow-"));
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<html lang="en"><title>Shadow</title><body><p id="out">Not clicked yet</p><x-card></x-card><script>
      customElements.define("x-card", class extends HTMLElement { connectedCallback() {
        const root = this.attachShadow({ mode: "open" });
        root.innerHTML = '<div style="padding:16px;background:#eee"><button>Shadow action</button></div>';
        root.querySelector("button").onclick = () => { document.getElementById("out").textContent = "Clicked"; };
      } });
    </script></body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No port assigned");
  const origin = "http://127.0.0.1:" + address.port;
  const target = createWebTarget({ storeDir: dir, emit: () => {}, writeSurface: () => {} });
  try {
    await target.open({ url: origin, allowedOrigins: [origin], headed: false, vision: false, allowDestructive: false, perSurfaceActionCap: 20 });
    const obs = await target.perform({ id: "s", kind: "click", label: 'Click "Shadow action"', risk: "safe", payload: { locator: { strategy: "role", role: "button", name: "Shadow action", index: 0 }, elementRole: "button" } });
    expect(obs.actionError).toBeUndefined();
    expect(obs.state?.after).toContain("Clicked");
  } finally {
    await target.close();
    server.close();
  }
}, 30_000);

it("records which fields an unvalidated form submitted, and how each was invalid", async () => {
  const { SETTLE_INIT_SCRIPT } = await import("./settle.js");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.addInitScript({ content: SETTLE_INIT_SCRIPT });
    const html = `<form novalidate onsubmit="event.preventDefault()">
      <label for="n">Full name</label><input id="n" required>
      <label>Email <input type="email" name="email"></label>
      <input type="number" name="qty" min="1" value="1">
      <button>Send</button></form>`;
    await page.goto("data:text/html," + encodeURIComponent(html));
    await page.evaluate(() => (window as unknown as { __gremlinResetStep(): void }).__gremlinResetStep());
    await page.fill("input[type=email]", "not-an-email");
    await page.click("button");
    const state = await page.evaluate(() => (window as unknown as { __gremlinSettleState(): { invalidSubmit: boolean; invalidFields: unknown[] } }).__gremlinSettleState());
    expect(state.invalidSubmit).toBe(true);
    expect(state.invalidFields).toEqual([
      { field: "Full name", reason: "empty" },
      { field: "Email", reason: "wrong format" },
    ]);
  } finally {
    await browser.close();
  }
}, 15_000);

it("finds a control by the name read off the page when CSS changed its case", async () => {
  const { resolveLocator } = await import("./locator.js");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<a href="#guide" style="text-transform:uppercase">Rate Limits guide</a><button>Cart 3</button>`);
    expect(await page.locator("a").innerText()).toBe("RATE LIMITS GUIDE");
    expect(await resolveLocator(page, { strategy: "role", role: "link", name: "RATE LIMITS GUIDE", index: 0 }).count()).toBe(1);
    expect(await resolveLocator(page, { strategy: "role", role: "button", name: "Cart 0", index: 0 }).count()).toBe(1);
    // Still the whole name: "Rate" alone is not the link.
    expect(await resolveLocator(page, { strategy: "role", role: "link", name: "Rate", index: 0 }).count()).toBe(0);
  } finally {
    await browser.close();
  }
}, 15_000);

it("chooses an option in a select inside its label, whose text sits in a span (seen on Voice-router)", async () => {
  const { resolveLocator } = await import("./locator.js");
  const { collectDomFacts } = await import("./domfacts.js");
  const { recipeFor } = await import("./actions.js");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<label><span>Select amount (USD)</span>
      <select><option value="10">$10.00 credits</option><option value="25" selected>$25.00 credits</option><option value="50">$50.00 credits</option></select></label>`);
    const facts = await collectDomFacts(page);
    const i = facts.elements.findIndex((e) => e.tag === "select");
    // The label's text only, not every option.
    expect(facts.elements[i]!.name).toBe("Select amount (USD)");
    const recipe = recipeFor(facts, i, facts.elements[i]!);
    await resolveLocator(page, recipe).selectOption("10", { timeout: 3000 });
    expect(await page.locator("select").inputValue()).toBe("10");
    // Still found after the choice changed the browser's name for it.
    expect(await resolveLocator(page, recipe).count()).toBe(1);
  } finally {
    await browser.close();
  }
}, 15_000);

it("names controls without their aria-hidden parts, as the browser does (seen on Voice-router)", async () => {
  const { resolveLocator } = await import("./locator.js");
  const { collectDomFacts } = await import("./domfacts.js");
  const { recipeFor } = await import("./actions.js");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<button onclick="this.dataset.open='yes'"><span>What does zero-markup BYOK mean?</span> <span aria-hidden="true">+</span></button>
      <label for="em"><span>Email</span> <span aria-hidden="true">*</span></label><input id="em">`);
    const facts = await collectDomFacts(page);
    const i = facts.elements.findIndex((e) => e.tag === "button");
    expect(facts.elements[i]!.name).toBe("What does zero-markup BYOK mean?");
    expect(facts.elements.find((e) => e.tag === "input")!.name).toBe("Email");
    await resolveLocator(page, recipeFor(facts, i, facts.elements[i]!)).click({ timeout: 3000 });
    expect(await page.locator("button").getAttribute("data-open")).toBe("yes");
  } finally {
    await browser.close();
  }
}, 15_000);

it("offers the controls of a screen whose whole content is a status region, but not a toast's", async () => {
  const { collectDomFacts } = await import("./domfacts.js");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<div role="status"><p>Workspace billing</p><h1>Couldn't confirm payment.</h1><button>Retry</button></div>
      <div role="status" style="position:fixed;bottom:8px;right:8px;width:200px"><span>Saved</span><button>Undo</button></div>`);
    const facts = await collectDomFacts(page);
    const byName = (n: string) => facts.elements.find((e) => e.name === n);
    expect(byName("Retry")?.inLive).toBeFalsy();
    expect(byName("Undo")?.inLive).toBe(true);
  } finally {
    await browser.close();
  }
}, 15_000);

it("types a password the agent gave into the field, while everything recorded holds only its token", async () => {
  const { privateToken } = await import("@gremlin/core");
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end('<!doctype html><html lang="en"><body><main><h1>Sign in</h1><label>Password <input id="pw" type="password"></label><button>Sign in</button></main></body></html>');
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-pw-"));
  const events: { type: string }[] = [];
  const target = createWebTarget({ storeDir: dir, emit: (e) => events.push(e), writeSurface: () => {} });
  const secret = "Agent-typed-Pass-42";
  try {
    await target.open({ url: origin, allowedOrigins: [origin], headed: false, vision: false, allowDestructive: false, perSurfaceActionCap: 20, privateFields: true, runId: "run-pw-target" });
    const actions = await target.actions(await target.observe());
    const field = actions.find((a) => (a.payload as { private?: boolean }).private)!;
    expect(field.label).toBe('Fill "Password" (password: give the value to type)');
    const token = privateToken("run-pw-target", secret);
    await target.perform({ ...field, label: `Fill "Password" with ${token}`, payload: { ...(field.payload as object), value: token } }, "pw");
    expect(await (target as unknown as { page: import("playwright").Page }).page.locator("#pw").inputValue()).toBe(secret);
    expect(JSON.stringify(events)).not.toContain(secret);
  } finally {
    await target.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);

it("does not call a preset dead for doing nothing the second time, but still catches a toggle that works once", async () => {
  // Seen on Voice-router docs: the DIARIZED preset, clicked twice, was reported dead.
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<!doctype html><html lang="en"><body><main><h1>Playground</h1>
      <button onclick="document.getElementById('model').textContent='Model: diarized'">Diarized</button>
      <button aria-expanded="false" onclick="if (!this.dataset.used) { this.dataset.used = '1'; this.setAttribute('aria-expanded', 'true'); document.getElementById('more').hidden = false; }">More options</button>
      <p id="model">Model: default</p><p id="more" hidden>Extra settings</p></main></body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-preset-"));
  const target = createWebTarget({ storeDir: dir, emit: () => {}, writeSurface: () => {} });
  const dead = (o: { signals: { detector: string }[] }) => o.signals.some((s) => s.detector === "control.dead");
  try {
    await target.open({ url: origin, allowedOrigins: [origin], headed: false, vision: false, allowDestructive: false, perSurfaceActionCap: 20 });
    const find = async (label: string) => (await target.actions(await target.observe())).find((a) => a.label.includes(label))!;
    expect(dead(await target.perform(await find("Diarized"), "p1"))).toBe(false);
    expect(dead(await target.perform(await find("Diarized"), "p2"))).toBe(false);
    expect(dead(await target.perform(await find("More options"), "t1"))).toBe(false);
    expect(dead(await target.perform(await find("More options"), "t2"))).toBe(true);
  } finally {
    await target.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);

it("does not report controls hidden behind an open menu that holds focus, but does report them otherwise", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-hidden-"));
  const page = (popup: boolean) => `<html lang="en"><title>Hidden</title><body>
    <header aria-hidden="true"><button>Home</button></header>
    <main><h1>Orders</h1>${popup ? `<div role="listbox" aria-label="Severity"><div role="option" id="opt" tabindex="0" aria-selected="true">Any severity</div></div>
    <script>document.getElementById("opt").focus()</script>` : ""}</main></body></html>`;
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page(req.url === "/popup"));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No port assigned");
  const origin = "http://127.0.0.1:" + address.port;
  const target = createWebTarget({ storeDir: dir, emit: () => {}, writeSurface: () => {} });
  const hiddenFocus = async (url: string) => {
    const obs = await target.perform({ id: url, kind: "navigate", label: `Open ${url}`, risk: "safe", payload: { locator: { strategy: "css", css: "body" }, key: "goto", url } });
    return obs.signals.some((s) => s.detector === "a11y.violation" && (s.data as { id?: string }).id === "aria-hidden-focus");
  };
  try {
    await target.open({ url: origin, allowedOrigins: [origin], headed: false, vision: false, allowDestructive: false, perSurfaceActionCap: 30 });
    expect(await hiddenFocus("/popup")).toBe(false);
    expect(await hiddenFocus("/plain")).toBe(true);
  } finally {
    await target.close();
    server.close();
  }
}, 30_000);
