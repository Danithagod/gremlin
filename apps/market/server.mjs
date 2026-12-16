// Thimbleoak demo store server: plain node:http, in-memory seeded data, per-session state.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { CATEGORIES, PRODUCTS, BY_SLUG, BY_ID, VARIANTS } from "./catalog.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(here, "dist");
const PORT = Number(process.env.PORT ?? 4389);
const SEED = String(process.env.SEED ?? "thimbleoak-1");
const DEFAULT_MODE = normMode(process.env.BUGS) ?? "on";

if (!fs.existsSync(path.join(DIST, "index.html"))) {
  process.stderr.write(
    `market: ${DIST} is missing. Build the client first: bun run --filter @gremlin/market build\n`,
  );
  process.exit(1);
}

const TAX_RATE = 0.0825;
const FREE_SHIPPING_THRESHOLD = 7500;
const SHIPPING = [
  { id: "standard", label: "Standard", eta: "5–7 business days", price: 595 },
  { id: "express", label: "Express", eta: "2–3 business days", price: 1495 },
  { id: "next-day", label: "Next day", eta: "Next business day", price: 2495 },
];
const PROMOS = {
  WELCOME10: { code: "WELCOME10", kind: "percent", value: 10, label: "10% off your order" },
  TAKE15: { code: "TAKE15", kind: "fixed", value: 1500, min: 10000, label: "$15 off orders of $100+" },
};
const PAGE_MAX = 48;

function normMode(v) {
  if (v == null) return null;
  const s = String(v).trim().toLowerCase();
  return s === "on" || s === "off" ? s : null;
}

// ---------- seeded latency ----------
function hash32(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return h >>> 0;
}
function latencyFor(sess, key) {
  const n = sess.reqCount++;
  return 120 + (hash32(`${SEED}|${n}|${key}`) % 481);
}

// ---------- sessions ----------
const sessions = new Map();
function newSession() {
  return {
    reqCount: 0,
    lineSeq: 0,
    orderSeq: 0,
    stock: new Map(),
    cart: { lines: [], promo: null, shipping: "standard", pricedShipping: "standard" },
    orders: [],
    wishlist: [],
  };
}
function getSession(req, res) {
  const cookies = Object.fromEntries(
    (req.headers.cookie ?? "")
      .split(";")
      .map((c) => c.trim().split("="))
      .filter((p) => p.length === 2),
  );
  let sid = cookies.tmb_sid;
  if (!sid || !sessions.has(sid)) {
    sid = crypto.randomBytes(12).toString("hex");
    sessions.set(sid, newSession());
    res.setHeader("Set-Cookie", `tmb_sid=${sid}; Path=/; HttpOnly; SameSite=Lax`);
  }
  return sessions.get(sid);
}
function stockOf(sess, variantId) {
  if (sess.stock.has(variantId)) return sess.stock.get(variantId);
  return VARIANTS.get(variantId)?.variant.stock ?? 0;
}

// ---------- serializers ----------
function productSummary(sess, p) {
  const prices = p.variants.map((x) => x.price);
  const stock = p.variants.reduce((s, x) => s + stockOf(sess, x.id), 0);
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    category: p.category,
    categoryName: p.categoryName,
    price: Math.min(...prices),
    priceVaries: new Set(prices).size > 1,
    variantCount: p.variants.length,
    defaultVariantId: p.variants[0].id,
    rating: p.rating,
    reviews: p.reviews,
    badge: p.badge,
    hue: p.hue,
    stock,
  };
}
function productDetail(sess, p) {
  return {
    ...productSummary(sess, p),
    description: p.description,
    details: p.details,
    optionName: p.optionName,
    variants: p.variants.map((x) => ({
      id: x.id,
      label: x.label,
      price: x.price,
      swatch: x.swatch,
      stock: stockOf(sess, x.id),
    })),
  };
}

function shippingCost(methodId, discounted, hasItems) {
  if (!hasItems) return 0;
  const m = SHIPPING.find((s) => s.id === methodId) ?? SHIPPING[0];
  if (m.id === "standard" && discounted >= FREE_SHIPPING_THRESHOLD) return 0;
  return m.price;
}

