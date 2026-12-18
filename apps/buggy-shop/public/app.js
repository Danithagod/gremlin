// Larch & Co. (buggy-shop) frontend. Vanilla JS SPA on top of the small API in server.mjs.
// Bugs marked Bnn (detector set) and Fnn (functional set) are planted.
// ?bugs=off turns all off; ?bugs=b or ?bugs=f keeps only that set.
// The support chat is not part of either bug set.

const view = document.getElementById("view");
const dialog = document.getElementById("product-dialog");
const cartCount = document.getElementById("cart-count");

// The bug mode must survive SPA navigation (internal links drop the query string).
const BUG_MODES = ["on", "off", "b", "f", "d"];
try {
  const bugsParam = String(new URLSearchParams(location.search).get("bugs") || "").toLowerCase();
  if (BUG_MODES.includes(bugsParam)) sessionStorage.setItem("gremlin-bugs-mode", bugsParam);
} catch {
  /* storage unavailable */
}
const bugMode = () => {
  const meta = document.querySelector('meta[name="bugs"]')?.getAttribute("content");
  if (meta && BUG_MODES.includes(meta)) return meta;
  const param = String(new URLSearchParams(location.search).get("bugs") || "").toLowerCase();
  if (BUG_MODES.includes(param)) return param;
  try {
    const stored = sessionStorage.getItem("gremlin-bugs-mode");
    if (stored && BUG_MODES.includes(stored)) return stored;
  } catch {
    /* storage unavailable */
  }
  return "on";
};
const bugsOn = (set = "B") => {
  const mode = bugMode();
  return mode === "on" || mode === set.toLowerCase();
};

// With bugs off, the footer "Shipping" link must point at a page that exists (B14 fix).
if (!bugsOn()) {
  const shipping = document.querySelector('footer a[href="/shipping"]');
  if (shipping) shipping.setAttribute("href", "/about");
}

const state = { products: [], q: "", category: "", maxPrice: "", lastOrder: null };

const CATEGORIES = ["", "shoes", "home", "stationery", "outdoor", "clearance"];
const SHIPPING = 5;

async function api(path, opts) {
  // The server reads ?bugs=off per request too (e.g. B02's quantity-zero 500).
  const mode = bugMode();
  const url = mode === "on" ? path : `${path}${path.includes("?") ? "&" : "?"}bugs=${mode}`;
  const res = await fetch(url, {
    headers: { "content-type": "application/json" },
    ...opts,
    body: opts?.body ? JSON.stringify(opts.body) : undefined,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || res.statusText), { status: res.status });
  return body;
}

