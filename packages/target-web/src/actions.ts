/**
 * Action enumeration (PRD 9.3). Turns DOM facts into candidate actions with locator
 * recipes, risk classification and labels. Pure given the facts, so it is unit testable.
 */

import { createHash } from "node:crypto";
import type { Action, LocatorRecipe } from "@gremlin/core";
import type { DomElementFact, DomFacts } from "./domfacts.js";
import { classifyRisk } from "./risk.js";

const CLICKABLE = new Set(["button", "link", "checkbox", "radio", "switch", "tab", "menuitem", "menuitemradio", "menuitemcheckbox", "option", "summary"]);
const FILLABLE = new Set(["textbox", "searchbox", "spinbutton"]);
/**
 * A search term that should match something: a word from the screen's own headings or list
 * items (not the page title). A search for a word the app does not contain tests nothing,
 * and a fixed word would only suit one app.
 */
export function searchTermFrom(facts: Pick<DomFacts, "elements"> | undefined): string {
  const names = (facts?.elements ?? [])
    .filter((e) => e.role === "heading" || e.role === "listitem")
    .map((e) => e.name)
    .slice(1);
  for (const name of names) {
    const word = name.split(/[^\p{L}\p{N}]+/u).find((w) => w.length >= 4 && !/^\d+$/.test(w));
    if (word) return word;
  }
  return "test";
}

/** Type-based defaults, also the code-only fallback for the `form-fill` task (PRD 11.1). */
export function defaultValueFor(fact: DomElementFact, facts?: Pick<DomFacts, "elements">): string {
  const t = (fact.inputType || "").toLowerCase();
  const n = (fact.name || "").toLowerCase();
  if (t === "email" || n.includes("email")) return "tester@example.com";
  if (t === "tel" || n.includes("phone")) return "5551234567";
  if (t === "number" || t === "range" || fact.role === "spinbutton") {
    // Numeric fields with a stated minimum get their boundary value: that is where
    // off-by-one and zero-handling bugs live.
    const min = fact.min;
    if (min != null && min !== "" && !Number.isNaN(Number(min))) return String(Number(min));
    return "3";
  }
  if (t === "url") return "https://example.com";
  if (t === "date") return "2026-12-15";
  if (t === "search" || fact.role === "searchbox" || n.includes("search") || n.includes("query")) return searchTermFrom(facts);
  if (n.includes("name")) return "Ada Lovelace";
  if (n.includes("zip") || n.includes("postal")) return "10115";
  return "gremlin test value";
}

/** A link's path (same page origin assumed by the caller's scope rules); undefined if none. */
function linkPath(href: string | undefined): string | undefined {
  if (!href) return undefined;
  try {
    return new URL(href).pathname;
  } catch {
    return undefined;
  }
}

function actionId(kind: string, recipe: LocatorRecipe, extra: string): string {
  return `a_${createHash("sha1").update(`${kind}|${JSON.stringify(recipe)}|${extra}`).digest("hex").slice(0, 10)}`;
}

/** Count how many times a role+name pair appeared before this element, for .nth() recipes. */
function occurrenceIndex(facts: DomFacts, index: number, role: string, name: string): number {
  let n = 0;
  for (let i = 0; i < index; i++) {
    const e = facts.elements[i]!;
    if (e.role === role && e.name === name) n++;
  }
  return n;
}

export function recipeFor(facts: DomFacts, index: number, element: DomElementFact): LocatorRecipe {
  const { role, name, testId, cssPath } = element;
  if (name.trim()) {
    return { strategy: "role", role, name, index: occurrenceIndex(facts, index, role, name) };
  }
  if (testId) return { strategy: "testid", testId };
  return { strategy: "css", css: cssPath };
}

export interface EnumerateOptions {
  allowedOrigins: string[];
  allowDestructive: boolean;
  /** Cap actions per surface (PRD 9.6) */
  cap: number;
  hasDialog: boolean;
  /** Agent sessions: offer password fields as fills the agent gives the value for */
  privateFields?: boolean;
}

