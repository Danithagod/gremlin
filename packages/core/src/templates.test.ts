import { describe, expect, it } from "vitest";
import { PathTemplates, snapshotUrls } from "./templates.js";
import { pathMatches } from "./spec.js";
import { fingerprint } from "./fingerprint.js";

describe("URL templates", () => {
  it("groups three or more sibling paths into a template, never root-level pages", () => {
    const t = new PathTemplates();
    for (const p of ["/recipes/soup", "/recipes/bread", "/cart", "/about", "/help"]) t.observe(p);
    expect(t.list()).toEqual([]);
    t.observe("http://app.test/recipes/salad?x=1");
    expect(t.list()).toEqual(["/recipes/:slug"]);
    expect(t.templateOf("http://app.test/recipes/pie")).toBe("/recipes/:slug");
    expect(t.templateOf("/recipes/pie/reviews")).toBe("/recipes/pie/reviews");
    expect(t.templateOf("/orders/123")).toBe("/orders/:id");
    expect(t.isTemplated("/cart")).toBe(false);
  });

  it("reads link targets from an ARIA snapshot", () => {
    expect(snapshotUrls('- link "Soup":\n  - /url: /recipes/soup\n- link "Bread":\n    - /url: /recipes/bread')).toEqual(["/recipes/soup", "/recipes/bread"]);
  });

  it("matches scopes with wildcard segments", () => {
    expect(pathMatches("/recipes/:slug", "/recipes/soup")).toBe(true);
    expect(pathMatches("/recipes/:slug", "/recipes")).toBe(false);
    expect(pathMatches("/recipes/soup", "/recipes/bread")).toBe(false);
    expect(pathMatches("/", "/")).toBe(true);
  });

  it("gives instances of a template one fingerprint when their structure matches", () => {
    const page = (title: string, url: string, pathTemplate?: string) =>
      fingerprint({ url, flags: [], pathTemplate, entries: [{ role: "heading", name: title }, { role: "button", name: "Save " + title }] });
    expect(page("Soup", "http://a/recipes/soup")).not.toBe(page("Bread", "http://a/recipes/bread"));
    expect(page("Soup", "http://a/recipes/soup", "/recipes/:slug")).toBe(page("Bread", "http://a/recipes/bread", "/recipes/:slug"));
  });
});
