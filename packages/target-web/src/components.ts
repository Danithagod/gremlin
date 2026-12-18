/**
 * The learned design system (PRD §15.6): read the style of every component on the current
 * screen, rounded so that components that look the same compare equal. Code only; the engine
 * groups the samples across screens and asks the model only about near-duplicates.
 */

import type { ComponentSamples } from "@gremlin/core";

/** Runs in the page (serialised by page.evaluate): no imports, no outer variables. */
export function sampleComponents(): ComponentSamples {
  const DEV_TOOLS = "nextjs-portal, [data-nextjs-toast], [data-nextjs-dev-tools-button], #__next-build-watcher, vite-error-overlay, #webpack-dev-server-client-overlay";
  const sx = window.scrollX;
  const sy = window.scrollY;
  const hex = (c: string): string | null => {
    const m = c.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
    if (!m) return null;
    if (m[4] !== undefined && Number(m[4]) < 0.5) return null;
    return "#" + [m[1], m[2], m[3]].map((v) => Math.round(Number(v)).toString(16).padStart(2, "0")).join("");
  };
  const px = (v: string) => {
    const n = Number.parseFloat(v);
    return Number.isFinite(n) ? n : 0;
  };
  const selectorOf = (el: Element): string => {
    if (el.id && /^[A-Za-z][\w-]*$/.test(el.id)) return `#${el.id}`;
    const tag = el.tagName.toLowerCase();
    const cls = Array.from(el.classList).filter((c) => /^[A-Za-z][\w-]*$/.test(c)).slice(0, 2);
    return cls.length ? `${tag}.${cls.join(".")}` : tag;
  };
  const textOf = (el: Element) =>
    ((el as HTMLElement).innerText || (el as HTMLInputElement).value || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "")
      .replace(/\s+/g, " ").trim().slice(0, 40);
  const visible = (el: Element, cs: CSSStyleDeclaration) => {
    if (cs.display === "none" || cs.visibility !== "visible" || Number(cs.opacity) < 0.1) return false;
    const r = el.getBoundingClientRect();
    return r.width >= 4 && r.height >= 4;
  };
  /** A background that is painted (not transparent), or "none". */
  const fill = (cs: CSSStyleDeclaration) => hex(cs.backgroundColor) ?? (cs.backgroundImage && cs.backgroundImage !== "none" ? "gradient" : "none");
  const borderOf = (cs: CSSStyleDeclaration) => {
    const w = Math.round(px(cs.borderTopWidth));
    const c = hex(cs.borderTopColor);
    return w > 0 && cs.borderTopStyle !== "none" && c ? `${w}px ${c}` : "none";
  };
  /** The colour behind an element, from its nearest painted ancestor. */
  const behind = (el: Element) => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const c = hex(getComputedStyle(p).backgroundColor);
      if (c) return c;
    }
    return "#ffffff";
  };

  type Kind = ComponentSamples["components"][number]["kind"];
  const out: ComponentSamples["components"] = [];
  const seen = new Set<Element>();
  const add = (el: Element, kind: Kind) => {
    if (seen.has(el) || out.length >= 300) return;
    if (el.closest("[data-gremlin-overlay]") || el.closest(DEV_TOOLS)) return;
    const cs = getComputedStyle(el);
    if (!visible(el, cs)) return;
    seen.add(el);
    const r = el.getBoundingClientRect();
    out.push({
      kind,
      text: textOf(el),
      selector: selectorOf(el),
      box: { x: Math.round(r.left + sx), y: Math.round(r.top + sy), w: Math.round(r.width), h: Math.round(r.height) },
      style: {
        bg: fill(cs),
        fg: hex(cs.color) ?? "none",
        border: borderOf(cs),
        font: (cs.fontFamily.split(",")[0] ?? "").trim().replace(/^["']|["']$/g, "").toLowerCase(),
        size: Math.round(px(cs.fontSize)),
        weight: Math.round(Number(cs.fontWeight) / 100) * 100 || 400,
        radius: Math.round(px(cs.borderTopLeftRadius)),
        // Headings and links wrap with their text: their height says nothing about the style.
        height: kind === "button" || kind === "input" || kind === "select" || kind === "badge" ? Math.round(r.height) : 0,
        padX: kind === "link" || kind.startsWith("h") ? 0 : Math.round((px(cs.paddingLeft) + px(cs.paddingRight)) / 2),
      },
    });
  };

  const root = document.body;
  if (!root) return { url: location.href, viewport: { width: innerWidth, height: innerHeight }, components: [] };
  root.querySelectorAll("button, [role=button], input[type=submit], input[type=button], input[type=reset]").forEach((el) => add(el, "button"));
  root.querySelectorAll("a[href]").forEach((el) => {
    const cs = getComputedStyle(el);
    // A link drawn as a button (filled or outlined, with padding) is a button.
    const painted = (fill(cs) !== "none" && fill(cs) !== behind(el)) || borderOf(cs) !== "none";
    if (painted && px(cs.paddingLeft) >= 6) add(el, "button");
    else if (el.closest("p, li, td, dd, figcaption") && !el.closest("nav, header, footer")) add(el, "link");
  });
  root.querySelectorAll("input:not([type]), input[type=text], input[type=email], input[type=number], input[type=search], input[type=password], input[type=tel], input[type=url], textarea")
    .forEach((el) => add(el, "input"));
  root.querySelectorAll("select, [role=combobox]").forEach((el) => add(el, "select"));
  root.querySelectorAll("h1, h2, h3").forEach((el) => add(el, el.tagName.toLowerCase() as Kind));
  // Badges: short text on its own small painted pill, not a control.
  root.querySelectorAll("span, small, strong, div, p").forEach((el) => {
    if (out.length >= 300 || el.children.length > 1) return;
    const text = (el as HTMLElement).innerText?.trim() ?? "";
    if (!text || text.length > 24 || el.closest("button, a, [role=button], label")) return;
    const cs = getComputedStyle(el);
    if (!/inline/.test(cs.display)) return;
    const bg = fill(cs);
    const r = el.getBoundingClientRect();
    if (bg === "none" || bg === behind(el) || r.height > 32 || px(cs.borderTopLeftRadius) < 2) return;
    add(el, "badge");
  });
  return { url: location.href, viewport: { width: innerWidth, height: innerHeight }, components: out };
}