function computeTotals(sess, bugs) {
  const cart = sess.cart;
  const lines = cart.lines.map((l) => {
    const { product, variant } = VARIANTS.get(l.variantId);
    return {
      id: l.id,
      productId: product.id,
      slug: product.slug,
      name: product.name,
      category: product.category,
      hue: product.hue,
      variantId: variant.id,
      variantLabel: product.variants.length > 1 ? variant.label : null,
      optionName: product.optionName,
      swatch: variant.swatch,
      unitPrice: variant.price,
      qty: l.qty,
      lineTotal: variant.price * l.qty,
      stock: stockOf(sess, variant.id),
    };
  });
  const itemCount = lines.reduce((s, l) => s + l.qty, 0);
  const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
  let discount = 0;
  let promo = null;
  if (cart.promo) {
    const def = PROMOS[cart.promo.code];
    let note = null;
    if (def.kind === "percent") {
      discount = bugs && cart.promo.applied != null ? cart.promo.applied : Math.round((subtotal * def.value) / 100);
    } else if (subtotal >= def.min) {
      discount = def.value;
    } else {
      note = `Add ${money(def.min - subtotal)} more to use ${def.code}`;
    }
    discount = Math.min(discount, subtotal);
    promo = { code: def.code, label: def.label, note };
  }
  const discounted = subtotal - discount;
  const hasItems = lines.length > 0;
  const shipping = shippingCost(cart.shipping, discounted, hasItems);
  const shippingForTotal = bugs ? shippingCost(cart.pricedShipping, discounted, hasItems) : shipping;
  const tax = Math.round(discounted * TAX_RATE);
  const total = discounted + shippingForTotal + tax;
  const freeShippingRemaining = hasItems ? Math.max(0, FREE_SHIPPING_THRESHOLD - discounted) : FREE_SHIPPING_THRESHOLD;
  return {
    lines,
    itemCount,
    promo,
    shippingMethod: cart.shipping,
    totals: { subtotal, discount, shipping, tax, total },
    freeShippingRemaining,
  };
}

function money(cents) {
  return `$${(cents / 100).toFixed(2)}`;
}

function orderSummary(o, bugs) {
  return {
    id: o.id,
    createdAt: o.createdAt,
    itemCount: o.itemCount,
    status: o.status,
    total: bugs ? o.totals.subtotal : o.totals.total,
    firstItem: o.lines[0]?.name ?? "",
  };
}

// ---------- catalog queries ----------
function matches(p, q) {
  if (!q) return true;
  const hay = `${p.name} ${p.description} ${p.categoryName}`.toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((t) => hay.includes(t));
}
const SORTS = {
  featured: (a, b) => a.featured - b.featured,
  "price-asc": (a, b) => minPrice(a) - minPrice(b) || a.featured - b.featured,
  "price-desc": (a, b) => minPrice(b) - minPrice(a) || a.featured - b.featured,
  rating: (a, b) => b.rating - a.rating || b.reviews - a.reviews || a.featured - b.featured,
};
function minPrice(p) {
  return Math.min(...p.variants.map((x) => x.price));
}
function listProducts(sess, params, bugs) {
  const q = (params.get("q") ?? "").trim();
  const category = params.get("category") ?? "";
  const sort = SORTS[params.get("sort") ?? ""] ? params.get("sort") : "featured";
  const maxRaw = params.get("max");
  const max = maxRaw && Number.isFinite(Number(maxRaw)) && Number(maxRaw) > 0 ? Math.round(Number(maxRaw) * 100) : null;
  const inStock = params.get("inStock") === "1";
  const offset = Math.max(0, Number.parseInt(params.get("offset") ?? "0", 10) || 0);
  const limit = Math.min(PAGE_MAX, Math.max(1, Number.parseInt(params.get("limit") ?? "12", 10) || 12));

  const keep = (p, withCategory) =>
    matches(p, q) &&
    (!withCategory || !category || p.category === category) &&
    (max == null || minPrice(p) < max) &&
    (!inStock || p.variants.some((x) => stockOf(sess, x.id) > 0));

  const filtered = PRODUCTS.filter((p) => keep(p, true));
  let page;
  if (bugs && sort !== "featured") {
    page = [...filtered].sort(SORTS.featured).slice(offset, offset + limit).sort(SORTS[sort]);
  } else {
    page = [...filtered].sort(SORTS[sort]).slice(offset, offset + limit);
  }
  const total = bugs && q && category ? PRODUCTS.filter((p) => keep(p, false)).length : filtered.length;
  return { items: page.map((p) => productSummary(sess, p)), total, offset, limit };
}

