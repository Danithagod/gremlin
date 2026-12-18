// buggy-shop ("Larch & Co."): a small shop app with deliberately planted bugs (PRD 17).
// One command: node server.mjs   (state resets on restart)
// Bug sets: B (detector bugs, bugs.json), F (functional bugs, functional.json) and D (design
// drift, design-bugs.json: one stylesheet, linked only with BUGS=d; B and F are then off).
// ?bugs=off or BUGS=off turns all off; ?bugs=b / ?bugs=f keeps only that set; default is B and F on.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, "public");
const PORT = Number(process.env.PORT || 4319);
const BUG_MODES = new Set(["on", "off", "b", "f", "d"]);
const envMode = String(process.env.BUGS || "").toLowerCase();
const BUGS_ENV_MODE = BUG_MODES.has(envMode) && envMode !== "on" ? envMode : null;

const SHIPPING = 5;
const products = JSON.parse(fs.readFileSync(path.join(__dirname, "products.json"), "utf8"));

// In-memory state, reset on restart.
let cart = []; // { productId, qty }
let orders = [];
let contactMessages = [];

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(text);
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => {
      data += c;
      if (data.length > 1e6) req.destroy();
    });
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        resolve({});
      }
    });
  });
}

function bugMode(url) {
  if (BUGS_ENV_MODE) return BUGS_ENV_MODE;
  const m = String(url.searchParams.get("bugs") || "on").toLowerCase();
  return BUG_MODES.has(m) ? m : "on";
}
function bugsEnabled(url, set = "B") {
  const mode = bugMode(url);
  return mode === "on" || mode === set.toLowerCase();
}

function chatReply(message) {
  const m = message.toLowerCase();
  const id = message.match(/ORD-\d+/i)?.[0]?.toUpperCase();
  if (id) {
    const order = orders.find((o) => o.id === id);
    return order
      ? `Order ${order.id} is packed and ships within 1–2 business days. It has ${order.lines.reduce((n, l) => n + l.qty, 0)} item(s).`
      : `I can't find an order called ${id}. Check the number on your confirmation page.`;
  }
  if (/\b(order|track|where|delivery|arrive)\b/.test(m)) {
    return orders.length
      ? `Your latest order is ${orders[orders.length - 1].id}. Send me its number and I'll check on it.`
      : "I don't see any orders yet. Once you check out, your order number appears on the confirmation page.";
  }
  if (/ship|postage/.test(m)) return `Shipping is a flat $${SHIPPING} on every order, and orders leave us in 1–2 business days.`;
  if (/return|refund|exchange/.test(m)) return "You can return anything within 30 days for a full refund. Use the Returns link at the bottom of the page.";
  if (/coupon|discount|promo|code/.test(m)) return "Coupon codes go in the box on the cart page, under the order summary.";
  const product = products.find((x) => m.includes(x.name.toLowerCase().split(" ")[0].toLowerCase()) && x.name.length < 60);
  if (product) return `${product.name} is $${product.price}. ${product.blurb}`;
  if (/^(hi|hello|hey)\b/.test(m)) return "Hello! How can I help today?";
  if (/human|person|agent|someone/.test(m)) return "I'll pass this to the team. Use the contact form and someone replies within one business day.";
  return "I can help with orders, shipping, returns and products. Could you tell me a little more?";
}

