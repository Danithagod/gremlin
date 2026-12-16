// Buggy Shop frontend. Vanilla JS SPA on top of the small API in server.mjs.
// Bugs marked Bnn (detector set) and Fnn (functional set) are planted.
// ?bugs=off turns all off; ?bugs=b or ?bugs=f keeps only that set.

const view = document.getElementById("view");
const dialog = document.getElementById("product-dialog");
const cartCount = document.getElementById("cart-count");

// The bug mode must survive SPA navigation (internal links drop the query string).
const BUG_MODES = ["on", "off", "b", "f"];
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
    ? `<img class="thumb" src="${p.image}" alt="${p.name}" width="120" height="90" />`
    : `<div class="emoji" aria-hidden="true">${p.emoji}</div>`;
  card.innerHTML = `
    ${media}
    <h3${bugsOn() && p.name.length > 60 ? ' class="long-name"' : ""}>${p.name}</h3>
    <p class="muted">${p.blurb}</p>
    <div class="row"><span class="price">$${p.price}</span>
    <button class="details" data-id="${p.id}">View details</button></div>`;
  return card;
}

function renderProducts() {
  view.innerHTML = `
    <h1>Products</h1>
    <div class="filters">
      <label>Search
        <input type="search" id="search" name="q" placeholder="Search products" value="${state.q}" />
      </label>
      <label>Category
        <select id="category">
          ${CATEGORIES.map((c) => `<option value="${c}"${c === state.category ? " selected" : ""}>${c === "" ? "All categories" : c}</option>`).join("")}
        </select>
      </label>
      <label>Max price
        <input type="number" id="max-price" min="0" step="10" value="${state.maxPrice}" />
      </label>
      <button id="apply-price" class="primary">Apply price filter</button>
      <button id="clear-filters">Clear filters</button>
    </div>
    <div id="product-grid" class="grid"></div>
  `;

  const grid = view.querySelector("#product-grid");
  for (const p of state.products) grid.append(productCard(p));
  if (!state.products.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "No products match those filters.";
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
    grid.replaceChildren();
    for (const p of state.products) grid.append(productCard(p));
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
  for (const btn of view.querySelectorAll("button.details")) {
    btn.addEventListener("click", () => openProductDialog(Number(btn.dataset.id)));
  }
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
    <h2 id="dialog-title">${product.name}</h2>
    <p class="emoji" style="font-size:48px">${product.emoji}</p>
    <p>${product.blurb}</p>
    <p class="price">$${product.price}</p>
    <div class="row">
      <button id="add-to-cart" class="primary" data-id="${product.id}">Add to cart</button>
      ${bugsOn() && product.category === "outdoor" ? `<button class="icon-btn" id="fav" title="">★</button>` : ""}
      <button id="close-dialog">Close</button>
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
  const rows = lines
    .map(
      (l) => `
      <tr data-id="${l.productId}">
        <td>${l.name}</td>
        <td>$${l.price}</td>
        <td><input class="qty" type="number" min="0" value="${l.qty}" aria-label="Quantity of ${l.name}" /></td>
        <td>$${l.price * l.qty}</td>
        <td><button class="remove" data-id="${l.productId}">Remove</button></td>
      </tr>`,
    )
    .join("");
  view.innerHTML = `
    <h1>Cart</h1>
    ${
      lines.length
        ? `<table><thead><tr><th>Product</th><th>Price</th><th>Quantity</th><th>Subtotal</th><th></th></tr></thead>
           <tbody>${rows}</tbody>
           <tfoot><tr><td></td><td></td><td>Total</td><td id="cart-total">$${total}</td><td></td></tr></tfoot></table>
           <div class="row" style="margin-top:16px">
             <label>Coupon <input id="coupon" type="text" /></label>
             <button id="apply-coupon">Apply coupon</button>
             <a href="/checkout" data-link><button class="primary">Checkout</button></a>
           </div>`
        : `<p>Your cart is empty. <a href="/" data-link>Keep shopping</a>.</p>`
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
        view.append(msg);
      });
    }
  }
}

// ---------- checkout ----------
function renderCheckout() {
  view.innerHTML = `
    <h1>Checkout</h1>
    <form id="checkout-form" class="form"${bugsOn() ? " novalidate" : ""}>
      <label>Full name <input name="name" required /></label>
      <label>Email <input name="email" type="email" required /></label>
      <label>Address <textarea name="address" required></textarea></label>
      <button type="submit" class="primary">Place order</button>
      <p id="checkout-error" class="error-text" hidden></p>
    </form>`;
  const form = view.querySelector("#checkout-form");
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
    <h1>Thank you!</h1>
    <p>Order <strong>${order.id}</strong> is confirmed. A receipt goes to ${order.email}.</p>
    <dl class="summary">
      <dt>Items</dt><dd>$${order.itemsTotal}</dd>
      <dt>Shipping</dt><dd>$${order.shipping}</dd>
      <dt>Total</dt><dd><strong>$${order.total}</strong></dd>
    </dl>
    <p><a href="/" data-link>Keep shopping</a></p>`;
}

// ---------- contact ----------
function renderContact() {
  view.innerHTML = `
    <h1>Contact</h1>
    <form id="contact-form" class="form">
      <label>Name <input name="name" required /></label>
      <label>Email <input name="email" type="email" required /></label>
      <label>Message <textarea name="message" rows="5" required></textarea></label>
      <button type="submit" class="primary">Send message</button>
      <p id="contact-ok" class="msg" hidden>Thanks, we got your message.</p>
    </form>`;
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
    <h1>About Buggy Shop</h1>
    <p>A small shop that exists to be tested. Every bug in it was planted on purpose.</p>
    <p><a href="/" data-link>Browse products</a></p>`;
}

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
    view.innerHTML = `<h1>Confirmation</h1><p class="muted">No recent order.</p>`;
  },
  "/contact": renderContact,
  "/about": renderAbout,
};

async function route() {
  const path = location.pathname;
  const render = routes[path] || renderAbout;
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
