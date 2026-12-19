import { expect, it } from "vitest";
import { createServer } from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SelfChange, namesOf } from "./motion.js";
import { createWebTarget } from "./web-target.js";

const page = (hero: string, extra = "") => `- banner:
  - link "Work":
    - /url: /work
  - link "Contact"
- heading "${hero}" [level=1]
- paragraph: Made by hand
- button "Next"${extra}`;

it("reads named entries from an aria snapshot, counted and normalised", () => {
  const names = namesOf(`${page("Design Engineer 2026")}\n- button "Next"\n- text: not named`);
  expect(names.get("design engineer #")).toBe(1);
  expect(names.get("next")).toBe(2);
  expect([...names.keys()]).not.toContain("made by hand");
});

it("learns the parts of a page that change while nothing is done, and nothing from a page still loading", () => {
  const change = new SelfChange();
  expect(change.learn("/", page("Design Engineer"), page("Design Engineer"))).toEqual([]);
  expect(change.learn("/", page("Design Engineer"), page("Creative Developer"))).toEqual(["design engineer", "creative developer"]);
  expect(change.changes("/", "Creative Developer")).toBe(true);
  expect(change.changes("/work", "Creative Developer")).toBe(false);
  expect(change.changes("/", "Work")).toBe(false);
  // Known names are not learned twice; a third slide adds one.
  expect(change.learn("/", page("Creative Developer"), page("Motion Designer"))).toEqual(["motion designer"]);
  // A loader giving way to the page: most of it changed, so it was loading, not moving.
  const loading = new SelfChange();
  expect(loading.learn("/", `- img "Loading"`, page("Design Engineer"))).toEqual([]);
  expect(loading.has("/")).toBe(false);
});

it("keeps one screen for a page that rotates its hero, and looks again before raising a blank page", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-motion-"));
  const logs: string[] = [];
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<html lang="en"><title>Rotating hero</title><body>
      <nav><a href="/work">Work</a><a href="/about">About</a></nav>
      <h1>A small studio that makes careful things</h1>
      <h2 id="slide">Design Engineer</h2>
      <main><p>Some words about the studio, long enough that the page is not blank at all.</p>
      <button onclick="const saved=document.body.innerHTML;document.body.innerHTML='<p>.</p>';setTimeout(()=>{document.body.innerHTML=saved},500)">Flash</button>
      <button onclick="document.body.innerHTML='<p>.</p>'">Wipe</button></main>
      <script>const names=["Design Engineer","Creative Developer","Motion Designer"];let i=0;
      setInterval(()=>{const el=document.getElementById('slide');if(el){i=(i+1)%3;el.textContent=names[i];}},350);</script>
      </body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No port assigned");
  const origin = "http://127.0.0.1:" + address.port;
  const target = createWebTarget({
    storeDir: dir,
    emit: (e) => { if (e.type === "log") logs.push(String(e.message)); },
    writeSurface: () => {},
  });
  try {
    await target.open({ url: origin, allowedOrigins: [origin], headed: false, vision: false, allowDestructive: false, perSurfaceActionCap: 20 });
    const first = await target.observe();
    const ids = new Set([first.id]);
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => setTimeout(r, 400));
      ids.add((await target.observe()).id);
    }
    expect([...ids]).toEqual([first.id]);
    expect(logs.some((m) => /changes on its own/.test(m))).toBe(true);

    const actions = await target.actions(first);
    const flash = await target.perform(actions.find((a) => a.label.includes("Flash"))!, "flash");
    expect(flash.signals.map((s) => s.detector)).not.toContain("nav.blank");
    expect(logs.some((m) => /Looked again: nav\.blank/.test(m))).toBe(true);
    const wipe = await target.perform(actions.find((a) => a.label.includes("Wipe"))!, "wipe");
    expect(wipe.signals.map((s) => s.detector)).toContain("nav.blank");
  } finally {
    await target.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
