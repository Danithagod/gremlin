/** Locator recipes and how they resolve to Playwright locators (PRD 9.3). */

import type { Locator, Page } from "playwright";
import type { LocatorRecipe } from "@gremlin/core";

/** Escape a string for use inside a RegExp. */
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The whole name, in any case: CSS can capitalise a label, so the text read off the page
 * ("RATE LIMITS GUIDE") need not match the accessible name ("Rate Limits guide") in case.
 * Seen live, 18 Dec: a link reported unreachable because its own locator missed it. Names
 * that contain digits ("Cart 0", "Item 4 of 12") change as state changes, so any digit
 * run matches there.
 */
export function nameMatcher(name: string): RegExp {
  const pattern = escapeRegExp(name).replace(/\d+/g, "\\d+");
  return new RegExp(`^${pattern}$`, "i");
}

/** Roles whose accessible name ends with the chosen option, which changes as it is chosen. */
const NAMED_WITH_VALUE = new Set(["combobox", "listbox"]);

/** For a select, the name as a prefix: the browser adds the selected option after its label. */
export function prefixMatcher(name: string): RegExp {
  return new RegExp(`^${escapeRegExp(name).replace(/\d+/g, "\\d+")}`, "i");
}

export function resolveLocator(page: Page, recipe: LocatorRecipe): Locator {
  switch (recipe.strategy) {
    case "role": {
      // Always pin the occurrence: names like "Contact" can appear in header and footer.
      const name = NAMED_WITH_VALUE.has(recipe.role) ? prefixMatcher(recipe.name) : nameMatcher(recipe.name);
      return page.getByRole(recipe.role as never, { name }).nth(recipe.index);
    }
    case "testid":
      return page.locator(`[data-testid="${recipe.testId}"]`);
    case "label":
      return page.getByLabel(recipe.label).nth(recipe.index);
    case "css":
      return page.locator(recipe.css);
  }
}

/** A rendered, standalone form of the recipe for generated repro scripts and logs. */
export function recipeToCode(recipe: LocatorRecipe): string {
  switch (recipe.strategy) {
    case "role":
      return `page.getByRole('${recipe.role}', { name: ${JSON.stringify(recipe.name)} })` + (recipe.index > 0 ? `.nth(${recipe.index})` : "");
    case "testid":
      return `page.locator('[data-testid="${recipe.testId}"]')`;
    case "label":
      return `page.getByLabel(${JSON.stringify(recipe.label)}).nth(${recipe.index})`;
    case "css":
      return `page.locator(${JSON.stringify(recipe.css)})`;
  }
}
