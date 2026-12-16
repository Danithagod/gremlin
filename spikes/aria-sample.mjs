// Prints accessibility snapshots of a few demo screens, to design the probe parser against.
import { chromium } from "playwright";
import { spawn } from "node:child_process";
const start = (app, port) => new Promise((resolve) => {
  const c = spawn(process.execPath, [`apps/${app}/server.mjs`], { env: { ...process.env, PORT: String(port), BUGS: "off" }, stdio: ["ignore", "pipe", "inherit"] });
  c.stdout.once("data", () => resolve(c));
});
const shop = await start("buggy-shop", 4359);
const ledger = await start("buggy-ledger", 4369);
const b = await chromium.launch();
const p = await b.newPage();
await p.goto("http://127.0.0.1:4359/");
await p.locator("article", { hasText: "Field Notebook" }).getByRole("button", { name: "View details" }).click();
await p.getByRole("button", { name: "Add to cart" }).click();
await p.goto("http://127.0.0.1:4359/cart");
await p.locator("tbody tr").first().waitFor();
console.log("=== CART ===\n" + await p.locator("body").ariaSnapshot());
await p.goto("http://127.0.0.1:4359/");
await p.locator("#product-grid article").first().waitFor();
console.log("=== HOME (head) ===\n" + (await p.locator("body").ariaSnapshot()).split("\n").slice(0, 45).join("\n"));
await p.goto("http://127.0.0.1:4369/");
await p.locator("#expense-rows tr").first().waitFor();
console.log("=== LEDGER ===\n" + await p.locator("body").ariaSnapshot());
await b.close(); shop.kill(); ledger.kill();
