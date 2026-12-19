/**
 * Settle detection and page-side instrumentation (PRD 9.5, 10).
 * Injected before any page script runs: tracks in-flight requests, DOM mutations,
 * long tasks, layout shifts and interaction latency.
 */

export const SETTLE_INIT_SCRIPT = `
(() => {
  const g = (window.__gremlin = window.__gremlin || {
    inflight: 0,
    lastMutation: Date.now(),
    longTaskTotal: 0,
    layoutShift: 0,
    interactions: [],
    dialogsDismissed: 0,
  });

  const track = (p) => { g.inflight++; p.then(null, () => {}).finally(() => { g.inflight--; }); };

  const origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function (...args) {
      const p = origFetch.apply(this, args);
      track(p);
      return p;
    };
  }

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (...a) { this.__gTracked = true; return origOpen.apply(this, a); };
  XMLHttpRequest.prototype.send = function (...a) {
    if (this.__gTracked) track(new Promise((res) => this.addEventListener("loadend", () => res(null))));
    return origSend.apply(this, a);
  };

  const mo = new MutationObserver((muts) => {
    if (muts.length) { g.lastMutation = Date.now(); g.mutated = true; }
  });
  const startObserving = () => mo.observe(document.documentElement || document, {
    childList: true, subtree: true, characterData: true,
    attributeFilter: ["aria-expanded", "aria-checked", "aria-pressed", "aria-selected", "hidden", "open", "class"],
  });
  if (document.documentElement) startObserving();
  else document.addEventListener("DOMContentLoaded", startObserving, { once: true });
  // Inline styles are left out of settling (an animation would never let it end), but a click
  // whose only effect is a style change did something: React Flow's zoom only moves a transform
  // (marketing-os, 19 Dec, "Zoom In does nothing"). An element counts as restyled only if its style
  // had been still for a second, so a running animation does not hide a dead control.
  const lastStyled = new WeakMap();
  const styleMo = new MutationObserver((muts) => {
    const now = Date.now();
    for (const m of muts) {
      const before = lastStyled.get(m.target);
      lastStyled.set(m.target, now);
      if (before === undefined || now - before > 1000) g.restyled = true;
    }
  });
  const startStyleObserving = () => styleMo.observe(document.documentElement || document, { subtree: true, attributeFilter: ["style", "transform"] });
  if (document.documentElement) startStyleObserving();
  else document.addEventListener("DOMContentLoaded", startStyleObserving, { once: true });

  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) g.longTaskTotal += e.duration;
    }).observe({ type: "longtask", buffered: true });
  } catch {}
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (!e.hadRecentInput) g.layoutShift += e.value;
    }).observe({ type: "layout-shift", buffered: true });
  } catch {}
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) {
        g.interactions.push({ name: e.name, duration: Math.round(e.duration) });
        if (g.interactions.length > 50) g.interactions.shift();
      }
    }).observe({ type: "event", buffered: true, durationThreshold: 16 });
  } catch {}

  window.__gremlinResetStep = () => {
    g.longTaskTotal = 0;
    g.layoutShift = 0;
    g.interactions.length = 0;
    g.lastMutation = Date.now();
    g.invalidSubmit = false;
    g.invalidFields = [];
    g.submitCount = 0;
    g.mutated = false;
    g.restyled = false;
  };

  // A submit event firing while the form is invalid means the app skipped validation.
  g.invalidSubmit = false;
  document.addEventListener(
    "submit",
    (e) => {
      const form = e.target;
      if (form?.matches?.(":invalid")) {
        g.invalidSubmit = true;
        // Which fields, and how: a required field left empty and a malformed value are
        // different missing checks, and the replay must show the same one.
        const reason = (v) =>
          v.valueMissing ? "empty" : v.typeMismatch ? "wrong format" : v.patternMismatch ? "pattern" :
          v.rangeUnderflow || v.rangeOverflow || v.stepMismatch ? "out of range" : v.tooShort || v.tooLong ? "length" : "invalid";
        g.invalidFields = Array.from(form.querySelectorAll(":invalid"))
          .filter((el) => el !== form && el.validity)
          .slice(0, 6)
          .map((el) => {
            const label = (el.labels && el.labels[0] && el.labels[0].textContent) || el.getAttribute("aria-label") || el.name || el.id || el.type || "field";
            return { field: String(label).replace(/\\s+/g, " ").trim().slice(0, 40), reason: reason(el.validity) };
          });
      }
      g.submitCount = (g.submitCount || 0) + 1;
    },
    true,
  );

  window.__gremlinSettleState = () => ({
    inflight: g.inflight,
    sinceMutationMs: Date.now() - g.lastMutation,
    longTaskTotalMs: Math.round(g.longTaskTotal),
    layoutShift: Number(g.layoutShift.toFixed(4)),
    interactions: g.interactions.slice(),
    domNodes: document.querySelectorAll("*").length,
    textLength: (document.body && (document.body.innerText || document.body.textContent) || "").replace(/\\s+/g, " ").trim().length,
    invalidSubmit: Boolean(g.invalidSubmit),
    invalidFields: g.invalidFields || [],
    submitCount: g.submitCount || 0,
    mutated: !!g.mutated,
    restyled: !!g.restyled,
  });
})();
`;

export interface SettleState {
  inflight: number;
  sinceMutationMs: number;
  longTaskTotalMs: number;
  layoutShift: number;
  interactions: { name: string; duration: number }[];
  domNodes: number;
  textLength: number;
  invalidSubmit?: boolean;
  /** The invalid fields of the form submitted in this step, and how each was invalid */
  invalidFields?: { field: string; reason: string }[];
  submitCount?: number;
  mutated?: boolean;
  /** An inline style changed on an element whose style had been still (not a running animation) */
  restyled?: boolean;
}

export const SETTLE_RULES = { quietRequestsMs: 300, quietDomMs: 200, capMs: 5000, pollMs: 100 };

export interface SettleResult {
  settleMs: number;
  capped: boolean;
  state: SettleState;
}
