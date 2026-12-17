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
