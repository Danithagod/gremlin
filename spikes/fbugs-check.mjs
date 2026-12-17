// Checks that each held-out functional bug (F01–F12) fires with ?bugs=f and not with ?bugs=off.
// Usage: node spikes/fbugs-check.mjs   (starts its own servers on ports 4339 and 4349)
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const num = (s) => Number(String(s).replace(/[^0-9.-]/g, ""));

function start(app, port) {
  const child = spawn(process.execPath, [path.join(root, "apps", app, "server.mjs")], {
    env: { ...process.env, PORT: String(port), BUGS: "" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  return new Promise((resolve) => child.stdout.once("data", () => resolve(child)));
}

async function shopChecks(browser, base, mode) {
  const out = {};
  const page = await browser.newPage();
  const go = (p) => page.goto(`${base}${p}?bugs=${mode}`);
  const addToCart = async (name) => {
    await go("/");
    await page.locator("article", { hasText: name }).getByRole("button", { name: "View details" }).click();
    await page.getByRole("button", { name: "Add to cart" }).click();
    await page.locator("#product-dialog").waitFor({ state: "hidden" });
  };
  const cartRows = async () =>
    page.locator("tbody tr").evaluateAll((rows) =>
      rows.map((r) => ({ name: r.children[0].textContent.trim(), price: r.children[1].textContent, qty: r.querySelector("input").value })),
    );

  // F01: subtotal with quantity 2.
  await addToCart("Field Notebook");
  await addToCart("Field Notebook");
  await go("/cart");
  await page.locator("#cart-total").waitFor();
  out.F01 = { ok: num(await page.locator("#cart-total").textContent()) === 24, saw: await page.locator("#cart-total").textContent() };

  // F07: quantity change is not saved.
  await page.getByRole("spinbutton", { name: "Quantity of Field Notebook" }).fill("3");
  await page.getByRole("spinbutton", { name: "Quantity of Field Notebook" }).dispatchEvent("change");
  await page.waitForTimeout(300);
  await page.reload();
  await page.locator("tbody tr").first().waitFor();
  const qtyAfter = await page.getByRole("spinbutton", { name: "Quantity of Field Notebook" }).inputValue();
  out.F07 = { ok: qtyAfter === "3", saw: `qty after reload ${qtyAfter}` };

  // F08: remove the first of two rows.
  await addToCart("Ceramic Mug");
  await go("/cart");
  await page.locator("tbody tr").nth(1).waitFor();
  await page.locator("tbody tr").first().getByRole("button", { name: "Remove" }).click();
  await page.waitForTimeout(400);
  const names = (await cartRows()).map((r) => r.name);
  out.F08 = { ok: !names.includes("Field Notebook") && names.includes("Ceramic Mug"), saw: names.join(", ") };

  // F02: header count after removing the last row.
  await addToCart("Ruler");
  await go("/cart");
  await page.locator("tbody tr").nth(1).waitFor();
  await page.locator("tbody tr").last().getByRole("button", { name: "Remove" }).click();
  await page.waitForTimeout(400);
  const qtySum = (await cartRows()).reduce((n, r) => n + Number(r.qty), 0);
  const badge = num(await page.locator("#cart-count").textContent());
  out.F02 = { ok: badge === qtySum, saw: `badge ${badge}, rows qty ${qtySum}` };

  // F06: confirmation total = items + shipping.
  await go("/checkout");
  await page.getByLabel("Full name").fill("Test Person");
  await page.getByLabel("Email").fill("person@example.test");
  await page.getByLabel("Address").fill("1 Test Street");
  await page.getByRole("button", { name: "Place order" }).click();
  await page.locator("dl.summary").waitFor();
  const dd = await page.locator("dl.summary dd").allTextContents();
  out.F06 = { ok: num(dd[0]) + num(dd[1]) === num(dd[2]), saw: dd.join(" / ") };

  const prices = async () => (await page.locator("#product-grid .price").allTextContents()).map(num);
  const titles = async () => page.locator("#product-grid h3").allTextContents();

  // F03: max price 50.
  await go("/");
  await page.locator("#max-price").fill("50");
  await page.getByRole("button", { name: "Apply price filter" }).click();
  await page.waitForTimeout(1200);
  const ps = await prices();
  out.F03 = { ok: ps.every((p) => p <= 50) && ps.length === 8, saw: ps.join(",") };

  // F04: category home.
  await go("/");
  await page.locator("#category").selectOption("home");
  await page.waitForTimeout(500);
  const homes = ["Aurora Lamp", "Ceramic Mug", "Desk Organizer"];
  const ts = await titles();
  out.F04 = { ok: ts.every((t) => homes.includes(t)), saw: ts.join(", ") };

  // F05: lower-case search for an existing product name.
  await go("/");
  await page.getByRole("searchbox").fill("aurora");
  await page.waitForTimeout(500);
  const found = await titles();
  out.F05 = { ok: found.includes("Aurora Lamp"), saw: found.join(", ") || "(none)" };

  await page.close();
  return out;
}

async function ledgerChecks(browser, base, mode) {
  const out = {};
  const page = await browser.newPage();
  await page.goto(`${base}/?bugs=${mode}`);
  await page.locator("#expense-rows tr").first().waitFor();
  const amounts = async () => (await page.locator("#expense-rows tr td:nth-child(2)").allTextContents()).map(num);
  const total = async () => num(await page.locator("#total").textContent());
  const balanceSum = async () =>
    Math.round((await page.locator("#balances strong").allTextContents()).map(num).reduce((a, b) => a + b, 0) * 100);

  // F09: 100.00 split three ways.
  await page.getByLabel("Description").fill("Dinner");
  await page.getByLabel("Amount ($)").fill("100");
  await page.getByRole("checkbox", { name: "Chen" }).uncheck();
  await page.getByRole("button", { name: "Add expense" }).click();
  await page.waitForTimeout(400);
  out.F09 = { ok: (await balanceSum()) === 0, saw: `balances sum ${(await balanceSum()) / 100}` };

  // F10: edit an amount.
  const before = await page.locator("#expense-rows tr").count();
  await page.getByRole("button", { name: "Edit Coffee" }).click();
  await page.getByLabel("Amount ($)").fill("15");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.waitForTimeout(400);
  const after = await page.locator("#expense-rows tr").count();
  out.F10 = { ok: after === before, saw: `rows ${before} -> ${after}` };

  // F12: delete and check total = sum of listed amounts.
  await page.getByRole("button", { name: "Delete Taxi to the airport" }).click();
  await page.waitForTimeout(400);
  const sum = (await amounts()).reduce((a, b) => a + b, 0);
  out.F12 = { ok: Math.abs((await total()) - sum) < 0.005, saw: `total ${await total()}, listed sum ${sum}` };

  // F11: filter by Asha.
  await page.getByLabel("Show expenses for").selectOption("Asha");
  await page.waitForTimeout(400);
  const rows = await page.locator("#expense-rows tr").evaluateAll((rs) =>
    rs.map((r) => `${r.children[2].textContent}|${r.children[3].textContent}`),
  );
  out.F11 = { ok: rows.every((r) => r.includes("Asha")), saw: rows.join(" ; ") };

  await page.close();
  return out;
}

const browser = await chromium.launch();
const results = {};
for (const mode of ["f", "off"]) {
  const shop = await start("buggy-shop", 4339);
  const ledger = await start("buggy-ledger", 4349);
  try {
    const r = await shopChecks(browser, `http://127.0.0.1:4339`, mode);
    for (const [k, v] of Object.entries(r)) results[`${k}:${mode}`] = v;
  } finally {
    shop.kill();
  }
  try {
    const r = await ledgerChecks(browser, `http://127.0.0.1:4349`, mode);
    for (const [k, v] of Object.entries(r)) results[`${k}:${mode}`] = v;
  } finally {
    ledger.kill();
  }
}
await browser.close();

let failures = 0;
for (const id of ["F01", "F02", "F03", "F04", "F05", "F06", "F07", "F08", "F09", "F10", "F11", "F12"]) {
  const on = results[`${id}:f`];
  const off = results[`${id}:off`];
  const good = on && off && !on.ok && off.ok;
  if (!good) failures++;
  console.log(`${good ? "PASS" : "FAIL"} ${id}  bugs=f: ${on?.ok ? "correct" : "BUGGY"} (${on?.saw})  |  bugs=off: ${off?.ok ? "correct" : "BUGGY"} (${off?.saw})`);
}
process.exit(failures ? 1 : 0);
