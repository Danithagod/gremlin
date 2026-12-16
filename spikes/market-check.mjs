// Sealed-set check for apps/market. Prints one line per id (PASS/FAIL) without describing anything.
// Usage: node spikes/market-check.mjs   (set MARKET_DEBUG=1 to print failure details to stderr)
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(here, "..", "apps", "market", "server.mjs");
const DEBUG = process.env.MARKET_DEBUG === "1";
const ON_PORT = 4379; // started with BUGS=on
const OFF_PORT = 4369; // started with BUGS=off

function startServer(port, bugs) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SERVER], {
      env: { ...process.env, PORT: String(port), BUGS: bugs },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let err = "";
    child.stderr.on("data", (d) => (err += d));
    child.once("exit", (code) => reject(new Error(`server on ${port} exited (${code}): ${err}`)));
    child.stdout.once("data", () => resolve(child));
  });
}

const cents = (text) => {
  const t = String(text ?? "").trim();
  if (/^free$/i.test(t)) return 0;
  const n = t.replace(/[^0-9.]/g, "");
  return Math.round(Number(n) * 100);
};

async function settle(page) {
  await page.waitForFunction(
    () => !document.querySelector('[data-slot="skeleton"]') && !document.querySelector('[aria-busy="true"]'),
    null,
    { timeout: 15000 },
  );
  await page.waitForTimeout(150);
}

function apiDone(page, method, fragment) {
  return page.waitForResponse((r) => r.request().method() === method && r.url().includes(fragment), { timeout: 15000 });
}

async function open(page, base, mode, route) {
  await page.goto(`${base}${route}${route.includes("?") ? "&" : "?"}bugs=${mode}`);
  await settle(page);
}

async function go(page, base, route) {
  await page.goto(`${base}${route}`);
  await settle(page);
}

async function addFromProduct(page, base, slug, { variant, qty = 1 } = {}) {
  await go(page, base, `/product/${slug}`);
  if (variant) await page.getByRole("radio", { name: variant }).click();
  for (let i = 1; i < qty; i++) await page.getByRole("button", { name: "Increase Quantity" }).click();
  const done = apiDone(page, "POST", "/api/cart/items");
  await page.getByRole("button", { name: "Add to cart" }).click();
  const res = await done;
  if (!res.ok()) throw new Error(`add failed ${res.status()}`);
  await page.waitForTimeout(100);
}

async function summary(page) {
  await settle(page);
  const read = async (id) => {
    const loc = page.getByTestId(id);
    return (await loc.count()) ? cents(await loc.first().innerText()) : 0;
  };
  return {
    subtotal: await read("subtotal"),
    discount: await read("discount"),
    shipping: await read("shipping"),
    tax: await read("tax"),
    total: await read("total"),
  };
}

async function fillCheckout(page, email = "jane.doe@example.com") {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Full name").fill("Jane Doe");
  await page.getByLabel("Street address").fill("12 Elm Street");
  await page.getByLabel("City").fill("Portland");
  await page.getByRole("combobox", { name: "State" }).click();
  await page.getByRole("option", { name: "Oregon" }).click();
  await page.getByLabel("ZIP code").fill("97201");
}