async function refreshCartCount() {
  try {
    const { lines } = await api("/api/cart");
    cartCount.textContent = String(lines.reduce((n, l) => n + l.qty, 0));
  } catch {
    cartCount.textContent = "0";
  }
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const money = (n) => `$${n}`;

// ---------- product art (drawn, no image files) ----------
const INK = "#2b2925";
const shoe = (body, sole, lace = "#f6f4ef") => `
  <path d="M34 82C34 66 44 60 56 58L70 46C74 42 80 43 82 48L90 62C106 64 122 68 128 76C130 79 129 82 126 82Z" fill="${body}" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/>
  <path d="M32 82H128V87C128 90 126 92 123 92H37C34 92 32 90 32 87Z" fill="${sole}" stroke="${INK}" stroke-width="2.2"/>
  <path d="M73 53l9 5M68 58l9 5M63 63l9 5" stroke="${lace}" stroke-width="2.4" stroke-linecap="round"/>`;
const ART = {
  1: ["#e6ede4", shoe("#4f6b55", INK)],
  2: ["#f3e3dc", shoe("#c8553d", "#f6f4ef", "#2b2925")],
  3: ["#f5ecd6", `<circle cx="80" cy="46" r="34" fill="#fbf3d9"/>
      <path d="M58 30H102L114 62H46Z" fill="#e9b949" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/>
      <path d="M80 62V90" stroke="${INK}" stroke-width="3"/><ellipse cx="80" cy="93" rx="22" ry="5" fill="${INK}"/>`],
  4: ["#e9e6df", `<rect x="52" y="22" width="56" height="76" rx="4" fill="#3d5a73" stroke="${INK}" stroke-width="2.2"/>
      <path d="M97 22V98" stroke="#c8553d" stroke-width="3.5"/><rect x="60" y="36" width="28" height="11" rx="1.5" fill="#f6f4ef"/>`],
  5: ["#ece6f0", `<path d="M100 54C115 54 115 78 100 78" fill="none" stroke="${INK}" stroke-width="6"/>
      <path d="M54 44H100V84C100 90 96 94 90 94H64C58 94 54 90 54 84Z" fill="#f6f4ef" stroke="${INK}" stroke-width="2.2"/>
      <path d="M68 34c-4-6 4-8 0-14M82 34c-4-6 4-8 0-14" stroke="#a29b8e" stroke-width="2" fill="none" stroke-linecap="round"/>`],
  6: ["#e1ebe6", `<path d="M70 34C70 23 90 23 90 34" fill="none" stroke="${INK}" stroke-width="3"/>
      <rect x="56" y="34" width="48" height="62" rx="14" fill="#4f6b55" stroke="${INK}" stroke-width="2.2"/>
      <rect x="64" y="66" width="32" height="22" rx="6" fill="#3f5845" stroke="${INK}" stroke-width="2"/><path d="M64 74H96" stroke="#e9b949" stroke-width="2"/>`],
  7: ["#f3e4df", `<path d="M46 78C46 50 62 38 80 38C98 38 114 50 114 78Z" fill="#c8553d" stroke="${INK}" stroke-width="2.2"/>
      <rect x="42" y="74" width="76" height="16" rx="6" fill="#a8432f" stroke="${INK}" stroke-width="2.2"/>
      <circle cx="80" cy="32" r="8" fill="#f6f4ef" stroke="${INK}" stroke-width="2.2"/>`],
  8: ["#e5e8ed", `<path d="M44 86L100 30L112 42L56 98Z" fill="${INK}"/><path d="M100 30L116 16L126 26L112 42Z" fill="#d8b25a" stroke="${INK}" stroke-width="2"/>
      <path d="M90 40L102 52" stroke="#d8b25a" stroke-width="3"/>`],
  9: ["#f4e6da", `<path d="M80 34C89 47 93 55 89 64C87 69 73 69 71 64C67 55 72 47 80 34Z" fill="#e9893a" stroke="${INK}" stroke-width="2"/>
      <path d="M80 50C84 56 85 60 83 64H77C75 60 76 56 80 50Z" fill="#f2c14e"/>
      <path d="M56 72H104M60 72L54 96M100 72L106 96" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>
      <rect x="64" y="74" width="32" height="12" rx="3" fill="#6b7178" stroke="${INK}" stroke-width="2"/>`],
  10: ["#ede4d8", `<path d="M60 52V30M72 52V24M100 52V34" stroke-width="4" stroke-linecap="round" stroke="#c8553d"/><path d="M84 52V28" stroke-width="4" stroke-linecap="round" stroke="#3d5a73"/>
      <rect x="40" y="52" width="80" height="42" rx="4" fill="#a8734a" stroke="${INK}" stroke-width="2.2"/>
      <path d="M66 52V94M94 52V94" stroke="${INK}" stroke-width="2"/>`],
  11: ["#e9e6f2", `<path d="M70 28H92V70C92 80 100 84 108 86C118 88 118 102 106 102H78C68 102 70 90 70 82Z" fill="#7a6aa8" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/>
      <rect x="70" y="28" width="22" height="12" fill="#f6f4ef" stroke="${INK}" stroke-width="2.2"/><path d="M104 86C110 88 112 96 106 102" fill="none" stroke="#f6f4ef" stroke-width="3"/>`],
  12: ["#f1ecd8", `<g transform="rotate(-14 80 62)"><rect x="26" y="50" width="108" height="24" rx="3" fill="#e9c46a" stroke="${INK}" stroke-width="2.2"/>
      <path d="M38 50v10M48 50v6M58 50v10M68 50v6M78 50v10M88 50v6M98 50v10M108 50v6M118 50v10" stroke="${INK}" stroke-width="1.6"/></g>`],
  13: ["#e4e9e3", `<path d="M60 24H92V68C104 70 124 74 128 84V88H52V38C52 30 55 24 60 24Z" fill="#6e4b33" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/>
      <path d="M50 88H130V94C130 96 128 98 126 98H54C52 98 50 96 50 94Z" fill="${INK}"/><path d="M66 36h18M66 46h18M66 56h18" stroke="#e9b949" stroke-width="2.4" stroke-linecap="round"/>`],
};
function art(p) {
  const [tint, body] = ART[p.id] || ["#ece8e0", ""];
  return `<svg class="art" viewBox="0 0 160 120" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <rect width="160" height="120" fill="${tint}"/><ellipse cx="80" cy="100" rx="46" ry="5" fill="rgba(29,28,25,0.07)"/>${body}</svg>`;
}

// ---------- products ----------
async function loadProducts() {
  const params = new URLSearchParams();
  if (state.q) params.set("q", state.q);
  if (state.category) params.set("category", state.category);
  if (state.maxPrice) params.set("maxPrice", state.maxPrice);
  const query = params.toString() ? `?${params}` : "";
  if (bugsOn() && state.q) {
    // B12: the search term is reflected into the page without escaping.
    const holder = document.createElement("div");
    holder.className = "searched";
    holder.innerHTML = `<p>You searched for <strong>${state.q}</strong></p>`;
    view.prepend(holder);
  }
  const data = await api(`/api/products${query}`);
  state.products = data.products;
}

function productCard(p) {
  const card = document.createElement("article");
  card.className = "card";
  // B10: product 5 points at an image that does not exist.
  const media = p.image && bugsOn()
    ? `<img class="thumb" src="${p.image}" alt="${p.name}" width="240" height="180" />`
    : art(p);
  card.innerHTML = `
    ${media}
    <span class="cat">${p.category}</span>
    <h3${bugsOn() && p.name.length > 60 ? ' class="long-name"' : ""}>${p.name}</h3>
    <p class="blurb">${p.blurb}</p>
    <div class="row"><span class="price">${money(p.price)}</span>
    <button class="details" data-id="${p.id}">View details</button></div>`;
  return card;
}

function fillGrid(grid) {
  grid.replaceChildren();
  for (const p of state.products) grid.append(productCard(p));
  const count = view.querySelector("#result-count");
  if (count) count.textContent = `${state.products.length} ${state.products.length === 1 ? "product" : "products"}`;
  for (const btn of grid.querySelectorAll("button.details")) {
    btn.addEventListener("click", () => openProductDialog(Number(btn.dataset.id)));
  }
}

function renderProducts() {
  const filtered = state.q || state.category || state.maxPrice;
  view.innerHTML = `
    ${filtered ? "" : `
    <section class="hero">
      <div>
        <p class="eyebrow">Winter collection</p>
        <h1>Good things for the long way round.</h1>
        <p>Trail gear, desk tools and kitchen pieces, chosen to be used every day and repaired, not replaced.</p>
        <div class="hero-facts"><span><b>30 days</b>free returns</span><span><b>2 years</b>warranty on everything</span><span><b>$5</b>flat shipping</span></div>
      </div>
      <div class="hero-art">${[6, 3, 1, 8].map((id) => art({ id })).join("")}</div>
    </section>`}
    <div class="page-head"><div><h2>All products</h2></div></div>
    <div class="filters">
      <label>Search
        <input type="search" id="search" name="q" placeholder="Search products" value="${state.q}" />
      </label>
      <label>Category
        <select id="category">
          ${CATEGORIES.map((c) => `<option value="${c}"${c === state.category ? " selected" : ""}>${c === "" ? "All categories" : c[0].toUpperCase() + c.slice(1)}</option>`).join("")}
        </select>
      </label>
      <label>Max price
        <input type="number" id="max-price" min="0" step="10" value="${state.maxPrice}" />
      </label>
      <button id="apply-price" class="primary">Apply price filter</button>
      <button id="clear-filters">Clear filters</button>
    </div>
    <p id="result-count" class="result-count"></p>
    <div id="product-grid" class="grid"></div>
  `;

  const grid = view.querySelector("#product-grid");
  fillGrid(grid);
  if (!state.products.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.innerHTML = `<h3>Nothing here yet</h3><p class="muted">No products match those filters.</p>`;
    grid.append(empty);
    if (bugsOn() && state.category) {
      // B13: an empty category shows a spinner forever.
      const spin = document.createElement("div");
      spin.id = "spinner";
      spin.setAttribute("role", "status");
      spin.textContent = "Loading…";
      grid.append(spin);
    }
  }

  view.querySelector("#search").addEventListener("input", async (e) => {
    state.q = e.target.value;
    await loadProducts();
    fillGrid(grid);
  });
  view.querySelector("#category").addEventListener("change", async (e) => {
    state.category = e.target.value;
    await loadProducts();
    renderProducts();
  });
  // B05 (in M2): the price filter blocks the main thread for ~800 ms.
  view.querySelector("#apply-price").addEventListener("click", async () => {
    state.maxPrice = view.querySelector("#max-price").value;
    if (bugsOn() && state.maxPrice) {
      const start = performance.now();
      while (performance.now() - start < 800) {
        /* busy */
      }
    }
    await loadProducts();
    renderProducts();
  });
  view.querySelector("#clear-filters").addEventListener("click", async () => {
    state.q = "";
    state.category = "";
    state.maxPrice = "";
    await loadProducts();
    renderProducts();
  });
}

// ---------- product dialog ----------
async function openProductDialog(id) {
  const { product } = await api(`/api/products/${id}`);
  if (bugsOn() && product.name === "Aurora Lamp") {
    // B01: opening this product's dialog throws an exception.
    const broken = product.metadata.tags.join(", ");
    void broken;
  }
  dialog.innerHTML = `
    <div class="pd">
      ${art(product)}
      <div class="pd-body">
        <span class="eyebrow">${product.category}</span>
        <h2 id="dialog-title">${product.name}</h2>
        <p class="muted">${product.blurb}</p>
        <p class="price">${money(product.price)}</p>
        <ul class="pd-meta"><li>Ships in 1–2 business days</li><li>Free returns within 30 days</li><li>Two-year warranty</li></ul>
        <div class="pd-actions">
          <button id="add-to-cart" class="primary" data-id="${product.id}">Add to cart</button>
          ${bugsOn() && product.category === "outdoor" ? `<button class="icon-btn" id="fav" title="">★</button>` : ""}
          <button id="close-dialog">Close</button>
        </div>
      </div>
    </div>`;
  dialog.showModal();
  dialog.querySelector("#close-dialog").addEventListener("click", () => dialog.close());
  dialog.querySelector("#add-to-cart").addEventListener("click", async () => {
    await api("/api/cart", { method: "POST", body: { productId: product.id } });
    await refreshCartCount();
    dialog.close();
  });
  const fav = dialog.querySelector("#fav");
  if (fav) {
    // B11 (in M2): icon-only button with no accessible name; leaks a listener on every open.
    fav.addEventListener("click", () => fav.classList.toggle("on"));
  }
  if (bugsOn()) {
    // B04 (in M2): every open leaks a DOM node and a listener.
    const leak = document.createElement("div");
    leak.className = "leak";
    dialog.append(leak);
    window.addEventListener("resize", () => void leak);
  }
}

// ---------- cart ----------
async function renderCart() {
  const { lines, total } = await api("/api/cart");
  // Cell order (name, price, quantity, subtotal, remove) is read by the F07 handler below.
  const rows = lines
    .map(
      (l) => `
      <tr data-id="${l.productId}">
        <td><div class="line-name">${art({ id: l.productId })}<span>${l.name}</span></div></td>
        <td>${money(l.price)}</td>
        <td><input class="qty" type="number" min="0" value="${l.qty}" aria-label="Quantity of ${l.name}" /></td>
        <td>${money(l.price * l.qty)}</td>
        <td><button class="remove ghost" data-id="${l.productId}">Remove</button></td>
      </tr>`,
    )
    .join("");
  view.innerHTML = `
    <div class="page-head"><div><p class="eyebrow">Your bag</p><h1>Cart</h1></div></div>
    ${
      lines.length
        ? `<div class="two-col">
            <table><thead><tr><th>Product</th><th>Price</th><th>Quantity</th><th>Subtotal</th><th><span class="sr-only">Actions</span></th></tr></thead>
              <tbody>${rows}</tbody></table>
            <aside class="panel">
              <h2>Order summary</h2>
              <dl class="summary-list">
                <dt class="total">Total</dt><dd class="total" id="cart-total">${money(total)}</dd>
              </dl>
              <div class="coupon">
                <label><span class="sr-only">Coupon</span><input id="coupon" type="text" placeholder="Coupon code" /></label>
                <button id="apply-coupon">Apply coupon</button>
              </div>
              <a class="btn primary" href="/checkout" data-link>Checkout</a>
              <p class="note">Shipping (${money(SHIPPING)} flat) is added at checkout.</p>
            </aside>
          </div>`
        : `<div class="empty"><h3>Your cart is empty</h3><p class="muted">Find something you will use for years.</p><a class="btn primary" href="/" data-link>Keep shopping</a></div>`
    }`;

  for (const input of view.querySelectorAll("input.qty")) {
    input.addEventListener("change", async (e) => {
      const id = Number(input.closest("tr").dataset.id);
      const qty = Number(e.target.value);
      if (bugsOn("F") && qty > 0) {
        // F07: the new quantity is shown but never sent to the server.
        const row = input.closest("tr");
        const price = Number(row.children[1].textContent.replace(/[^0-9.]/g, ""));
        row.children[3].textContent = `$${price * qty}`;
        let total = 0;
        let count = 0;
        for (const r of view.querySelectorAll("tbody tr")) {
          const q = Number(r.querySelector("input.qty").value);
          total += Number(r.children[1].textContent.replace(/[^0-9.]/g, "")) * q;
          count += q;
        }
        view.querySelector("#cart-total").textContent = `$${total}`;
        cartCount.textContent = String(count);
        return;
      }
      try {
        // B02: qty 0 makes the server throw a 500.
        await api("/api/cart", { method: "PATCH", body: { productId: id, qty: Number(e.target.value) } });
        await renderCart();
        await refreshCartCount();
      } catch (err) {
        const msg = document.createElement("p");
        msg.className = "error-text";
        msg.textContent = `Could not update the cart: ${err.message}`;
        view.append(msg);
      }
    });
  }
  for (const btn of view.querySelectorAll("button.remove")) {
    btn.addEventListener("click", async () => {
      let target = Number(btn.dataset.id);
      // F08: with two or more rows, Remove removes the row below the one clicked.
      const below = btn.closest("tr").nextElementSibling;
      if (bugsOn("F") && below) target = Number(below.dataset.id);
      await api("/api/cart/remove", { method: "POST", body: { productId: target } });
      await renderCart();
      // F02: the header count is not refreshed after a remove.
      if (!bugsOn("F")) await refreshCartCount();
    });
  }
  const coupon = view.querySelector("#apply-coupon");
  if (coupon) {
    if (bugsOn()) {
      // B03 (in M2): the coupon button does nothing at all.
      coupon.addEventListener("click", () => {});
    } else {
      coupon.addEventListener("click", () => {
        const msg = document.createElement("p");
        msg.className = "msg";
        msg.textContent = "Coupon applied: 10% off";
        coupon.closest(".panel").append(msg);
      });
    }
  }
}

// ---------- checkout ----------
function renderCheckout() {
  view.innerHTML = `
    <div class="page-head"><div><p class="eyebrow">Almost there</p><h1>Checkout</h1></div></div>
    <div class="two-col">
      <form id="checkout-form" class="form panel"${bugsOn() ? " novalidate" : ""}>
        <h2>Contact and delivery</h2>
        <div class="form-grid">
          <label>Full name <input name="name" autocomplete="name" required /></label>
          <label>Email <input name="email" type="email" autocomplete="email" required /></label>
          <label class="full">Address <textarea name="address" autocomplete="street-address" required></textarea></label>
        </div>
        <button type="submit" class="primary">Place order</button>
        <p id="checkout-error" class="error-text" hidden></p>
      </form>
      <aside class="panel" id="checkout-summary"><h2>In your order</h2><p class="muted">Loading your cart…</p></aside>
    </div>`;
  const form = view.querySelector("#checkout-form");
  api("/api/cart")
    .then(({ lines, total }) => {
      const box = view.querySelector("#checkout-summary");
      if (!box) return;
      box.innerHTML = `<h2>In your order</h2>
        ${lines.length ? `<div class="mini-lines">${lines.map((l) => `<div class="mini-line">${art({ id: l.productId })}<span>${l.name} × ${l.qty}</span><span>${money(l.price * l.qty)}</span></div>`).join("")}</div>` : `<p class="muted">Your cart is empty.</p>`}
        <dl class="summary-list"><dt>Items</dt><dd>${money(total)}</dd><dt>Shipping</dt><dd>${money(SHIPPING)}</dd></dl>`;
    })
    .catch(() => {});
  let submitting = false;
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    // B08: nothing stops a second click while the first order is still in flight.
    if (!bugsOn() && submitting) return;
    submitting = true;
    const data = Object.fromEntries(new FormData(form));
    try {
      const { order } = await api("/api/orders", { method: "POST", body: data });
      history.pushState({}, "", "/confirmation");
      renderConfirmation(order);
      // Found by Gremlin (M6 first property run): the header count kept the old number.
      await refreshCartCount();
    } catch (err) {
      submitting = false;
      const box = view.querySelector("#checkout-error");
      box.hidden = false;
      box.textContent = err.message;
    }
  });
}