export function enumerateActions(facts: DomFacts, opts: EnumerateOptions): Action[] {
  const out: Action[] = [];
  const seen = new Set<string>();

  const add = (action: Action) => {
    const key = `${action.kind}|${JSON.stringify(action.payload)}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(action);
  };

  // An open listbox can hold dozens of options (states, countries): keep the first, middle
  // and last, as boundary values, instead of one action per option.
  const optionIdx = facts.elements.flatMap((el, i) => (el.role === "option" && el.tag !== "option" ? [i] : []));
  const keptOptions = new Set(optionIdx.length > 3
    ? [optionIdx[0]!, optionIdx[Math.floor(optionIdx.length / 2)]!, optionIdx[optionIdx.length - 1]!]
    : optionIdx);

  facts.elements.forEach((el, i) => {
    if (el.disabled || el.inputType === "file" || (el.inputType === "password" && !opts.privateFields)) return;
    if (el.role === "option" && !keptOptions.has(i)) return;
    // Toasts and status messages vanish on their own; their controls are not the screen's.
    if (el.inLive || el.hidden) return;
    // A user cannot reach controls behind an open modal; neither should the gremlin.
    if (opts.hasDialog && !el.inDialog) return;
    const recipe = recipeFor(facts, i, el);

    if (CLICKABLE.has(el.role)) {
      const risk = classifyRisk({ name: el.name, href: el.href, allowedOrigins: opts.allowedOrigins });
      if (risk === "external" || el.download) return;
      add({
        id: actionId("click", recipe, el.name),
        kind: "click",
        label: `Click "${el.name || el.role}"`,
        risk,
        payload: { locator: recipe, elementRole: el.role, submit: el.submit || undefined, inNav: el.inNav || undefined, linkPath: linkPath(el.href),
          // aria-expanded="false": a collapsed control that reveals a menu, dialog or panel
          opens: el.expanded === false || undefined },
      });
      return;
    }

    if (el.inputType === "password") {
      // Gremlin never chooses a password: the agent gives the value, which is never stored.
      add({
        id: actionId("fill", recipe, "private"),
        kind: "fill",
        label: `Fill "${el.name || "password"}" (password: give the value to type)`,
        risk: "safe",
        payload: {
          locator: recipe, value: "", elementRole: el.role, private: true,
          field: { name: el.name || "password", inputType: el.inputType, role: el.role, required: el.required },
        },
      });
      return;
    }

    if (FILLABLE.has(el.role)) {
      const value = defaultValueFor(el, facts);
      add({
        id: actionId("fill", recipe, value),
        kind: "fill",
        label: `Fill "${el.name || el.role}" with ${value}`,
        risk: "safe",
        payload: {
          locator: recipe, value, elementRole: el.role,
          field: { name: el.name, inputType: el.inputType, role: el.role, required: el.required, min: el.min, max: el.max },
        },
      });
      return;
    }

    if (el.role === "combobox" && el.tag !== "select" && !el.inputType) {
      // A custom select (an ARIA combobox button): clicking opens its listbox, whose
      // options are then clickable controls of the next screen.
      add({
        id: actionId("click", recipe, el.name),
        kind: "click",
        label: `Open "${el.name || el.role}"`,
        risk: "safe",
        payload: { locator: recipe, elementRole: el.role, opens: true, inNav: el.inNav || undefined },
      });
      return;
    }

    if (el.role === "combobox" && el.options && el.options.length > 1) {
      const option = el.options[Math.floor(el.options.length / 2)]!;
      add({
        id: actionId("select", recipe, option),
        kind: "select",
        label: `Select "${el.name || el.role}" = ${option}`,
        risk: "safe",
        payload: { locator: recipe, option, elementRole: el.role },
      });
    }
  });

  if (opts.hasDialog) {
    const recipe: LocatorRecipe = { strategy: "css", css: "body" };
    add({
      id: actionId("press", recipe, "Escape"),
      kind: "press",
      label: "Press Escape to close the dialog",
      risk: "safe",
      payload: { locator: recipe, key: "Escape" },
    });
  }

  // Reload is used sparingly in explore; the engine ranks it last.
  add({
    id: actionId("navigate", { strategy: "css", css: "body" }, "reload"),
    kind: "navigate",
    label: "Reload the page",
    risk: "safe",
    payload: { locator: { strategy: "css", css: "body" }, key: "reload" },
  });

  return out.filter((a) => opts.allowDestructive || a.risk !== "destructive").slice(0, opts.cap);
}

/** Actions that exist but were deliberately not exercised, for the report (PRD 9.4). */
export function skippedActions(facts: DomFacts, opts: EnumerateOptions): { label: string; reason: string }[] {
  const out: { label: string; reason: string }[] = [];
  for (const el of facts.elements) {
    if (el.disabled || (opts.hasDialog && !el.inDialog)) continue;
    if (el.inputType === "file" || (el.inputType === "password" && !opts.privateFields)) {
      out.push({ label: `Fill "${el.name || el.role}"`, reason: "private input" });
      continue;
    }
    if (el.download) {
      out.push({ label: `Follow "${el.name}"`, reason: "download" });
      continue;
    }
    if (!CLICKABLE.has(el.role)) continue;
    const risk = classifyRisk({ name: el.name, href: el.href, allowedOrigins: opts.allowedOrigins });
    if (risk === "destructive" && !opts.allowDestructive) out.push({ label: `Click "${el.name}"`, reason: "looks destructive" });
    if (risk === "external") out.push({ label: `Follow "${el.name || el.href}"`, reason: "leaves the allowed origins" });
  }
  return out;
}
