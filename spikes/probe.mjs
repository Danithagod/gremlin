import { chromium } from "playwright";
const b = await chromium.launch();
const p = await b.newPage();
await p.goto("http://127.0.0.1:4319/");
console.log("links:", await p.getByRole("link").allInnerTexts());
console.log("shipping exact:", await p.getByRole("link", { name: "Shipping", exact: true }).count());
console.log("shipping loose:", await p.getByRole("link", { name: "Shipping" }).count());
console.log("aria snapshot footer:", (await p.locator("footer").ariaSnapshot()).slice(0, 400));
await b.close();
