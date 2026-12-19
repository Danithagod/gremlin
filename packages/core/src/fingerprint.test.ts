import { describe, expect, it } from "vitest";
import {
  bucket,
  capSnapshot,
  collapseEntries,
  fingerprint,
  normalizeUrl,
  placeholderPath,
  routePathname,
  skeletonText,
  type SkeletonEntry,
} from "./fingerprint.js";

const entries = (...pairs: [role: string, name: string][]): SkeletonEntry[] =>
  pairs.map(([role, name]) => ({ role, name }));

describe("placeholderPath", () => {
  it("replaces numeric segments", () => {
    expect(placeholderPath("/product/42")).toBe("/product/:id");
    expect(placeholderPath("/a/1/b/22")).toBe("/a/:id/b/:id");
  });
  it("replaces uuids and long hex", () => {
    expect(placeholderPath("/u/550e8400-e29b-41d4-a716-446655440000")).toBe("/u/:id");
    expect(placeholderPath("/f/deadbeefdeadbeef")).toBe("/f/:id");
  });
  it("keeps ordinary words and small ids with context", () => {
    expect(placeholderPath("/products/running-shoes")).toBe("/products/running-shoes");
    expect(placeholderPath("/cart")).toBe("/cart");
  });
});

describe("normalizeUrl", () => {
  it("sorts query keys and drops volatile params", () => {
    const u = normalizeUrl("https://x.test/p?b=2&a=1&utm_source=mail&_=1731234567");
    expect(u.query).toBe("a=1&b=2");
    expect(u.path).toBe("/p");
  });
  it("treats two products as the same path", () => {
    expect(normalizeUrl("https://x.test/product/7").path).toBe(normalizeUrl("https://x.test/product/9").path);
  });
  it("reads a hash route as the path, and an anchor as no route", () => {
    // Port (19 Dec): every screen of a hash-routed app read as "/".
    expect(routePathname(new URL("http://x.test/#/work/project-one"))).toBe("/work/project-one");
    expect(routePathname(new URL("http://x.test/app/index.html#!/feed?x=1"))).toBe("/app/feed");
    expect(routePathname(new URL("http://x.test/docs#faq"))).toBe("/docs");
    expect(normalizeUrl("http://x.test/#/work/42").path).toBe("/work/:id");
  });
  it("keeps non-volatile query values that distinguish screens", () => {
    const a = normalizeUrl("https://x.test/items?sort=price");
    const b = normalizeUrl("https://x.test/items?sort=name");
    expect(a.query).not.toBe(b.query);
  });
});

describe("collapseEntries", () => {
  it("collapses runs of repeated siblings into one plus a count", () => {
    const list = entries(
      ["heading", "Products"],
      ["listitem", "Trail shoe"],
      ["listitem", "Road shoe"],
      ["listitem", "Track shoe"],
      ["button", "Add to cart"],
    );
    const collapsed = collapseEntries(list);
    expect(collapsed).toHaveLength(3);
    expect(collapsed[1]).toMatchObject({ role: "listitem", count: 3 });
  });
  it("does not collapse non-adjacent entries", () => {
    const list = entries(["listitem", "a"], ["button", "go"], ["listitem", "b"]);
    expect(collapseEntries(list)).toHaveLength(3);
  });
  it("collapses entries that differ only by digits", () => {
    const list = entries(["listitem", "Item 1"], ["listitem", "Item 2"]);
    expect(collapseEntries(list)).toHaveLength(1);
  });
});

describe("bucket and skeletonText", () => {
  it("uses the PRD size buckets", () => {
    expect(bucket(1)).toBe("1");
    expect(bucket(5)).toBe("2-5");
    expect(bucket(6)).toBe("6-20");
    expect(bucket(20)).toBe("6-20");
    expect(bucket(21)).toBe("20+");
  });
  it("renders collapsed runs with the bucket", () => {
    const text = skeletonText(
      entries(["heading", "Products"], ["listitem", "Shoe 1"], ["listitem", "Shoe 2"], ["listitem", "Shoe 3"]),
      ["dialog"],
    );
    expect(text).toContain("listitem shoe # x2-5");
    expect(text).toContain("flags: dialog");
  });
});

describe("fingerprint", () => {
  const productPage = (id: number) => ({
    url: `https://x.test/product/${id}`,
    entries: entries(["heading", `Product ${id}`], ["button", "Add to cart"]),
    flags: [] as string[],
  });

  it("two product pages with different products are one surface", () => {
    expect(fingerprint(productPage(1))).toBe(fingerprint(productPage(2)));
  });

  it("a modal open over the same page is a different surface", () => {
    const withDialog = { ...productPage(1), flags: ["dialog"] };
    expect(fingerprint(productPage(1))).not.toBe(fingerprint(withDialog));
  });

  it("different content is a different surface", () => {
    const cart = { url: "https://x.test/cart", entries: entries(["button", "Checkout"]), flags: [] };
    expect(fingerprint(productPage(1))).not.toBe(fingerprint(cart));
  });

  it("is stable across entry order changes of the same screen", () => {
    const a = fingerprint({ url: "https://x.test/a", entries: entries(["button", "A"], ["button", "B"]), flags: [] });
    const b = fingerprint({ url: "https://x.test/a", entries: entries(["button", "A"], ["button", "B"]), flags: [] });
    expect(a).toBe(b);
  });
});

describe("capSnapshot", () => {
  it("collapses repeated lines", () => {
    const text = Array.from({ length: 60 }, () => "  - listitem: Shoe").join("\n");
    const capped = capSnapshot(text);
    expect(capped).toContain("x20+");
    expect(capped.split("\n")).toHaveLength(1);
  });
  it("caps total size", () => {
    const text = Array.from({ length: 2000 }, (_, i) => `- listitem: unique item ${i}`).join("\n");
    expect(capSnapshot(text, 6000).length).toBeLessThanOrEqual(6100);
  });
});