// ---------- validation ----------
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ZIP_RE = /^\d{5}(-\d{4})?$/;
function validateCheckout(body) {
  const errors = {};
  const s = (k) => (typeof body[k] === "string" ? body[k].trim() : "");
  if (!EMAIL_RE.test(s("email"))) errors.email = "Enter a valid email address.";
  if (!s("name")) errors.name = "Enter your full name.";
  if (!s("address")) errors.address = "Enter a street address.";
  if (!s("city")) errors.city = "Enter a city.";
  if (!/^[A-Za-z]{2}$/.test(s("state"))) errors.state = "Choose a state.";
  if (!ZIP_RE.test(s("zip"))) errors.zip = "Enter a 5-digit ZIP code.";
  return errors;
}

// ---------- http helpers ----------
class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}
async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 1e6) throw new HttpError(413, "Request body too large.");
    chunks.push(c);
  }
  if (!chunks.length) return {};
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return v && typeof v === "object" ? v : {};
  } catch {
    throw new HttpError(400, "Malformed JSON body.");
  }
}
function parseQty(v) {
  const n = Number(v);
  if (!Number.isInteger(n)) throw new HttpError(400, "Quantity must be a whole number.");
  return n;
}

// ---------- API ----------
async function handleApi(req, res, url, sess, bugs) {
  const m = req.method;
  const p = url.pathname.replace(/\/+$/, "");
  let mt;

  if (m === "GET" && p === "/api/config") {
    return {
      bugs: bugs ? "on" : "off",
      taxRate: TAX_RATE,
      freeShippingThreshold: FREE_SHIPPING_THRESHOLD,
      shippingMethods: SHIPPING,
    };
  }
  if (m === "GET" && p === "/api/categories") {
    return CATEGORIES.map((c) => ({ ...c, count: PRODUCTS.filter((x) => x.category === c.slug).length }));
  }
  if (m === "GET" && p === "/api/products") return listProducts(sess, url.searchParams, bugs);
  if (m === "GET" && (mt = p.match(/^\/api\/products\/([a-z0-9-]+)$/))) {
    const prod = BY_SLUG.get(mt[1]);
    if (!prod) throw new HttpError(404, "Product not found.");
    const related = PRODUCTS.filter((x) => x.category === prod.category && x.id !== prod.id)
      .slice(0, 4)
      .map((x) => productSummary(sess, x));
    return { ...productDetail(sess, prod), related };
  }

  // cart
  if (m === "GET" && p === "/api/cart") return computeTotals(sess, bugs);
  if (m === "POST" && p === "/api/cart/items") {
    const body = await readJson(req);
    const entry = VARIANTS.get(String(body.variantId ?? ""));
    if (!entry) throw new HttpError(400, "Choose an option first.");
    const qty = parseQty(body.qty ?? 1);
    if (qty < 1) throw new HttpError(400, "Quantity must be at least 1.");
    const avail = stockOf(sess, entry.variant.id);
    const existing = sess.cart.lines.find((l) => l.variantId === entry.variant.id);
    const want = (existing?.qty ?? 0) + qty;
    if (avail <= 0) throw new HttpError(409, `${entry.product.name}${entry.product.variants.length > 1 ? ` (${entry.variant.label})` : ""} is out of stock.`);
    if (want > avail) throw new HttpError(409, `Only ${avail} available${existing ? ` — you already have ${existing.qty} in your cart` : ""}.`);
    if (existing) existing.qty = want;
    else sess.cart.lines.push({ id: `ln${++sess.lineSeq}`, variantId: entry.variant.id, productId: entry.product.id, qty });
    sess.cart.pricedShipping = sess.cart.shipping;
    return computeTotals(sess, bugs);
  }
  if ((mt = p.match(/^\/api\/cart\/items\/([a-z0-9]+)$/))) {
    const line = sess.cart.lines.find((l) => l.id === mt[1]);
    if (!line) throw new HttpError(404, "That item is no longer in your cart.");
    if (m === "PATCH") {
      const body = await readJson(req);
      const qty = parseQty(body.qty);
      if (qty < 1) throw new HttpError(400, "Quantity must be at least 1.");
      const avail = stockOf(sess, line.variantId);
      if (qty > avail) throw new HttpError(409, `Only ${avail} available.`);
      line.qty = qty;
      sess.cart.pricedShipping = sess.cart.shipping;
      return computeTotals(sess, bugs);
    }
    if (m === "DELETE") {
      const idx = bugs
        ? sess.cart.lines.findIndex((l) => l.productId === line.productId)
        : sess.cart.lines.findIndex((l) => l.id === line.id);
      sess.cart.lines.splice(idx, 1);
      if (!sess.cart.lines.length) sess.cart.promo = null;
      sess.cart.pricedShipping = sess.cart.shipping;
      return computeTotals(sess, bugs);
    }
  }
  if (m === "POST" && p === "/api/cart/clear") {
    sess.cart.lines = [];
    sess.cart.promo = null;
    sess.cart.pricedShipping = sess.cart.shipping;
    return computeTotals(sess, bugs);
  }
  if (p === "/api/cart/promo") {
    if (m === "POST") {
      const body = await readJson(req);
      const code = String(body.code ?? "").trim().toUpperCase();
      if (!code) throw new HttpError(400, "Enter a promo code.");
      const def = PROMOS[code];
      if (!def) throw new HttpError(422, `“${code}” isn't a valid promo code.`);
      if (!sess.cart.lines.length) throw new HttpError(422, "Add something to your cart before applying a code.");
      const current = computeTotals(sess, false);
      if (def.kind === "fixed" && current.totals.subtotal < def.min) {
        throw new HttpError(422, `${def.code} needs a subtotal of ${money(def.min)} or more.`);
      }
      sess.cart.promo = {
        code: def.code,
        applied: def.kind === "percent" ? Math.round((current.totals.subtotal * def.value) / 100) : null,
      };
      sess.cart.pricedShipping = sess.cart.shipping;
      return computeTotals(sess, bugs);
    }
    if (m === "DELETE") {
      sess.cart.promo = null;
      sess.cart.pricedShipping = sess.cart.shipping;
      return computeTotals(sess, bugs);
    }
  }
  if (m === "PUT" && p === "/api/cart/shipping") {
    const body = await readJson(req);
    const method = SHIPPING.find((s) => s.id === body.method);
    if (!method) throw new HttpError(400, "Unknown shipping method.");
    sess.cart.shipping = method.id;
    return computeTotals(sess, bugs);
  }

  // orders
  if (m === "GET" && p === "/api/orders") return sess.orders.map((o) => orderSummary(o, bugs)).reverse();
  if (m === "GET" && (mt = p.match(/^\/api\/orders\/([A-Za-z0-9-]+)$/))) {
    const o = sess.orders.find((x) => x.id === mt[1]);
    if (!o) throw new HttpError(404, "Order not found.");
    return o;
  }
  if (m === "POST" && p === "/api/orders") {
    const body = await readJson(req);
    const errors = validateCheckout(body);
    if (Object.keys(errors).length) throw new HttpError(422, "Please fix the highlighted fields.", { fields: errors });
    const snap = computeTotals(sess, bugs);
    if (!snap.lines.length) throw new HttpError(409, "Your cart is empty.");
    for (const l of snap.lines) {
      if (l.qty > l.stock) {
        throw new HttpError(409, `Only ${l.stock} of ${l.name}${l.variantLabel ? ` (${l.variantLabel})` : ""} left. Update your cart to continue.`);
      }
    }
    for (const l of snap.lines) sess.stock.set(l.variantId, l.stock - (bugs ? 1 : l.qty));
    const method = SHIPPING.find((s) => s.id === sess.cart.shipping) ?? SHIPPING[0];
    const order = {
      id: `TO-${10481 + ++sess.orderSeq}`,
      createdAt: new Date().toISOString(),
      status: "Processing",
      email: body.email.trim(),
      address: {
        name: body.name.trim(),
        address: body.address.trim(),
        city: body.city.trim(),
        state: body.state.trim().toUpperCase(),
        zip: body.zip.trim(),
      },
      shippingMethod: { id: method.id, label: method.label, eta: method.eta },
      promo: snap.promo?.code ?? null,
      itemCount: snap.itemCount,
      lines: snap.lines.map((l) => ({
        slug: l.slug,
        name: l.name,
        hue: l.hue,
        category: l.category,
        variantLabel: l.variantLabel,
        unitPrice: l.unitPrice,
        qty: l.qty,
        lineTotal: l.lineTotal,
      })),
      totals: snap.totals,
    };
    sess.orders.push(order);
    sess.cart = { lines: [], promo: null, shipping: "standard", pricedShipping: "standard" };
    return order;
  }

  // wishlist
  if (p === "/api/wishlist") {
    if (m === "GET") {
      return sess.wishlist.map((id) => productSummary(sess, BY_ID.get(id)));
    }
    if (m === "POST") {
      const body = await readJson(req);
      const prod = BY_ID.get(Number(body.productId));
      if (!prod) throw new HttpError(404, "Product not found.");
      if (!sess.wishlist.includes(prod.id)) sess.wishlist.push(prod.id);
      return { ok: true, ids: [...sess.wishlist] };
    }
  }
  if (m === "DELETE" && (mt = p.match(/^\/api\/wishlist\/(\d+)$/))) {
    const id = bugs ? mt[1] : Number(mt[1]);
    sess.wishlist = sess.wishlist.filter((x) => x !== id);
    return { ok: true };
  }

  throw new HttpError(404, "Not found.");
}