function renderConfirmation(order) {
  state.lastOrder = order;
  view.innerHTML = `
    <div class="confirm">
      <div class="check"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
      <h1>Thank you!</h1>
      <p class="muted">Order <strong>${order.id}</strong> is confirmed. A receipt goes to ${order.email}.</p>
      <div class="panel">
        <dl class="summary">
          <dt>Items</dt><dd>${money(order.itemsTotal)}</dd>
          <dt>Shipping</dt><dd>${money(order.shipping)}</dd>
          <dt>Total</dt><dd><strong>${money(order.total)}</strong></dd>
        </dl>
      </div>
      <a class="btn primary" href="/" data-link>Keep shopping</a>
    </div>`;
}

// ---------- contact ----------
function renderContact() {
  view.innerHTML = `
    <div class="page-head"><div><p class="eyebrow">Get in touch</p><h1>Contact</h1><p class="muted">We answer every message within one business day.</p></div></div>
    <div class="two-col">
      <form id="contact-form" class="form panel">
        <div class="form-grid">
          <label>Name <input name="name" autocomplete="name" required /></label>
          <label>Email <input name="email" type="email" autocomplete="email" required /></label>
          <label class="full">Message <textarea name="message" rows="5" required></textarea></label>
        </div>
        <button type="submit" class="primary">Send message</button>
        <p id="contact-ok" class="msg" hidden>Thanks, we got your message.</p>
      </form>
      <aside class="panel contact-aside">
        <p><strong>Support hours</strong>Monday to Friday, 9:00 to 17:00</p>
        <p><strong>Studio</strong>14 Mill Lane, Harrowgate</p>
        <p><strong>Faster answers</strong>Use the chat in the corner for orders and shipping.</p>
      </aside>
    </div>`;
  view.querySelector("#contact-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    await api("/api/contact", { method: "POST", body: data });
    view.querySelector("#contact-ok").hidden = false;
    e.target.reset();
  });
}

