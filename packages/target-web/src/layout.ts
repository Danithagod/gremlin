/** Runs in Chromium. Keep all dependencies local for reuse in standalone reproductions. */
export function inspectLayout(): { clipped: string[]; overlaps: string[]; small: string[] } {
  const clipped: string[] = [];
  const overlaps: string[] = [];
  const small: string[] = [];
  const root = document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]') ?? document.body;
  if (!root) return { clipped, overlaps, small };
  const controls: { el: Element; rect: DOMRect; name: string }[] = [];
  // With a full-window layer open (a panel over a backdrop), the page behind it is out of
  // reach wherever it lies; comparing it with the panel's controls would report the panel.
  let layer: Element | null = null;
  for (let n = document.elementFromPoint(innerWidth / 2, innerHeight / 2); n && n !== document.body; n = n.parentElement) {
    if (getComputedStyle(n).position !== "fixed") continue;
    const r = n.getBoundingClientRect();
    if (r.width >= innerWidth * 0.9 && r.height >= innerHeight * 0.9) layer = n;
  }
  const underLayer = (el: Element) => !!layer && !layer.contains(el);
  const selector = 'a[href],button,input,textarea,select,summary,[role="button"],[role="link"],[role="tab"],[role="switch"]';
  for (const el of Array.from(root.querySelectorAll('*')).slice(0, 3000)) {
    // Framework devtools on a dev server are not the app's layout.
    if (el.closest(".tsqd-parent-container, .ReactQueryDevtools")) continue;
    const interactive = el.matches(selector);
    if (!interactive && !Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent?.trim())) continue;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    const style = getComputedStyle(el);
    if (style.visibility !== "visible" || style.opacity === "0") continue;
    const name = el.tagName.toLowerCase() + (el.id ? "#" + el.id : "");
    if (interactive && !el.matches(':disabled,[aria-disabled="true"]') && !underLayer(el)) {
      controls.push({ el, rect, name });
      if (innerWidth <= 768 && (rect.width < 24 || rect.height < 24) && small.length < 10) small.push(name);
    }
    if (el.matches("input,textarea,select") || style.textOverflow === "ellipsis" || style.webkitLineClamp !== "none") continue;
    const clipX = /^(hidden|clip)$/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1;
    const clipY = /^(hidden|clip)$/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1;
    if ((clipX || clipY) && clipped.length < 10) clipped.push(name);
  }
  // A button set inside a text field (search clear, "show password", "Check") is not an overlap
  // when the field keeps its text out of the way: the button lies over the field's padding.
  const textField = (el: Element) => el.matches("textarea") || (el.matches("input") && !/^(checkbox|radio|button|submit|reset|image|range|color|file)$/i.test((el as HTMLInputElement).type));
  const insetIn = (field: { el: Element; rect: DOMRect }, other: { rect: DOMRect }) => {
    if (!textField(field.el)) return false;
    const s = getComputedStyle(field.el);
    const px = (v: string) => parseFloat(v) || 0;
    const left = field.rect.left + px(s.borderLeftWidth) + px(s.paddingLeft);
    const right = field.rect.right - px(s.borderRightWidth) - px(s.paddingRight);
    const top = field.rect.top + px(s.borderTopWidth) + px(s.paddingTop);
    const bottom = field.rect.bottom - px(s.borderBottomWidth) - px(s.paddingBottom);
    const iw = Math.min(right, other.rect.right) - Math.max(left, other.rect.left);
    const ih = Math.min(bottom, other.rect.bottom) - Math.max(top, other.rect.top);
    return iw <= 2 || ih <= 2;
  };
  controls.sort((a,b) => a.rect.top - b.rect.top);
  for (let i = 0; i < controls.length && overlaps.length < 10; i++) {
    const a = controls[i]!;
    for (let j = i+1; j < controls.length && overlaps.length < 10; j++) {
      const b = controls[j]!;
      if (b.rect.top >= a.rect.bottom) break;
      const w = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
      if (w <= 0 || a.el.contains(b.el) || b.el.contains(a.el)) continue;
      if (insetIn(a, b) || insetIn(b, a)) continue;
      const h = Math.min(a.rect.bottom, b.rect.bottom) - b.rect.top;
      const smaller = Math.min(a.rect.width*a.rect.height, b.rect.width*b.rect.height);
      if (w*h > 0.25*smaller) overlaps.push(a.name+" / "+b.name);
    }
  }
  return { clipped, overlaps, small };
}