// ---------- static ----------
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};
function serveStatic(req, res, url) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { "Content-Type": "text/plain" });
    return res.end("Method not allowed");
  }
  let rel;
  try {
    rel = decodeURIComponent(url.pathname);
  } catch {
    rel = "/";
  }
  const file = path.normalize(path.join(DIST, rel));
  const inside = file.startsWith(DIST + path.sep);
  if (inside && fs.existsSync(file) && fs.statSync(file).isFile()) {
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      "Content-Type": TYPES[ext] ?? "application/octet-stream",
      "Cache-Control": rel.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
    });
    return req.method === "HEAD" ? res.end() : fs.createReadStream(file).pipe(res);
  }
  if (path.extname(rel) && rel.startsWith("/assets/")) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    return res.end("Not found");
  }
  res.writeHead(200, { "Content-Type": TYPES[".html"], "Cache-Control": "no-cache" });
  return req.method === "HEAD" ? res.end() : fs.createReadStream(path.join(DIST, "index.html")).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (!url.pathname.startsWith("/api/") && url.pathname !== "/api") return serveStatic(req, res, url);

  const sess = getSession(req, res);
  const bugs = (normMode(url.searchParams.get("bugs")) ?? DEFAULT_MODE) === "on";
  const delay = latencyFor(sess, `${req.method} ${url.pathname}`);
  let status = 200;
  let payload;
  try {
    payload = await handleApi(req, res, url, sess, bugs);
  } catch (err) {
    if (err instanceof HttpError) {
      status = err.status;
      payload = { error: err.message, ...(err.extra ?? {}) };
    } else {
      status = 500;
      payload = { error: "Something went wrong on our end." };
      process.stderr.write(`market: ${err?.stack ?? err}\n`);
    }
  }
  setTimeout(() => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(payload));
  }, delay);
});

server.listen(PORT, () => {
  process.stdout.write(`Thimbleoak market listening on http://localhost:${PORT}\n`);
});
