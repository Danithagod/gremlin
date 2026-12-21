/**
 * Design measurement: facts about the rendered screen, read from computed styles and layout,
 * never from a model's impression. Runs inside the page. Each fact says what was measured,
 * what the rest of the screen (or the project's tokens) uses instead, and where it is.
 *
 * Conservative on purpose: a fact is raised only when the screen has a clear majority or the
 * tokens say otherwise, so "different" means "inconsistent", not "not to my taste".
 */

export interface MeasureInput {
  tokens: { fonts: string[]; colors: string[]; spacing: number[]; radii: number[] } | null;
}

export interface RawDesign {
  url: string;
  viewport: { width: number; height: number };
  pageHeight: number;
  webFonts: string[];
  /** One element per declared font stack, marked with data-gremlin-font-probe for CDP */
  fontProbes: { probe: string; stack: string; first: string; count: number; box: { x: number; y: number; w: number; h: number }; sample: string; selector: string }[];
  system: {
    sizes: { px: number; count: number }[];
    colors: { hex: string; count: number }[];
    radii: { px: number; count: number }[];
    spacingGrid: number | null;
  };
  facts: {
    kind: string; message: string; value: string; expected: string; basis: "tokens" | "page";
    selector: string; sample: string; boxes: { x: number; y: number; w: number; h: number }[]; count: number;
    /** data-gremlin-contrast value of the element to check on screen (contrast candidates) */
    mark?: string;
    /** Contrast: the text colour as the CSS sets it (before opacity) and the background behind it */
    css?: { fg: string; bg: string };
  }[];
}

/** Elements that dev servers draw over the app. Duplicated inside measureDesign, which cannot see module scope. */
export const DEV_TOOLS_SELECTOR = "nextjs-portal, [data-nextjs-toast], [data-nextjs-dev-tools-button], #__next-build-watcher, vite-error-overlay, #webpack-dev-server-client-overlay";