const shellRoutesForClean = new Set(["/", "/cart", "/checkout", "/confirmation", "/about", "/contact"]);
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const bugs = bugsEnabled(url, "B");
  const fbugs = bugsEnabled(url, "F");
  const p = url.pathname;

  // ---- API ----
  if (p === "/api/products" && req.method === "GET") {
    const q = (url.searchParams.get("q") || "").toLowerCase();
    const category = url.searchParams.get("category") || "";
    const maxPrice = Number(url.searchParams.get("maxPrice") || 0);
    const rawQ = url.searchParams.get("q") || "";
    let list = products;
    // F05: search compares case-sensitively.
    if (q && fbugs) list = list.filter((x) => x.name.includes(rawQ) || x.blurb.includes(rawQ));
    else if (q) list = list.filter((x) => x.name.toLowerCase().includes(q) || x.blurb.toLowerCase().includes(q));
    if (category) {
      const matches = list.filter((x) => x.category === category);
      if (fbugs && matches.length) {
        // F04: the category slice runs one product past the last match.
        const after = list[list.indexOf(matches[matches.length - 1]) + 1];
        if (after && after.category !== category) matches.push(after);
      }
      list = matches;
    }
    // F03: the price filter compares prices as text.
    if (maxPrice && fbugs) list = list.filter((x) => String(x.price) <= String(maxPrice));
    else if (maxPrice) list = list.filter((x) => x.price <= maxPrice);
    return sendJson(res, 200, { products: list });
  }

  if (p.startsWith("/api/products/") && req.method === "GET") {
    const id = Number(p.split("/").pop());
    const product = products.find((x) => x.id === id);
    if (!product) return sendJson(res, 404, { error: "No such product" });
    return sendJson(res, 200, { product });
  }

  if (p === "/api/cart" && req.method === "GET") {
    const lines = cart.map((line) => {
      const product = products.find((x) => x.id === line.productId);
      return { ...line, name: product?.name ?? "Unknown", price: product?.price ?? 0 };
    });
    // F01: the cart total adds each line's unit price once, ignoring quantity.
    const total = lines.reduce((sum, l) => sum + (fbugs ? l.price : l.price * l.qty), 0);
    return sendJson(res, 200, { lines, total });
  }

  if (p === "/api/cart" && req.method === "POST") {
    const body = await readBody(req);
    const id = Number(body.productId);
    if (!products.some((x) => x.id === id)) return sendJson(res, 404, { error: "No such product" });
    const existing = cart.find((l) => l.productId === id);
    if (existing) existing.qty += 1;
    else cart.push({ productId: id, qty: 1 });
    return sendJson(res, 200, { ok: true, cart });
  }

  if (p === "/api/cart" && req.method === "PATCH") {
    const body = await readBody(req);
    const id = Number(body.productId);
    const qty = Number(body.qty);
    // B02: setting the quantity to zero hits an unguarded server path.
    if (bugs && qty === 0) {
      return sendJson(res, 500, { error: "Cannot read properties of undefined (reading 'price')" });
    }
    if (qty < 0) return sendJson(res, 400, { error: "Quantity cannot be negative" });
    const line = cart.find((l) => l.productId === id);
    if (!line) return sendJson(res, 404, { error: "Not in cart" });
    line.qty = qty;
    return sendJson(res, 200, { ok: true, cart });
  }

  if (p === "/api/cart/remove" && req.method === "POST") {
    const body = await readBody(req);
    cart = cart.filter((l) => l.productId !== Number(body.productId));
    return sendJson(res, 200, { ok: true, cart });
  }

  if (p === "/api/orders" && req.method === "POST") {
    const body = await readBody(req);
    if (!cart.length) return sendJson(res, 400, { error: "The cart is empty" });
    // B08 models two overlapping checkouts which both saw a nonempty cart.
    // In clean mode reserve the cart before the second request can arrive.
    const items = cart.map((line) => ({ ...line }));
    if (!bugs) cart = [];
    if (bugs) await new Promise((resolve) => setTimeout(resolve, 180));
    const itemsTotal = items.reduce((sum, l) => sum + (products.find((x) => x.id === l.productId)?.price ?? 0) * l.qty, 0);
    const order = {
      id: `ORD-${1000 + orders.length + 1}`,
      email: body.email || "",
      name: body.name || "",
      address: body.address || "",
      lines: items,
      itemsTotal,
      shipping: SHIPPING,
      // F06: shipping is added twice to the order total.
      total: itemsTotal + SHIPPING * (fbugs ? 2 : 1),
      at: new Date().toISOString(),
    };
    orders.push(order);
    if (bugs) cart = [];
    return sendJson(res, 201, { order });
  }

  if (p === "/api/contact" && req.method === "POST") {
    const body = await readBody(req);
    contactMessages.push({ ...body, at: new Date().toISOString() });
    return sendJson(res, 200, { ok: true });
  }

  // Support chat. Not part of bug set B or F: it answers from fixed rules after a short delay.
  if (p === "/api/chat" && req.method === "POST") {
    const body = await readBody(req);
    const message = String(body.message || "").trim().slice(0, 400);
    if (!message) return sendJson(res, 400, { error: "Message is empty" });
    await new Promise((resolve) => setTimeout(resolve, 500 + Math.floor(Math.random() * 400)));
    return sendJson(res, 200, { reply: chatReply(message) });
  }

  // ---- Static ----
  let filePath = p === "/" ? path.join(PUBLIC, "index.html") : path.join(PUBLIC, p);
  if (!filePath.startsWith(PUBLIC)) return sendJson(res, 403, { error: "Forbidden" });

  if (BUGS_ENV_MODE && (shellRoutesForClean.has(p) || p === "/index.html")) {
    res.writeHead(200, { "content-type": MIME[".html"] });
    let shell = fs.readFileSync(path.join(PUBLIC, "index.html"), "utf8").replace("<head>", `<head><meta name="bugs" content="${BUGS_ENV_MODE}">`);
    if (BUGS_ENV_MODE === "d") shell = shell.replace('<link rel="stylesheet" href="/styles.css" />', '<link rel="stylesheet" href="/styles.css" />\n    <link rel="stylesheet" href="/design-bugs.css" />');
    res.end(shell);
    return;
  }
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath);
    res.writeHead(200, { "content-type": MIME[ext] || "application/octet-stream" });
    fs.createReadStream(filePath).pipe(res);
    return;
  }

  // Client-side routes all serve the app shell; /shipping deliberately does not (B14).
  if (shellRoutesForClean.has(p)) {
    res.writeHead(200, { "content-type": MIME[".html"] });
    fs.createReadStream(path.join(PUBLIC, "index.html")).pipe(res);
    return;
  }

  res.writeHead(404, { "content-type": MIME[".html"] });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page not found · Larch &amp; Co.</title><link rel="stylesheet" href="/styles.css"></head>
<body><main><div class="empty"><p class="eyebrow">Error 404</p><h1>Page not found</h1><p class="muted">We could not find that page.</p>
<p><a class="btn primary" href="/">Back to the shop</a></p></div></main></body></html>`);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`buggy-shop running at http://127.0.0.1:${PORT}/  (bugs ${BUGS_ENV_MODE ? BUGS_ENV_MODE.toUpperCase() : "ON"})`);
  console.log(`  turn bugs off with ?bugs=off or BUGS=off node server.mjs (b or f keeps one set)`);
});
