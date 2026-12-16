// Why did the icon-only #fav button stop raising a11y.violation on buggy-shop (bugs b)?
import { spawn } from "node:child_process";
import path from "node:path";
import { chromium } from "playwright";
const s = spawn(process.execPath, [path.join("apps", "buggy-shop", "server.mjs")], { env: { ...process.env, PORT: "4357", BUGS: "b" }, stdio: ["ignore", "pipe", "ignore"] });
await new Promise((r) => s.stdout.once("data", r));
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (const p of ["/", "/cart", "/contact"]) {
    await page.goto("http://127.0.0.1:4357" + p, { waitUntil: "load" });
    await page.waitForTimeout(800);
    const fav = await page.evaluate(() => {
      const el = document.getElementById("fav");
      if (!el) return "no #fav";
      const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
      return { html: el.outerHTML.slice(0, 120), w: r.width, h: r.height, vis: st.visibility, disp: st.display, text: JSON.stringify(el.innerText), inLive: Boolean(el.closest("[aria-live]")) };
    });
    console.log(p, JSON.stringify(fav));
  }
} finally { await browser.close(); s.kill(); }
