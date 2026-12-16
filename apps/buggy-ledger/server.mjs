// buggy-ledger: a small shared-expenses tracker with planted functional bugs (PRD 17.2).
// One command: node server.mjs   (state resets on restart)
// Bugs: ?bugs=off or BUGS=off turns them off. This app has only the F set, so ?bugs=b is also clean.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, "public");
const PORT = Number(process.env.PORT || 4329);
const BUG_MODES = new Set(["on", "off", "b", "f"]);
const envMode = String(process.env.BUGS || "").toLowerCase();
const BUGS_ENV_MODE = BUG_MODES.has(envMode) && envMode !== "on" ? envMode : null;

const PEOPLE = ["Asha", "Arjun", "Ben", "Chen"];

// In-memory state, reset on restart. Amounts are in cents.
let nextId = 1;
const expense = (description, cents, paidBy, split) => ({ id: nextId++, description, cents, paidBy, split });
let expenses = [
  expense("Groceries", 6000, "Asha", ["Asha", "Ben", "Chen"]),
  expense("Taxi to the airport", 2400, "Ben", ["Ben", "Arjun"]),
  expense("Concert tickets", 9000, "Chen", ["Arjun", "Ben", "Chen"]),
  expense("Coffee", 1200, "Arjun", ["Arjun", "Asha"]),
];

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon",
};

function sendJson(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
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

function bugsOn(url) {
  const mode = BUGS_ENV_MODE ?? String(url.searchParams.get("bugs") || "on").toLowerCase();
  return mode === "on" || mode === "f";
}

function involves(e, person, fbugs) {
  // F11: the filter matches people by first letter only.
  if (fbugs) return e.paidBy[0] === person[0] || e.split.some((p) => p[0] === person[0]);
  return e.paidBy === person || e.split.includes(person);
}

function listFor(person, fbugs) {
  return person ? expenses.filter((e) => involves(e, person, fbugs)) : expenses;
}

function balances(fbugs) {
  const out = Object.fromEntries(PEOPLE.map((p) => [p, 0]));
  for (const e of expenses) {
    const n = e.split.length;
    const share = Math.floor(e.cents / n);
    const remainder = e.cents - share * n;
    out[e.paidBy] += e.cents;
    e.split.forEach((p, i) => {
      // F09: the rounding remainder is dropped instead of being charged to someone.
      out[p] -= share + (!fbugs && i < remainder ? 1 : 0);
    });
  }
  return PEOPLE.map((name) => ({ name, cents: out[name] }));
}

function validate(body) {
  const description = String(body.description || "").trim();
  const cents = Math.round(Number(body.amount) * 100);
  const paidBy = String(body.paidBy || "");
  const split = Array.isArray(body.split) ? body.split.filter((p) => PEOPLE.includes(p)) : [];
  if (!description) return { error: "Enter a description." };
  if (!Number.isFinite(cents) || cents <= 0) return { error: "Enter an amount greater than zero." };
  if (cents > 10_000_000) return { error: "That amount is too large." };
  if (!PEOPLE.includes(paidBy)) return { error: "Choose who paid." };
  if (!split.length) return { error: "Choose at least one person to split with." };
  return { value: { description: description.slice(0, 80), cents, paidBy, split } };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const fbugs = bugsOn(url);
  const p = url.pathname;

  if (p === "/api/people" && req.method === "GET") return sendJson(res, 200, { people: PEOPLE });

  if (p === "/api/expenses" && req.method === "GET") {
    const person = url.searchParams.get("person") || "";
    return sendJson(res, 200, { expenses: listFor(person, fbugs) });
  }

  if (p === "/api/summary" && req.method === "GET") {
    const person = url.searchParams.get("person") || "";
    const list = listFor(person, fbugs);
    return sendJson(res, 200, { count: list.length, cents: list.reduce((n, e) => n + e.cents, 0) });
  }

  if (p === "/api/balances" && req.method === "GET") return sendJson(res, 200, { balances: balances(fbugs) });

  if (p === "/api/expenses" && req.method === "POST") {
    const v = validate(await readBody(req));
    if (v.error) return sendJson(res, 400, { error: v.error });
    const e = { id: nextId++, ...v.value };
    expenses.push(e);
    return sendJson(res, 201, { expense: e });
  }

  const m = p.match(/^\/api\/expenses\/(\d+)$/);
  if (m && req.method === "PATCH") {
    const id = Number(m[1]);
    const existing = expenses.find((e) => e.id === id);
    if (!existing) return sendJson(res, 404, { error: "No such expense." });
    const v = validate(await readBody(req));
    if (v.error) return sendJson(res, 400, { error: v.error });
    if (fbugs) {
      // F10: saving an edit adds a new expense and leaves the old one in place.
      const e = { id: nextId++, ...v.value };
      expenses.push(e);
      return sendJson(res, 200, { expense: e });
    }
    Object.assign(existing, v.value);
    return sendJson(res, 200, { expense: existing });
  }
  if (m && req.method === "DELETE") {
    const id = Number(m[1]);
    const before = expenses.length;
    expenses = expenses.filter((e) => e.id !== id);
    if (expenses.length === before) return sendJson(res, 404, { error: "No such expense." });
    return sendJson(res, 200, { ok: true });
  }

  if (p.startsWith("/api/")) return sendJson(res, 404, { error: "Not found." });

  // ---- Static ----
  if (p === "/" || p === "/index.html") {
    let html = fs.readFileSync(path.join(PUBLIC, "index.html"), "utf8");
    if (BUGS_ENV_MODE) html = html.replace("<head>", `<head><meta name="bugs" content="${BUGS_ENV_MODE}">`);
    res.writeHead(200, { "content-type": MIME[".html"] });
    res.end(html);
    return;
  }
  const filePath = path.join(PUBLIC, p);
  if (!filePath.startsWith(PUBLIC)) return sendJson(res, 403, { error: "Forbidden" });
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    res.writeHead(200, { "content-type": MIME[path.extname(filePath)] || "application/octet-stream" });
    fs.createReadStream(filePath).pipe(res);
    return;
  }
  res.writeHead(404, { "content-type": MIME[".html"] });
  res.end(`<!doctype html><html><head><title>Page not found</title></head>
<body><h1>Page not found</h1><p><a href="/">Back to the ledger</a></p></body></html>`);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`buggy-ledger running at http://127.0.0.1:${PORT}/  (bugs ${BUGS_ENV_MODE ? BUGS_ENV_MODE.toUpperCase() : "ON"})`);
  console.log(`  turn bugs off with ?bugs=off or BUGS=off node server.mjs`);
});
