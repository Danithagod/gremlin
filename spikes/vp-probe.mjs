import { chromium } from "playwright";
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 360, height: 640 } });
await p.goto("http://127.0.0.1:4319/", { waitUntil: "load" });
await p.waitForTimeout(600);
const m = await p.evaluate(() => ({ scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth }));
console.log("360px viewport:", JSON.stringify(m), m.scrollW > m.clientW + 2 ? "OVERFLOW" : "no overflow");
await b.close();