async function placeOrder(page) {
  const done = apiDone(page, "POST", "/api/orders");
  await page.getByRole("button", { name: /Place order/ }).click();
  const res = await done;
  if (!res.ok()) throw new Error(`order failed ${res.status()}`);
  await page.waitForURL(/\/order\//, { timeout: 15000 });
  await settle(page);
}

async function chooseSelect(page, name, option) {
  await page.getByRole("combobox", { name }).click();
  await page.getByRole("option", { name: option }).click();
}

// Each scenario returns true when the sealed defect is observable on screen.
const SCENARIOS = {
  async M01(page, base, mode) {
    await open(page, base, mode, "/");
    const listed = apiDone(page, "GET", "/api/products");
    await chooseSelect(page, "Sort by", "Price: low to high");
    await listed;
    await settle(page);
    for (let i = 0; i < 5; i++) {
      const more = page.getByRole("button", { name: "Load more" });
      if (!(await more.count())) break;
      const p = apiDone(page, "GET", "/api/products");
      await more.click();
      await p;
      await page.waitForTimeout(150);
    }
    const prices = (await page.getByTestId("card-price").allInnerTexts()).map(cents);
    if (prices.length < 20) throw new Error(`only ${prices.length} cards`);
    return prices.some((p, i) => i > 0 && p < prices[i - 1]);
  },

  async M02(page, base, mode) {
    await open(page, base, mode, "/");
    let listed = apiDone(page, "GET", "/api/products");
    await page.getByRole("button", { name: "Tableware" }).click();
    await listed;
    listed = apiDone(page, "GET", "q=oak");
    await page.getByLabel("Search").fill("oak");
    await listed;
    await settle(page);
    await page.waitForFunction(() => !/Loading/.test(document.querySelector('[data-testid="result-count"]')?.textContent ?? "Loading"));
    const countText = await page.getByTestId("result-count").innerText();
    const shownTotal = Number(countText.match(/\d+/)?.[0] ?? NaN);
    const cards = await page.getByRole("list", { name: "Products" }).getByRole("article").count();
    if (cards < 1) throw new Error("no cards");
    return shownTotal !== cards;
  },

  async M03(page, base, mode) {
    await open(page, base, mode, "/product/enameled-dutch-oven");
    await page.getByRole("radio", { name: /7\.25 qt/ }).click();
    await page.waitForTimeout(200);
    const stock = await page.getByTestId("stock").innerText();
    return !/out of stock/i.test(stock);
  },

  async M04(page, base, mode) {
    await open(page, base, mode, "/");
    await addFromProduct(page, base, "stoneware-mug");
    await go(page, base, "/cart");
    await page.getByLabel("Promo code").fill("WELCOME10");
    let done = apiDone(page, "POST", "/api/cart/promo");
    await page.getByRole("button", { name: "Apply" }).click();
    await done;
    done = apiDone(page, "PATCH", "/api/cart/items/");
    await page.getByRole("button", { name: /^Increase Quantity for Speckled Stoneware Mug/ }).click();
    await done;
    const s = await summary(page);
    if (s.subtotal !== 4400) throw new Error(`unexpected subtotal ${s.subtotal}`);
    return s.discount !== Math.round(s.subtotal * 0.1);
  },

  async M05(page, base, mode) {
    await open(page, base, mode, "/");
    await addFromProduct(page, base, "stoneware-mug", { variant: /Speckle White/ });
    await addFromProduct(page, base, "stoneware-mug", { variant: /Midnight/ });
    await go(page, base, "/cart");
    const done = apiDone(page, "DELETE", "/api/cart/items/");
    await page.getByRole("button", { name: "Remove Speckled Stoneware Mug (Midnight)" }).click();
    await done;
    await settle(page);
    const rows = await page.getByTestId("cart-line").allInnerTexts();
    if (rows.length !== 1) throw new Error(`rows ${rows.length}`);
    return !/Speckle White/.test(rows[0]);
  },

  async M06(page, base, mode) {
    await open(page, base, mode, "/");
    await addFromProduct(page, base, "sheet-pan-set");
    await go(page, base, "/checkout");
    const done = apiDone(page, "PUT", "/api/cart/shipping");
    await page.getByRole("radio", { name: /Express/ }).click();
    await done;
    const s = await summary(page);
    if (s.shipping !== 1495) throw new Error(`shipping ${s.shipping}`);
    return s.total !== s.subtotal - s.discount + s.shipping + s.tax;
  },

  async M07(page, base, mode) {
    await open(page, base, mode, "/");
    await addFromProduct(page, base, "bench-scraper", { qty: 2 });
    await go(page, base, "/checkout");
    await fillCheckout(page);
    await placeOrder(page);
    const confirmed = cents(await page.getByTestId("total").innerText());
    await go(page, base, "/account");
    const listed = cents(await page.getByTestId("order-total").first().innerText());
    return confirmed !== listed;
  },

  async M08(page, base, mode) {
    await open(page, base, mode, "/product/olivewood-spoon-set");
    const before = Number((await page.getByTestId("stock").innerText()).match(/\d+/)?.[0]);
    await addFromProduct(page, base, "olivewood-spoon-set", { qty: 3 });
    await go(page, base, "/checkout");
    await fillCheckout(page);
    await placeOrder(page);
    await go(page, base, "/product/olivewood-spoon-set");
    const after = Number((await page.getByTestId("stock").innerText()).match(/\d+/)?.[0]);
    if (!Number.isFinite(before) || !Number.isFinite(after)) throw new Error("no stock number");
    return after !== before - 3;
  },

  async M09(page, base, mode) {
    await open(page, base, mode, "/product/chefs-knife");
    let done = apiDone(page, "POST", "/api/wishlist");
    await page.getByRole("button", { name: "Save for later" }).click();
    await done;
    await go(page, base, "/saved");
    const card = () => page.getByRole("list", { name: "Saved products" }).getByRole("article", { name: "8-inch Chef's Knife" });
    if (!(await card().count())) throw new Error("not saved");
    done = apiDone(page, "DELETE", "/api/wishlist/");
    await page.getByRole("button", { name: "Remove 8-inch Chef's Knife from saved items" }).click();
    await done;
    await page.waitForTimeout(200);
    if (await card().count()) throw new Error("not removed in UI");
    await page.reload();
    await settle(page);
    return (await card().count()) > 0;
  },

  async M10(page, base, mode) {
    await open(page, base, mode, "/");
    await addFromProduct(page, base, "cooling-rack");
    await go(page, base, "/checkout");
    await fillCheckout(page, "jane.doe+kitchen@example.com");
    await page.getByRole("button", { name: /Place order/ }).click();
    await page.waitForTimeout(1500);
    const errorShown = await page.getByText("Enter a valid email address.").count();
    const onOrder = /\/order\//.test(page.url());
    return errorShown > 0 && !onOrder;
  },
};

const ROUTES = ["/", "/?category=cookware&sort=price-desc", "/product/enameled-dutch-oven", "/cart", "/checkout", "/order/TO-00000", "/account", "/saved", "/does-not-exist"];

async function sweepRoutes(browser, base, mode) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let first = true;
  for (const r of ROUTES) {
    if (first) await open(page, base, mode, r);
    else await go(page, base, r);
    first = false;
  }
  await ctx.close();
  return errors;
}

