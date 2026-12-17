import { expect, it } from "vitest";
import { chromium } from "playwright";
import { DOM_FACTS_SCRIPT, type DomFacts } from "./domfacts.js";

it("keeps every letter of names read from text", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<h1>This page is missing</h1><div role="button" tabindex="0">Close search</div><ul><li>Sass basics</li></ul>`);
    const facts = (await page.evaluate(DOM_FACTS_SCRIPT)) as DomFacts;
    expect(facts.elements.map((e) => e.name)).toEqual(["This page is missing", "Close search", "Sass basics"]);
  } finally {
    await browser.close();
  }
}, 30_000);