function renderAbout() {
  view.innerHTML = `
    <div class="prose">
      <p class="eyebrow">Our story</p>
      <h1>About Larch &amp; Co.</h1>
      <p>We started with a single backpack we could not wear out. Today we stock a small range of goods for walking, writing and making coffee, each one tested for a season before it goes on the shelf.</p>
    </div>
    <div class="values">
      <div class="panel"><h3>Made to be mended</h3><p>Spare parts and repair guides for everything we sell.</p></div>
      <div class="panel"><h3>Fewer, better things</h3><p>Thirteen products, each chosen over dozens of others.</p></div>
      <div class="panel"><h3>Honest shipping</h3><p>One flat rate, no thresholds, no surprises at checkout.</p></div>
    </div>
    <p><a class="btn primary" href="/" data-link>Browse products</a></p>`;
}

// ---------- support chat (not part of the bug sets) ----------
const chat = {
  toggle: document.getElementById("chat-toggle"),
  panel: document.getElementById("chat-panel"),
  log: document.getElementById("chat-log"),
  form: document.getElementById("chat-form"),
  input: document.getElementById("chat-input"),
  send: document.getElementById("chat-send"),
  suggest: document.getElementById("chat-suggest"),
  started: false,
  busy: false,
};
const SUGGESTIONS = ["Where is my order?", "How much is shipping?", "Can I return something?"];
const clock = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function bubble(who, text) {
  const el = document.createElement("div");
  el.className = `bubble ${who}`;
  el.innerHTML = `${esc(text)}<time>${clock()}</time>`;
  chat.log.append(el);
  chat.log.scrollTop = chat.log.scrollHeight;
}
function renderSuggestions() {
  chat.suggest.replaceChildren();
  for (const s of SUGGESTIONS) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = s;
    b.addEventListener("click", () => ask(s));
    chat.suggest.append(b);
  }
}
function setChatOpen(open, { refocus = true } = {}) {
  chat.panel.hidden = !open;
  chat.toggle.setAttribute("aria-expanded", String(open));
  if (open && !chat.started) {
    chat.started = true;
    bubble("agent", "Hi, I'm Maya. Ask me about an order, shipping, returns or any product.");
    renderSuggestions();
  }
  if (open) chat.input.focus();
  else if (refocus) chat.toggle.focus();
}
async function ask(text) {
  const message = text.trim();
  if (!message || chat.busy) return;
  chat.busy = true;
  chat.send.disabled = true;
  chat.suggest.replaceChildren();
  bubble("me", message);
  chat.input.value = "";
  const typing = document.createElement("div");
  typing.className = "typing";
  typing.innerHTML = "<i></i><i></i><i></i>";
  typing.setAttribute("aria-hidden", "true");
  chat.log.append(typing);
  chat.log.scrollTop = chat.log.scrollHeight;
  try {
    const { reply } = await api("/api/chat", { method: "POST", body: { message } });
    typing.remove();
    bubble("agent", reply);
  } catch {
    typing.remove();
    bubble("agent", "Sorry, I could not reach the team just now. Please try again in a moment.");
  } finally {
    chat.busy = false;
    chat.send.disabled = !chat.input.value.trim();
  }
}
chat.toggle.addEventListener("click", () => setChatOpen(true));
document.getElementById("chat-close").addEventListener("click", () => setChatOpen(false));
chat.panel.addEventListener("keydown", (e) => {
  if (e.key === "Escape") setChatOpen(false);
});
chat.input.addEventListener("input", () => {
  chat.send.disabled = chat.busy || !chat.input.value.trim();
});
chat.form.addEventListener("submit", (e) => {
  e.preventDefault();
  ask(chat.input.value);
});