async function runScenario(browser, id, base, mode, offErrors) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => mode === "off" && offErrors.push(`${id}: ${e.message}`));
  try {
    const seen = await SCENARIOS[id](page, base, mode);
    if (DEBUG && process.env.MARKET_SHOTS) await page.screenshot({ path: path.join(process.env.MARKET_SHOTS, `${id}-${mode}.png`), fullPage: true });
    return seen;
  } finally {
    await ctx.close();
  }
}

const servers = [];
let exitCode = 0;
try {
  servers.push(await startServer(ON_PORT, "on"));
  servers.push(await startServer(OFF_PORT, "off"));
  const browser = await chromium.launch();
  const offErrors = [];
  try {
    const only = process.env.MARKET_ONLY ? process.env.MARKET_ONLY.split(",") : null;
    for (const id of Object.keys(SCENARIOS).filter((k) => !only || only.includes(k))) {
      // bugs=on is requested from the server started with BUGS=off and vice versa,
      // so both servers and the per-request override are exercised.
      let line = `${id} PASS`;
      try {
        const on = await runScenario(browser, id, `http://localhost:${OFF_PORT}`, "on", offErrors);
        const off = await runScenario(browser, id, `http://localhost:${ON_PORT}`, "off", offErrors);
        if (!on) line = `${id} FAIL not observed with bugs=on`;
        else if (off) line = `${id} FAIL observed with bugs=off`;
      } catch (err) {
        line = `${id} FAIL scenario error`;
        if (DEBUG) process.stderr.write(`${id}: ${err?.stack ?? err}\n`);
      }
      if (line.includes("FAIL")) exitCode = 1;
      console.log(line);
    }
    const onSweep = await sweepRoutes(browser, `http://localhost:${ON_PORT}`, "on");
    const offSweep = await sweepRoutes(browser, `http://localhost:${OFF_PORT}`, "off");
    const offTotal = offSweep.length + offErrors.length;
    console.log(`routes on: ${ROUTES.length} loaded, ${onSweep.length} page errors`);
    console.log(`routes off: ${ROUTES.length} loaded, ${offTotal} page errors (including scenario pages)`);
    if (offTotal) {
      exitCode = 1;
      if (DEBUG) process.stderr.write([...offSweep, ...offErrors].join("\n") + "\n");
    }
  } finally {
    await browser.close();
  }
} catch (err) {
  console.log(`setup FAIL ${err?.message ?? err}`);
  exitCode = 1;
} finally {
  for (const s of servers) s.kill();
}
process.exit(exitCode);
