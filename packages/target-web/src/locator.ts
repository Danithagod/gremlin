/** Locator recipes and how they resolve to Playwright locators (PRD 9.3). */

import type { Locator, Page } from "playwright";
import type { LocatorRecipe } from "@gremlin/core";

/** Escape a string for use inside a RegExp. */
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Names that contain digits ("Cart 0", "Item 4 of 12") change as state changes, so the
 * recipe matches any digit run there instead of the exact value that was captured.
 */
export function nameMatcher(name: string): string | RegExp {
  if (!/\d/.test(name)) return name;
  const pattern = escapeRegExp(name).replace(/\d+/g, "\\d+");
  return new RegExp(`^${pattern}$`, "i");
}

export function resolveLocator(page: Page, recipe: LocatorRecipe): Locator {
  switch (recipe.strategy) {
    case "role": {
      // Always pin the occurrence: names like "Contact" can appear in header and footer.
      const name = nameMatcher(recipe.name);
      return page.getByRole(recipe.role as never, { name, exact: typeof name === "string" }).nth(recipe.index);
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