// ---------- router ----------
const routes = {
  "/": async () => {
    await loadProducts();
    renderProducts();
  },
  "/cart": renderCart,
  "/checkout": renderCheckout,
  "/confirmation": () => {
    if (bugsOn()) {
      // B09: arriving here without the order in memory (a back navigation, or a reload)
      // renders a broken page and throws while rendering it.
      const order = state.lastOrder;
      const total = order.lines.reduce((n, l) => n + l.price * l.qty, 0);
      view.innerHTML = `<h1>Order ${order.id}</h1><p>Total: $${total}</p>`;
      return;
    }
    if (state.lastOrder) {
      renderConfirmation(state.lastOrder);
      return;
    }
    view.innerHTML = `<div class="empty"><h3>No recent order</h3><p class="muted">Orders you place show up here.</p><a class="btn primary" href="/" data-link>Keep shopping</a></div>`;
  },
  "/contact": renderContact,
  "/about": renderAbout,
};

function markNav() {
  for (const a of document.querySelectorAll(".mainnav a")) {
    if (new URL(a.href).pathname === location.pathname) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
}

async function route() {
  const path = location.pathname;
  const render = routes[path] || renderAbout;
  // The chat panel minimises when the page changes, so it does not cover the next page.
  if (!chat.panel.hidden) setChatOpen(false, { refocus: false });
  markNav();
  await render();
  await refreshCartCount();
}

document.addEventListener("click", (e) => {
  const link = e.target.closest("a[data-link]");
  if (!link) return;
  e.preventDefault();
  history.pushState({}, "", link.href);
  route();
});
window.addEventListener("popstate", route);

route();