/** Runs in the page (serialised by page.evaluate): no imports, no outer variables. */
export function measureDesign(input: MeasureInput): RawDesign {
  const DEV_TOOLS = "nextjs-portal, [data-nextjs-toast], [data-nextjs-dev-tools-button], #__next-build-watcher, vite-error-overlay, #webpack-dev-server-client-overlay";
  const GENERIC = ["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-sans-serif", "ui-serif", "ui-monospace", "ui-rounded", "-apple-system", "blinkmacsystemfont", "emoji", "math", "fangsong"];
  const norm = (f: string) => f.trim().replace(/^["']|["']$/g, "").toLowerCase();
  const firstFamily = (stack: string) => norm(stack.split(",")[0] ?? "");
  const px = (v: string) => (v.endsWith("px") ? Number.parseFloat(v) : Number.NaN);
  const sx = window.scrollX;
  const sy = window.scrollY;
  const boxOf = (el: Element) => {
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + sx), y: Math.round(r.top + sy), w: Math.round(r.width), h: Math.round(r.height) };
  };
  const selectorOf = (el: Element): string => {
    if (el.id && /^[A-Za-z][\w-]*$/.test(el.id)) return `#${el.id}`;
    const tag = el.tagName.toLowerCase();
    const cls = Array.from(el.classList).filter((c) => /^[A-Za-z][\w-]*$/.test(c)).slice(0, 2);
    const base = cls.length ? `${tag}.${cls.join(".")}` : tag;
    const parent = el.parentElement;
    if (!parent || parent === document.body) return base;
    const pid = parent.id && /^[A-Za-z][\w-]*$/.test(parent.id) ? `#${parent.id}` : parent.tagName.toLowerCase() + (parent.classList[0] && /^[A-Za-z][\w-]*$/.test(parent.classList[0]) ? `.${parent.classList[0]}` : "");
    return `${pid} > ${base}`;
  };
  const textOf = (el: Element) => (el as HTMLElement).innerText?.replace(/\s+/g, " ").trim().slice(0, 60) ?? "";
  const hex = (c: string): string | null => {
    const m = c.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
    if (!m) return null;
    if (m[4] !== undefined && Number(m[4]) < 0.99) return null;
    return "#" + [m[1], m[2], m[3]].map((v) => Math.round(Number(v)).toString(16).padStart(2, "0")).join("");
  };
  const rgb = (h: string) => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16));
  const dist = (a: string, b: string) => {
    const [r1, g1, b1] = rgb(a);
    const [r2, g2, b2] = rgb(b);
    return Math.sqrt((r1! - r2!) ** 2 + (g1! - g2!) ** 2 + (b1! - b2!) ** 2);
  };
  const lum = (h: string) => {
    const [r, g, b] = rgb(h).map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: string, b: string) => {
    const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (l1! + 0.05) / (l2! + 0.05);
  };

  const visible = (el: Element, cs: CSSStyleDeclaration) => {
    if (cs.display === "none" || cs.visibility !== "visible" || Number(cs.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const inCode = (el: Element) => Boolean(el.closest("pre, code, kbd, samp, svg"));
  const hasOwnText = (el: Element) => Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent ?? "").trim().length > 0);

  document.querySelectorAll("[data-gremlin-contrast]").forEach((el) => el.removeAttribute("data-gremlin-contrast"));
  const all = Array.from(document.body?.querySelectorAll("*") ?? []).slice(0, 4000);
  const els: { el: Element; cs: CSSStyleDeclaration }[] = [];
  for (const el of all) {
    // Gremlin's own overlay, and framework devtools on a dev server, are not the app's design.
    if (el.closest("[data-gremlin-overlay], .tsqd-parent-container, .ReactQueryDevtools")) continue;
    // Dev-server tools (Next's indicator and error overlay, Vite's overlay) are not the app.
    if (el.closest(DEV_TOOLS)) continue;
    const cs = getComputedStyle(el);
    if (visible(el, cs)) els.push({ el, cs });
  }
  const texts = els.filter(({ el }) => hasOwnText(el) && !inCode(el));

  type Fact = RawDesign["facts"][number];
  const facts: Fact[] = [];
  const add = (f: Fact) => facts.push(f);
  const tally = <K>(items: K[]) => {
    const m = new Map<K, number>();
    for (const k of items) m.set(k, (m.get(k) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };

  // Fonts: one probe per declared stack (the rendered face is read through CDP afterwards).
  const webFonts = new Set<string>();
  try {
    document.fonts.forEach((f) => webFonts.add(norm(f.family)));
  } catch {
    /* no FontFaceSet */
  }
  const stacks = new Map<string, Element[]>();
  for (const { el, cs } of texts) {
    const list = stacks.get(cs.fontFamily) ?? [];
    list.push(el);
    stacks.set(cs.fontFamily, list);
  }
  const fontProbes: RawDesign["fontProbes"] = [];
  let probe = 0;
  for (const [stack, list] of [...stacks.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 12)) {
    const el = list[0]!;
    const id = String(++probe);
    el.setAttribute("data-gremlin-font-probe", id);
    fontProbes.push({ probe: id, stack, first: firstFamily(stack), count: list.length, box: boxOf(el), sample: textOf(el), selector: selectorOf(el) });
  }
  // A text font other than the tokens' fonts, or a stray family on a screen with a clear majority.
  const tokenFonts = (input.tokens?.fonts ?? []).map(norm);
  const totalText = texts.length || 1;
  const families = tally(texts.map(({ cs }) => firstFamily(cs.fontFamily)));
  const dominant = families[0];
  for (const [family, count] of families) {
    const list = texts.filter(({ cs }) => firstFamily(cs.fontFamily) === family).map(({ el }) => el);
    if (tokenFonts.length) {
      if (tokenFonts.includes(family) || GENERIC.includes(family)) continue;
      add({ kind: "font-outlier", message: `${count} text element(s) use "${family}", which is not one of the project's fonts (${tokenFonts.join(", ")})`, value: family, expected: tokenFonts.join(", "), basis: "tokens", selector: selectorOf(list[0]!), sample: textOf(list[0]!), boxes: list.slice(0, 3).map(boxOf), count });
    } else if (dominant && family !== dominant[0] && dominant[1] / totalText >= 0.6 && count / totalText <= 0.05) {
      add({ kind: "font-outlier", message: `${count} text element(s) use "${family}" while ${dominant[1]} of ${totalText} use "${dominant[0]}"`, value: family, expected: dominant[0], basis: "page", selector: selectorOf(list[0]!), sample: textOf(list[0]!), boxes: list.slice(0, 3).map(boxOf), count });
    }
  }

  // Type scale: a size used once or twice, 1 px from a size the screen uses a lot.
  const sizes = tally(texts.map(({ cs }) => Math.round(px(cs.fontSize) * 10) / 10).filter((v) => Number.isFinite(v)));
  for (const [size, count] of sizes) {
    if (count > 2) continue;
    const near = sizes.find(([s, c]) => s !== size && c >= 5 && Math.abs(s - size) <= 1);
    if (!near) continue;
    const list = texts.filter(({ cs }) => Math.round(px(cs.fontSize) * 10) / 10 === size).map(({ el }) => el);
    add({ kind: "type-scale", message: `Text at ${size}px appears ${count} time(s); ${near[1]} similar elements use ${near[0]}px`, value: `${size}px`, expected: `${near[0]}px`, basis: "page", selector: selectorOf(list[0]!), sample: textOf(list[0]!), boxes: list.slice(0, 3).map(boxOf), count });
  }

  // Colours: text and solid backgrounds.
  const colorUses: { hex: string; el: Element }[] = [];
  for (const { el, cs } of els) {
    if (inCode(el)) continue;
    const t = hasOwnText(el) ? hex(cs.color) : null;
    if (t) colorUses.push({ hex: t, el });
    const b = hex(cs.backgroundColor);
    if (b && cs.backgroundImage === "none") colorUses.push({ hex: b, el });
  }
  const colors = tally(colorUses.map((c) => c.hex));
  const tokenColors = (input.tokens?.colors ?? []).map((c) => c.toLowerCase()).filter((c) => /^#[0-9a-f]{6}$/.test(c));
  for (const [color, count] of colors) {
    const list = colorUses.filter((c) => c.hex === color).map((c) => c.el);
    if (tokenColors.length) {
      if (["#ffffff", "#000000"].includes(color) || tokenColors.some((t) => dist(t, color) < 10)) continue;
      const nearest = tokenColors.slice().sort((a, b) => dist(a, color) - dist(b, color))[0]!;
      if (count > 6) continue;
      add({ kind: "color-outlier", message: `${color} is used on ${count} element(s) and is not in the project's palette (nearest token ${nearest})`, value: color, expected: nearest, basis: "tokens", selector: selectorOf(list[0]!), sample: textOf(list[0]!), boxes: list.slice(0, 3).map(boxOf), count });
    } else if (count <= 2) {
      const near = colors.find(([c, n]) => c !== color && n >= 8 && dist(c, color) > 0 && dist(c, color) < 22);
      if (near) add({ kind: "color-outlier", message: `${color} is used on ${count} element(s); it is almost, but not exactly, ${near[0]} (used on ${near[1]})`, value: color, expected: near[0], basis: "page", selector: selectorOf(list[0]!), sample: textOf(list[0]!), boxes: list.slice(0, 3).map(boxOf), count });
    }
  }

  // Corner radii.
  // A circle or a pill (radius at least half the short side) is a shape, not a corner radius.
  const radiusUses = els
    .map(({ el, cs }) => ({ el, r: px(cs.borderTopLeftRadius) }))
    .filter((u) => {
      if (!(u.r > 0 && u.r < 100)) return false;
      const b = u.el.getBoundingClientRect();
      return u.r < Math.min(b.width, b.height) / 2 - 0.5;
    });
  const radii = tally(radiusUses.map((u) => Math.round(u.r)));
  const tokenRadii = input.tokens?.radii ?? [];
  for (const [r, count] of radii) {
    const list = radiusUses.filter((u) => Math.round(u.r) === r).map((u) => u.el);
    if (tokenRadii.length) {
      if (tokenRadii.some((t) => Math.abs(t - r) < 0.5) || r >= 999) continue;
      add({ kind: "radius-outlier", message: `${count} element(s) have a ${r}px corner radius; the project's radii are ${tokenRadii.join(", ")}px`, value: `${r}px`, expected: `${tokenRadii.join(", ")}px`, basis: "tokens", selector: selectorOf(list[0]!), sample: textOf(list[0]!), boxes: list.slice(0, 3).map(boxOf), count });
    } else if (count <= 2) {
      const near = radii.find(([v, n]) => v !== r && n >= 5 && Math.abs(v - r) <= 3);
      if (near) add({ kind: "radius-outlier", message: `${count} element(s) have a ${r}px radius; ${near[1]} elements use ${near[0]}px`, value: `${r}px`, expected: `${near[0]}px`, basis: "page", selector: selectorOf(list[0]!), sample: textOf(list[0]!), boxes: list.slice(0, 3).map(boxOf), count });
    }
  }

  // Spacing: padding, margin and gaps on a grid.
  const props = ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "marginTop", "marginBottom", "rowGap", "columnGap"] as const;
  const spaceUses: { v: number; el: Element; prop: string }[] = [];
  for (const { el, cs } of els) {
    for (const p of props) {
      const v = px(cs[p]);
      if (Number.isFinite(v) && v > 2 && Number.isInteger(v)) spaceUses.push({ v, el, prop: p });
    }
  }
  const onGrid = (g: number) => spaceUses.filter((u) => u.v % g === 0).length / Math.max(spaceUses.length, 1);
  const tokenSpacing = input.tokens?.spacing ?? [];
  const grid = spaceUses.length >= 20 ? (onGrid(8) >= 0.9 ? 8 : onGrid(4) >= 0.9 ? 4 : null) : null;
  if (tokenSpacing.length || grid) {
    const off = tally(spaceUses.filter((u) => (tokenSpacing.length ? !tokenSpacing.some((t) => Math.abs(t - u.v) < 0.5) : u.v % grid! !== 0)).map((u) => u.v));
    for (const [v] of off) {
      const list = spaceUses.filter((u) => u.v === v);
      const count = new Set(list.map((u) => u.el)).size;
      if (count > 3) continue;
      add({
        kind: "spacing-off-grid",
        message: tokenSpacing.length
          ? `${v}px ${list[0]!.prop} on ${count} element(s) is not one of the project's spacing values`
          : `${v}px ${list[0]!.prop} on ${count} element(s) is off the ${grid}px grid that ${Math.round(onGrid(grid!) * 100)}% of the spacing follows`,
        value: `${v}px`, expected: tokenSpacing.length ? `${tokenSpacing.join(", ")}px` : `a multiple of ${grid}px`, basis: tokenSpacing.length ? "tokens" : "page",
        selector: selectorOf(list[0]!.el), sample: textOf(list[0]!.el), boxes: list.slice(0, 3).map((u) => boxOf(u.el)), count,
      });
    }
  }

  // Alignment: block children of one parent whose left edges miss the shared edge by 1-3 px.
  const seenParents = new Set<Element>();
  for (const { el } of els) {
    const parent = el.parentElement;
    if (!parent || seenParents.has(parent)) continue;
    seenParents.add(parent);
    const kids = Array.from(parent.children).filter((k) => {
      const cs = getComputedStyle(k);
      const r = k.getBoundingClientRect();
      return visible(k, cs) && r.width > 20 && cs.position === "static" && /block|flex|grid|table/.test(cs.display);
    });
    if (kids.length < 3) continue;
    const lefts = tally(kids.map((k) => Math.round(k.getBoundingClientRect().left)));
    const [mode, n] = lefts[0]!;
    if (n < 3) continue;
    for (const k of kids) {
      const d = Math.round(k.getBoundingClientRect().left) - mode;
      if (Math.abs(d) >= 1 && Math.abs(d) <= 3) {
        add({ kind: "misaligned", message: `Left edge is ${Math.abs(d)}px ${d > 0 ? "right" : "left"} of the ${n} siblings it lines up with`, value: `${d > 0 ? "+" : ""}${d}px`, expected: "0px", basis: "page", selector: selectorOf(k), sample: textOf(k), boxes: [boxOf(k)], count: 1 });
      }
    }
  }

  // Clipped text: content wider or taller than a box that hides overflow, without an ellipsis.
  for (const { el, cs } of texts) {
    const h = el as HTMLElement;
    const hides = /hidden|clip/.test(cs.overflowX) || /hidden|clip/.test(cs.overflow);
    if (!hides) continue;
    const wide = h.scrollWidth > h.clientWidth + 1 && cs.textOverflow !== "ellipsis";
    const tall = h.scrollHeight > h.clientHeight + 2 && !/-webkit-box/.test(cs.display);
    if (wide || tall) {
      add({ kind: "clipped-text", message: `Text is cut off ${wide ? `sideways (${h.scrollWidth}px of text in ${h.clientWidth}px)` : `at the bottom (${h.scrollHeight}px of text in ${h.clientHeight}px)`} with no ellipsis`, value: `${wide ? h.scrollWidth : h.scrollHeight}px`, expected: `${wide ? h.clientWidth : h.clientHeight}px`, basis: "page", selector: selectorOf(el), sample: textOf(el), boxes: [boxOf(el)], count: 1 });
    }
  }

  // Contrast: text against the first solid background behind it. Text over a background image
  // or gradient has no colour to compare here; it becomes a candidate for the pixel check.
  // WCAG 1.4.3 exempts text in an inactive control and pure decoration: a disabled control (or
  // one in a disabled fieldset) and text hidden from assistive technology are not measured.
  const exempt = (el: Element) => !!el.closest(':disabled, [aria-disabled="true"], [aria-hidden="true"], [inert]');
  const pairs = new Map<string, { els: Element[]; ratio: number; need: number; fg: string; bg: string; cssFg?: string }>();
  const opacityOf = (el: Element) => {
    let o = 1;
    for (let n: Element | null = el; n; n = n.parentElement) o *= Number(getComputedStyle(n).opacity);
    return o;
  };
  for (const { el, cs } of texts) {
    if (exempt(el)) continue;
    const m = cs.color.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
    if (!m) continue;
    const alpha = (m[4] === undefined ? 1 : Number(m[4])) * opacityOf(el);
    if (alpha < 0.1) continue;
    let bg: string | null = null;
    let image: Element | null = null;
    for (let n: Element | null = el; n; n = n.parentElement) {
      const ncs = getComputedStyle(n);
      if (ncs.backgroundImage !== "none") {
        image = n;
        break;
      }
      bg = hex(ncs.backgroundColor);
      if (bg) break;
    }
    if (image) {
      const size = px(cs.fontSize);
      const need = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700) ? 3 : 4.5;
      const key = `${cs.color}|over:${selectorOf(image)}`;
      const p = pairs.get(key) ?? { els: [], ratio: Number.NaN, need, fg: hex(cs.color) ?? cs.color, bg: "an image or gradient" };
      p.els.push(el);
      pairs.set(key, p);
      continue;
    }
    bg ??= "#ffffff";
    // Translucent text (rgba, or an opacity on it or a parent) is drawn blended into the background.
    const back = rgb(bg);
    const fg = "#" + [m[1], m[2], m[3]].map((v, i) => Math.round(Number(v) * alpha + back[i]! * (1 - alpha)).toString(16).padStart(2, "0")).join("");
    const size = px(cs.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
    const need = large ? 3 : 4.5;
    const ratio = contrast(fg, bg);
    if (ratio >= need) continue;
    const key = `${fg}|${bg}`;
    const cssFg = "#" + [m[1], m[2], m[3]].map((v) => Math.round(Number(v)).toString(16).padStart(2, "0")).join("");
    const p = pairs.get(key) ?? { els: [], ratio, need, fg, bg, cssFg };
    p.els.push(el);
    pairs.set(key, p);
  }
  // These are candidates: the colours behind text are read from the screenshot afterwards
  // (contrastFromPixels), since a fill drawn by another layer is not a parent's background.
  // Failing pairs first, then text over images; at most 16 are shot.
  let mark = 0;
  for (const p of [...pairs.values()].sort((a, b) => Number(Number.isNaN(a.ratio)) - Number(Number.isNaN(b.ratio))).slice(0, 16)) {
    p.els[0]!.setAttribute("data-gremlin-contrast", String(++mark));
    add({ kind: "contrast", mark: String(mark), message: `${p.fg} text on ${p.bg} has contrast ${p.ratio.toFixed(2)}:1; it needs ${p.need}:1 (WCAG AA)`, value: `${p.ratio.toFixed(2)}:1`, expected: `${p.need}:1`, basis: "page", selector: selectorOf(p.els[0]!), sample: textOf(p.els[0]!), boxes: p.els.slice(0, 3).map(boxOf), count: p.els.length, ...(p.cssFg && /^#[0-9a-f]{6}$/.test(p.bg) ? { css: { fg: p.cssFg, bg: p.bg } } : {}) });
  }

  // Content cut off by the window: text or a control that runs past the left or right edge while
  // still partly on screen, with no scrolling box between it and the page to reach the rest by.
  // Under a box that clips (overflow hidden), only what is wider than the window or spills past
  // both edges counts: a carousel's next card peeking in at one edge is meant to.
  const vw = document.documentElement.clientWidth;
  const offscreen: Element[] = [];
  let lo = 0, hi = vw;
  for (const { el } of els) {
    const control = el.matches("a[href], button, input, select, textarea, [role='button'], [role='link']");
    if (!control && !(hasOwnText(el) && !inCode(el))) continue;
    if (el.closest("[aria-hidden='true'], [inert]")) continue;
    const r = el.getBoundingClientRect();
    if (r.right <= 0 || r.left >= vw || (r.left >= -2 && r.right <= vw + 2)) continue;
    let reachable = false;
    let clipped = false;
    for (let n = el.parentElement; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      const ncs = getComputedStyle(n);
      if (ncs.position === "fixed" || ncs.overflowX === "auto" || ncs.overflowX === "scroll") { reachable = true; break; }
      if (ncs.overflowX !== "visible") clipped = true;
    }
    if (reachable) continue;
    if (clipped && !(r.width > vw + 2 || (r.left < -2 && r.right > vw + 2))) continue;
    // Only the outermost: a heading's text and the heading are one problem.
    if (offscreen.some((o) => o.contains(el))) continue;
    offscreen.push(el);
    lo = Math.min(lo, Math.round(r.left));
    hi = Math.max(hi, Math.round(r.right));
  }
  if (offscreen.length) {
    add({ kind: "offscreen", message: `${offscreen.length} element(s) run past the edge of the ${vw}px window and are cut off (content spans ${lo}px to ${hi}px)`, value: `${lo}..${hi}px`, expected: `0..${vw}px`, basis: "page", selector: selectorOf(offscreen[0]!), sample: textOf(offscreen[0]!), boxes: offscreen.slice(0, 3).map(boxOf), count: offscreen.length });
  }

  // Stretched images.
  for (const { el, cs } of els) {
    if (el.tagName !== "IMG") continue;
    const img = el as HTMLImageElement;
    if (!img.naturalWidth || !img.naturalHeight || cs.objectFit !== "fill") continue;
    const r = img.getBoundingClientRect();
    const ratio = r.width / r.height / (img.naturalWidth / img.naturalHeight);
    if (Math.abs(ratio - 1) > 0.05) {
      add({ kind: "image-distorted", message: `Image is stretched: shown at ${Math.round(r.width)}×${Math.round(r.height)}, its own shape is ${img.naturalWidth}×${img.naturalHeight} (${Math.round(Math.abs(ratio - 1) * 100)}% off)`, value: `${Math.round(r.width)}×${Math.round(r.height)}`, expected: `${img.naturalWidth}:${img.naturalHeight}`, basis: "page", selector: selectorOf(el), sample: img.alt.slice(0, 60), boxes: [boxOf(el)], count: 1 });
    }
  }

  // Broken images: loaded, with nothing to draw.
  for (const { el } of els) {
    if (el.tagName !== "IMG") continue;
    const img = el as HTMLImageElement;
    if (img.complete && img.naturalWidth === 0 && img.getAttribute("src")) {
      add({ kind: "image-broken", message: `Image did not load (${(img.getAttribute("src") ?? "").slice(0, 80)}); the browser shows its broken-image placeholder`, value: "not loaded", expected: "an image", basis: "page", selector: selectorOf(el), sample: img.alt.slice(0, 60), boxes: [boxOf(el)], count: 1 });
    }
  }

  // Text that runs out of its own box (visible overflow): a long word or a fixed width too small.
  for (const { el, cs } of texts) {
    if (!/block|flex|grid|list-item|table-cell/.test(cs.display) || /hidden|clip|auto|scroll/.test(cs.overflowX)) continue;
    const h = el as HTMLElement;
    if (h.clientWidth > 0 && h.scrollWidth > h.clientWidth + 2) {
      add({ kind: "text-spill", message: `Text runs ${h.scrollWidth - h.clientWidth}px past its box (${h.scrollWidth}px of text in ${h.clientWidth}px) instead of wrapping`, value: `${h.scrollWidth}px`, expected: `${h.clientWidth}px`, basis: "page", selector: selectorOf(el), sample: textOf(el), boxes: [boxOf(el)], count: 1 });
    }
  }

  // Controls side by side with almost the same height.
  const controls = els.filter(({ el }) => el.matches("button, input:not([type=checkbox]):not([type=radio]), select, a[role=button], [role=button]"));
  const rows = new Map<string, Element[]>();
  const containerIds = new Map<Element, number>();
  for (const { el } of controls) {
    const r = el.getBoundingClientRect();
    const box = el.parentElement?.closest("form, div, section, nav, header, footer, li, td") ?? el.parentElement ?? document.body;
    if (!containerIds.has(box)) containerIds.set(box, containerIds.size);
    const key = `${containerIds.get(box)}|${Math.round(r.top / 6)}`;
    const list = rows.get(key) ?? [];
    list.push(el);
    rows.set(key, list);
  }
  for (const list of rows.values()) {
    if (list.length < 2) continue;
    const hs = list.map((e) => Math.round(e.getBoundingClientRect().height));
    const max = Math.max(...hs);
    const min = Math.min(...hs);
    if (max - min >= 1 && max - min <= 6) {
      const short = list[hs.indexOf(min)]!;
      add({ kind: "height-mismatch", message: `Controls in one row are ${min}px and ${max}px tall`, value: `${min}px`, expected: `${max}px`, basis: "page", selector: selectorOf(short), sample: textOf(short), boxes: list.slice(0, 3).map(boxOf), count: list.length });
    }
  }

  return {
    url: location.href,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    pageHeight: document.documentElement.scrollHeight,
    webFonts: [...webFonts],
    fontProbes,
    system: {
      sizes: sizes.slice(0, 10).map(([s, count]) => ({ px: s, count })),
      colors: colors.slice(0, 12).map(([h, count]) => ({ hex: h, count })),
      radii: radii.slice(0, 8).map(([r, count]) => ({ px: r, count })),
      spacingGrid: grid,
    },
    facts: facts.slice(0, 80),
  };
}

/** Wait until fonts are loaded and nothing is animating (up to a limit), so two measurements agree. */
export function settleForDesign(limitMs: number): Promise<boolean> {
  const until = Date.now() + limitMs;
  return document.fonts.ready.then(async () => {
    while (Date.now() < until) {
      const running = document.getAnimations().filter((a) => a.playState === "running" && !(a.effect?.getComputedTiming().iterations === Infinity));
      if (!running.length) return true;
      await new Promise((r) => setTimeout(r, 100));
    }
    return false;
  });
}

/** Draw outlines and a label over the given boxes, for an evidence crop. Removed by clearOverlay. */
export function drawOverlay(input: { boxes: { x: number; y: number; w: number; h: number }[]; label: string }): void {
  const layer = document.createElement("div");
  layer.setAttribute("data-gremlin-overlay", "");
  layer.style.cssText = "position:absolute;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none";
  input.boxes.forEach((b, i) => {
    const o = document.createElement("div");
    o.style.cssText = `position:absolute;left:${b.x - 3}px;top:${b.y - 3}px;width:${b.w + 6}px;height:${b.h + 6}px;border:2px solid #e5484d;border-radius:4px;box-shadow:0 0 0 2px rgba(255,255,255,.8)`;
    layer.appendChild(o);
    if (i === 0) {
      const tag = document.createElement("div");
      tag.textContent = input.label;
      tag.style.cssText = `position:absolute;left:${b.x - 3}px;top:${Math.max(0, b.y - 26)}px;background:#e5484d;color:#fff;font:600 12px/1.2 system-ui,sans-serif;padding:4px 7px;border-radius:4px;white-space:nowrap;max-width:520px;overflow:hidden;text-overflow:ellipsis`;
      layer.appendChild(tag);
    }
  });
  document.body.appendChild(layer);
}

export function clearOverlay(): void {
  for (const el of Array.from(document.querySelectorAll("[data-gremlin-overlay]"))) el.remove();
}
