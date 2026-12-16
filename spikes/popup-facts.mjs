// Which controls on the market home page announce that they open hidden UI?
import { spawn } from "node:child_process";
import path from "node:path";
import { chromium } from "playwright";
const server = spawn(process.execPath, [path.join("apps", "market", "server.mjs")], { env: { ...process.env, PORT: "4359", BUGS: "off" }, stdio: ["ignore", "pipe", "ignore"] });
await new Promise((r) => server.stdout.once("data", r));
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:4359/", { waitUntil: "load" });
  await page.waitForTimeout(1500);
  console.log(await page.evaluate(() => [...document.querySelectorAll("[aria-haspopup],[aria-expanded],[aria-controls]")]
    .map((el) => `${el.tagName} "${(el.getAttribute("aria-label") || el.innerText || "").trim().slice(0, 30)}" haspopup=${el.getAttribute("aria-haspopup")} expanded=${el.getAttribute("aria-expanded")}`).join("\n")));
} finally { await browser.close(); server.kill(); }
