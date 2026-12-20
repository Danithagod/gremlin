/**
 * DOM facts (PRD 9.1). Injected into the page to produce the structural facts the engine
 * needs: interactive elements with roles and accessible names, forms with constraints,
 * dialogs, geometry, and quick layout health signals.
 *
 * This module and web-target.ts are the only places that know a browser exists (PRD 22.5).
 */

export interface DomElementFact {
  role: string;
  name: string;
  tag: string;
  cssPath: string;
  testId?: string;
  href?: string;
  download?: boolean;
  disabled: boolean;
  checked?: boolean;
  expanded?: boolean;
  required?: boolean;
  invalid?: boolean;
  value?: string;
  inputType?: string;
  min?: string;
  max?: string;
  options?: string[];
  /** True when the element sits inside an open dialog or modal */
  inDialog?: boolean;
  /** True when activating the element submits a form */
  submit?: boolean;
  /** True when the element sits in site navigation, a page header or a page footer */
  inNav?: boolean;
  /** True inside a live region (toasts, status messages): transient, not part of the screen */
  inLive?: boolean;
  /** Inside aria-hidden="true" or inert: outside the accessibility tree (e.g. behind a modal) */
  hidden?: boolean;
  /** On screen, but another element is on top of its centre: a click would land on that instead */
  covered?: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FormFieldFact {
  role: string;
  name: string;
  inputType: string;
  required: boolean;
  min?: string;
  max?: string;
  pattern?: string;
  options?: string[];
}

export interface FormFact {
  id: string;
  fields: FormFieldFact[];
  submitLabel: string | null;
}

/**
 * An open modal: a dialog marked up as one ("aria"), or a layer that only looks like one
 * ("visual": a fixed, full-window layer on top that covers the controls behind it).
 */
export interface ModalFact {
  kind: "aria" | "visual";
  /** CSS path of the modal's root, to check it again (repro scripts) */
  css: string;
  /** The modal's text says Esc closes it */
  escHint: boolean;
}

export interface DomFacts {
  url: string;
  title: string;
  /** True when a modal is open (either kind): only its controls can be reached */
  hasDialog: boolean;
  modal: ModalFact | null;
  hasMenu: boolean;
  interactiveCount: number;
  domNodeCount: number;
  brokenImages: number;
  overflowX: boolean;
  elements: DomElementFact[];
  forms: FormFact[];
  /** visible text length, used by the nav.blank detector */
  textLength: number;
  /** What the page draws with besides HTML: canvas, video */
  media?: string[];
}

/** Runs in the page. Must be self-contained (no closures from Node). */
const COLLECTOR = `
(() => {
  const INTERACTIVE = new Set(["button","link","textbox","searchbox","spinbutton","checkbox","radio","combobox","slider","switch","tab","menuitem","menuitemradio","menuitemcheckbox","option","summary"]);
  // ARIA roles whose accessible name comes from their content when nothing else names them.
  const NAME_FROM_CONTENT = new Set(["button","link","tab","menuitem","menuitemradio","menuitemcheckbox","option","radio","checkbox","switch","summary"]);
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const st = getComputedStyle(el);
    return st.visibility !== "hidden" && st.display !== "none";
  };
  const cssPath = (el) => {
    const parts = [];
    let node = el;
    let depth = 0;
    while (node && node.nodeType === 1 && depth < 6) {
      let seg = node.tagName.toLowerCase();
      if (node.id) { parts.unshift(seg + "#" + node.id); break; }
      const parent = node.parentElement;
      if (parent) {
        const same = Array.from(parent.children).filter((c) => c.tagName === node.tagName);
        if (same.length > 1) seg += ":nth-of-type(" + (same.indexOf(node) + 1) + ")";
      }
      parts.unshift(seg);
      node = node.parentElement;
      depth++;
    }
    return parts.join(" > ");
  };
  const labelledBy = (el) => {
    const ids = (el.getAttribute("aria-labelledby") || "").split(/\\s+/).filter(Boolean);
    if (!ids.length) return "";
    return ids.map((id) => document.getElementById(id)?.textContent || "").join(" ").trim();
  };
  // An element's text as its accessible name counts it: without aria-hidden parts (an icon's
  // "+", a required field's "*"). Seen on Voice-router: FAQ buttons named "…mean? +" by Gremlin
  // and "…mean?" by the browser, so every replay through them failed.
  const contentText = (root) => {
    if (!root.querySelector || !root.querySelector("[aria-hidden='true']")) return root.innerText || root.textContent || "";
    let out = "";
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) { out += child.textContent; continue; }
        if (child.nodeType !== 1 || child.getAttribute("aria-hidden") === "true") continue;
        const cs = getComputedStyle(child);
        if (cs.display === "none" || cs.visibility === "hidden") continue;
        const block = child.tagName === "BR" || !cs.display.startsWith("inline");
        if (block) out += " ";
        walk(child);
        if (block) out += " ";
      }
    };
    walk(root);
    return out;
  };
  const accName = (el) => {
    const clean = (s) => String(s || "").replace(/\\s+/g, " ").trim().slice(0, 120);
    const explicit = el.getAttribute("aria-label");
    if (explicit && explicit.trim()) return clean(explicit);
    const lb = labelledBy(el);
    if (lb) return clean(lb);
    if (el.tagName === "IMG") return clean(el.getAttribute("alt"));
    if (el.tagName === "INPUT" && ["button","submit","reset"].includes(el.type)) return clean(el.value);
    const label = el.labels && el.labels[0];
    if (label) {
      // A select inside its label: the label's text would include every option, and the browser
      // names the select by the text before it plus the selected option. Use the text before it,
      // in text nodes or elements ("<label><span>Amount</span><select>"). Seen on Voice-router.
      if (el.tagName === "SELECT" && label.contains(el)) {
        let before = "";
        for (const node of label.childNodes) {
          if (node === el || (node.nodeType === 1 && node.contains(el))) break;
          before += " " + (node.nodeType === 3 ? node.textContent : (node.innerText || node.textContent || ""));
        }
        if (before.trim()) return clean(before);
      }
      const first = label.childNodes[0];
      return clean(first && first.nodeType === 3 ? first.textContent : contentText(label));
    }
    if (el.tagName === "SUMMARY" || el.tagName === "BUTTON" || el.tagName === "A") {
      // innerText separates block-level children ("5.5 qt" + "$159.00" -> "5.5 qt $159.00"),
      // as the accessible-name computation does; textContent would glue them together and the
      // role locator would then match nothing.
      return clean(el.getAttribute("title") || contentText(el));
    }
    if (el.tagName === "OUTPUT") return clean(el.textContent);
    return "";
  };
  // Toasts and status messages: a status/alert/log region, or a live region that floats as a
  // fixed overlay. A page whose whole main view is aria-live (a common SPA pattern) is not one.
  // A status region that holds a page heading or fills much of the screen is the page itself
  // (Voice-router's whole payment-return screen is role=status), not a toast.
  const pageSized = (live) => {
    if (live.querySelector("h1, h2, [role='heading'][aria-level='1'], [role='heading'][aria-level='2']")) return true;
    const r = live.getBoundingClientRect();
    return r.width >= innerWidth * 0.5 && r.height >= innerHeight * 0.4;
  };
  const transientLive = (el) => {
    const live = el.closest("[aria-live]:not([aria-live='off']), [role='status'], [role='alert'], [role='log']");
    if (!live) return false;
    if (live.matches("[role='status'], [role='alert'], [role='log']")) return !pageSized(live);
    for (let n = el; n; n = n.parentElement) {
      if (getComputedStyle(n).position === "fixed") return true;
      if (n === live) break;
    }
    return false;
  };
  const roleOf = (el) => {
    const explicit = el.getAttribute("role");
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === "a" && el.hasAttribute("href")) return "link";
    if (tag === "button" || (tag === "input" && ["button","submit","reset"].includes(el.type))) return "button";
    if (tag === "input") {
      const t = el.type;
      if (t === "checkbox") return "checkbox";
      if (t === "radio") return "radio";
      if (t === "range") return "slider";
      if (t === "search") return "searchbox";
      if (t === "number") return "spinbutton";
      return "textbox";
    }
    if (tag === "textarea") return "textbox";
    if (tag === "select") return "combobox";
    if (tag === "summary") return "summary";
    if (tag === "option") return "option";
    if (/^h[1-6]$/.test(tag)) return "heading";
    if (tag === "li") return "listitem";
    if (tag === "img") return "img";
    if (el.getAttribute("contenteditable") === "true") return "textbox";
    return "generic";
  };
  // Open modal. Marked up: <dialog open> or aria-modal. Visual: most points of the window
  // land on one fixed, full-window layer, and some control outside it is covered.
  const vw = window.innerWidth, vh = window.innerHeight;
  const isCovered = (el) => {
    const r = el.getBoundingClientRect();
    const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
    if (cx < 0 || cy < 0 || cx >= vw || cy >= vh) return false;
    const hit = document.elementFromPoint(cx, cy);
    return !!hit && hit !== el && !el.contains(hit) && !hit.contains(el);
  };
  const escHintOf = (root) => /(^|[^a-z])esc([^a-z]|$)/i.test(String(root.innerText || ""));
  let modalRoot = null;
  let modal = null;
  const ariaRoot = Array.from(document.querySelectorAll("dialog[open], [role='dialog'][aria-modal='true'], [aria-modal='true']")).find((el) => visible(el));
  if (ariaRoot) {
    modalRoot = ariaRoot;
    modal = { kind: "aria", css: cssPath(ariaRoot), escHint: escHintOf(ariaRoot) };
  } else {
    const layerOf = (node) => {
      for (let n = node; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
        if (getComputedStyle(n).position !== "fixed") continue;
        const r = n.getBoundingClientRect();
        if (r.width >= vw * 0.9 && r.height >= vh * 0.9) return n;
      }
      return null;
    };
    const hits = new Map();
    for (let i = 1; i <= 4; i++) for (let j = 1; j <= 4; j++) {
      const layer = layerOf(document.elementFromPoint((vw * i) / 5, (vh * j) / 5));
      if (layer) hits.set(layer, (hits.get(layer) || 0) + 1);
    }
    const top = Array.from(hits.entries()).sort((a, b) => b[1] - a[1])[0];
    if (top && top[1] >= 10) {
      const layer = top[0];
      const blocked = Array.from(document.querySelectorAll('a[href], button, input, select, textarea, [role="button"], [role="link"], [role="tab"]'))
        .some((el) => !layer.contains(el) && visible(el) && isCovered(el));
      if (blocked) {
        modalRoot = layer;
        modal = { kind: "visual", css: cssPath(layer), escHint: escHintOf(layer) };
      }
    }
  }
  const inModal = (el) => {
    if (!modalRoot) return false;
    if (modalRoot.contains(el)) return true;
    // A visual modal may draw its panel as a sibling of its backdrop: what is on top counts.
    if (modal.kind !== "visual") return false;
    const r = el.getBoundingClientRect();
    const onScreen = r.x + r.width / 2 >= 0 && r.y + r.height / 2 >= 0 && r.x + r.width / 2 < vw && r.y + r.height / 2 < vh;
    return onScreen && !isCovered(el);
  };
  const elements = [];
  const interactiveCandidates = document.querySelectorAll(
    'a[href], button, input, select, textarea, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="checkbox"], [role="radio"], [role="switch"], [role="combobox"], [role="slider"], [contenteditable="true"], h1, h2, h3, h4, h5, h6, li'
  );
  let interactiveCount = 0;
  // A dev server shows framework devtools (TanStack Query's panel, say): they are not the app,
  // and using them changes it (the panel's offline switch made a "blank screen" finding on
  // marketing-os, 19 Dec). Their controls are left alone.
  const DEV_TOOLS = ".tsqd-parent-container, .ReactQueryDevtools";
  for (const el of interactiveCandidates) {
    if (!visible(el)) continue;
    if (el.closest(DEV_TOOLS) || /devtools/i.test(el.getAttribute("aria-label") || "")) continue;
    const role = roleOf(el);
    // Native <option>s are chosen through their <select>; ARIA options in a listbox are clicked.
    const isInteractive = INTERACTIVE.has(role) && el.tagName !== "OPTION";
    if (isInteractive) interactiveCount++;
    // Headings and list items are named by their text (for screen labels and search terms).
    const name = accName(el) ||
      (NAME_FROM_CONTENT.has(role) && el.getAttribute("role") ? String(contentText(el)).replace(/\\s+/g, " ").trim().slice(0, 80) : "") ||
      (role === "heading" || role === "listitem" ? (el.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 80) : "");
    const r = el.getBoundingClientRect();
    const fact = {
      role,
      name,
      tag: el.tagName.toLowerCase(),
      cssPath: cssPath(el),
      testId: el.getAttribute("data-testid") || el.getAttribute("data-test") || undefined,
      href: el.tagName === "A" ? el.href : undefined,
      download: el.tagName === "A" && el.hasAttribute("download"),
      disabled: el.disabled === true || el.getAttribute("aria-disabled") === "true",
      checked: "checked" in el ? el.checked === true : undefined,
      expanded: el.getAttribute("aria-expanded") === "true" ? true : el.getAttribute("aria-expanded") === "false" ? false : undefined,
      required: el.required === true || el.getAttribute("aria-required") === "true",
      invalid: el.getAttribute("aria-invalid") === "true" || el.validity?.valid === false ? true : undefined,
      value: "value" in el && el.type !== "password" ? String(el.value).slice(0, 80) : undefined,
      inputType: el.tagName === "INPUT" || el.tagName === "TEXTAREA" ? (el.type || "text") : undefined,
      min: el.min,
      max: el.max,
      options: el.tagName === "SELECT" ? Array.from(el.options).map((o) => o.value || o.textContent.trim()).slice(0, 30) : undefined,
      inDialog: !!el.closest("dialog, [role='dialog'], [aria-modal='true']") || inModal(el),
      submit: !!(el.form && ((el.tagName === "BUTTON" && (el.getAttribute("type") || "submit").toLowerCase() === "submit") || (el.tagName === "INPUT" && el.type === "submit"))) || undefined,
      inNav: !!el.closest("nav, header, footer, [role='navigation'], [role='banner'], [role='contentinfo']") || undefined,
      inLive: transientLive(el) || undefined,
      hidden: !!el.closest("[aria-hidden='true'], [inert]") || undefined,
      covered: isCovered(el) || undefined,
      x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
    };
    if (isInteractive || role === "heading" || role === "listitem") elements.push(fact);
  }
  const forms = Array.from(document.querySelectorAll("form")).map((f, i) => ({
    id: f.id || ("form-" + i),
    fields: Array.from(f.querySelectorAll("input, select, textarea"))
      .filter((el) => visible(el))
      .map((el) => {
        const role = roleOf(el);
        return {
          role,
          name: accName(el) || el.name || el.placeholder || el.type,
          inputType: el.type || role,
          required: el.required === true,
          min: el.min || undefined,
          max: el.max || undefined,
          pattern: el.getAttribute("pattern") || undefined,
          options: el.tagName === "SELECT" ? Array.from(el.options).map((o) => o.value || o.textContent.trim()).slice(0, 30) : undefined,
        };
      }),
    submitLabel: (() => {
      const submit = f.querySelector('button[type="submit"], input[type="submit"], button:not([type])');
      return submit ? (accName(submit) || (submit.textContent || "").trim().slice(0, 80)) : null;
    })(),
  }));
  const menus = document.querySelectorAll('[role="menu"], [role="menubar"], nav ul[role="list"]').length;
  return {
    url: location.href,
    title: document.title,
    hasDialog: !!modal,
    modal,
    hasMenu: menus > 0,
    interactiveCount,
    domNodeCount: document.querySelectorAll("*").length,
    brokenImages: Array.from(document.images).filter((im) => im.complete && im.naturalWidth === 0).length,
    overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth + 2,
    textLength: (document.body?.innerText || document.body?.textContent || "").replace(/\\s+/g, " ").trim().length,
    media: ["canvas", "video"].filter((tag) => document.querySelector(tag)),
    elements,
    forms: forms,
  };
})()
`;

export const DOM_FACTS_SCRIPT = COLLECTOR;

export async function collectDomFacts(page: import("playwright").Page): Promise<DomFacts> {
  const facts = (await page.evaluate(COLLECTOR)) as DomFacts;
  return facts;
}
