// Trip Ledger frontend. Vanilla JS on top of the small API in server.mjs.
// Bugs marked Fnn are planted; ?bugs=off turns them off.

const BUG_MODES = ["on", "off", "b", "f"];
const bugMode = () => {
  const meta = document.querySelector('meta[name="bugs"]')?.getAttribute("content");
  if (meta && BUG_MODES.includes(meta)) return meta;
  const param = String(new URLSearchParams(location.search).get("bugs") || "").toLowerCase();
  return BUG_MODES.includes(param) ? param : "on";
};
const bugsOn = () => {
  const mode = bugMode();
  return mode === "on" || mode === "f";
};

const $ = (sel) => document.querySelector(sel);
const form = $("#expense-form");
const state = { people: [], person: "", editing: null, expenses: [] };

const money = (cents) => `${cents < 0 ? "-" : ""}$${(Math.abs(cents) / 100).toFixed(2)}`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

async function api(path, opts) {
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

const personQuery = () => (state.person ? `?person=${encodeURIComponent(state.person)}` : "");

async function loadExpenses() {
  const { expenses } = await api(`/api/expenses${personQuery()}`);
  state.expenses = expenses;
  const rows = $("#expense-rows");
  rows.innerHTML = expenses
    .map(
      (e) => `<tr data-id="${e.id}">
        <td>${esc(e.description)}</td>
        <td>${money(e.cents)}</td>
        <td>${esc(e.paidBy)}</td>
        <td>${e.split.map(esc).join(", ")}</td>
        <td class="actions">
          <button class="edit" data-id="${e.id}" aria-label="Edit ${esc(e.description)}">Edit</button>
          <button class="delete" data-id="${e.id}" aria-label="Delete ${esc(e.description)}">Delete</button>
        </td>
      </tr>`,
    )
    .join("");
  $("#empty").hidden = expenses.length > 0;
  for (const b of rows.querySelectorAll("button.edit")) b.addEventListener("click", () => startEdit(Number(b.dataset.id)));
  for (const b of rows.querySelectorAll("button.delete")) b.addEventListener("click", () => removeExpense(Number(b.dataset.id)));
}

async function loadSummary() {
  const { cents, count } = await api(`/api/summary${personQuery()}`);
  $("#total").textContent = money(cents);
  $("#total-count").textContent = `(${count} ${count === 1 ? "expense" : "expenses"})`;
}

async function loadBalances() {
  const { balances } = await api("/api/balances");
  $("#balances").innerHTML = balances
    .map((b) => `<li><span>${esc(b.name)}</span> <strong>${b.cents > 0 ? "+" : ""}${money(b.cents)}</strong></li>`)
    .join("");
}

async function refreshAll() {
  await Promise.all([loadExpenses(), loadSummary(), loadBalances()]);
}

function renderFormChoices() {
  $("#paid-by").innerHTML = state.people.map((p) => `<option>${esc(p)}</option>`).join("");
  $("#split-options").innerHTML = state.people
    .map((p) => `<label><input type="checkbox" name="split" value="${esc(p)}" checked /> ${esc(p)}</label>`)
    .join("");
  $("#filter-person").innerHTML =
    `<option value="">Everyone</option>` + state.people.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join("");
}

function showError(message) {
  const box = $("#form-error");
  box.hidden = !message;
  box.textContent = message || "";
}

function resetForm() {
  state.editing = null;
  form.reset();
  for (const c of form.querySelectorAll('input[name="split"]')) c.checked = true;
  $("#submit-expense").textContent = "Add expense";
  $("#cancel-edit").hidden = true;
  $("#add-title").textContent = "Add an expense";
}

function startEdit(id) {
  const e = state.expenses.find((x) => x.id === id);
  if (!e) return;
  state.editing = id;
  form.elements.description.value = e.description;
  form.elements.amount.value = (e.cents / 100).toFixed(2);
  form.elements.paidBy.value = e.paidBy;
  for (const c of form.querySelectorAll('input[name="split"]')) c.checked = e.split.includes(c.value);
  $("#submit-expense").textContent = "Save changes";
  $("#cancel-edit").hidden = false;
  $("#add-title").textContent = `Edit "${e.description}"`;
  showError("");
  form.elements.description.focus();
}

async function removeExpense(id) {
  await api(`/api/expenses/${id}`, { method: "DELETE" });
  if (state.editing === id) resetForm();
  // F12: after a delete the total is not refreshed.
  if (bugsOn()) await Promise.all([loadExpenses(), loadBalances()]);
  else await refreshAll();
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const body = {
    description: form.elements.description.value,
    amount: form.elements.amount.value,
    paidBy: form.elements.paidBy.value,
    split: [...form.querySelectorAll('input[name="split"]:checked')].map((c) => c.value),
  };
  try {
    if (state.editing) await api(`/api/expenses/${state.editing}`, { method: "PATCH", body });
    else await api("/api/expenses", { method: "POST", body });
    showError("");
    resetForm();
    await refreshAll();
  } catch (err) {
    showError(err.message);
  }
});

$("#cancel-edit").addEventListener("click", () => {
  resetForm();
  showError("");
});

$("#filter-person").addEventListener("change", async (e) => {
  state.person = e.target.value;
  await Promise.all([loadExpenses(), loadSummary()]);
});

(async () => {
  const { people } = await api("/api/people");
  state.people = people;
  renderFormChoices();
  await refreshAll();
})();
