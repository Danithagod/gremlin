# Decisions during the build

Anything that differs from the PRD, or that had to be decided because the PRD was silent.
Each entry: date, what, why.

## 2026-12-15 — OpenCode provider id is `nexus-fireworks`, not `fireworks-ai`

The PRD (sections 2.2, 7.2) says `nexus opencode` configures the provider as
`fireworks-ai` and the model as `fireworks-ai/auto`. On this machine (OpenCode v2.5.1)
`opencode models` lists the provider as **`nexus-fireworks`** and the configured model is
`nexus-fireworks/auto`. The OpenCode adapter will use `-m nexus-fireworks/auto`.

This also matters for the MCP registration planned in M4: the model string anywhere in
docs or demos should read `nexus-fireworks/auto`.

## 2026-12-15 — `opencode run --format json` is a JSONL event stream

Not a single JSON object. Lines have `type` of `step_start`, `text`, `step_finish`; the
answer is the concatenation of `type === "text"` parts' `part.text`. A measured 4-word
call cost **10,798 input tokens** (OpenCode's own system prompt and tools) versus 3 output
tokens, and reported no served-model field. Reinforces the PRD's choice of `direct` as
the preferred adapter.

## 2026-12-15 — Ledger `servedModel` is only available on the direct path

The OpenCode JSONL stream exposes cost and tokens but not which model served the turn.
The model-ledger screen (PRD 16.7.6) therefore depends on the direct adapter. If S1 fails
and `opencode` becomes the default, the ledger will show `servedModel: null` and the demo
should lead with cost and tokens-per-second instead.

## 2026-12-15 (M1) — Observation builds roles/names from a DOM walk, not by parsing ARIA snapshots

The PRD says to build the snapshot from the accessibility tree. Gremlin uses Playwright's
`locator.ariaSnapshot()` as the model-facing summary text, but roles, names and states for
fingerprinting and action enumeration come from an injected DOM walk (`domfacts.ts`).
Parsing the snapshot's YAML would couple Gremlin to that format's exact shape; the DOM
walk gives the same information plus what the snapshot omits (bounding boxes, input
constraints, select options). Fingerprint inputs remain plain `{role, name}` entries, so
the PRD's collapsing rules are unchanged.

## 2026-12-15 (M1) — Controls behind an open modal are not enumerated

First runs burned their budget clicking product cards behind an open dialog (Playwright
correctly refuses to click covered elements). A real user cannot reach those controls
either, so `enumerateActions` now keeps only elements inside the open dialog plus Escape.
Recorded as the standard behavior for overlay states.

## 2026-12-15 (M1) — Locator names with digits match any digit run

"Cart 0" becomes "Cart 2" after adding an item, which broke exact-name locators on
replays. Recipes whose captured name contains digits now resolve through a regex where
digit runs match `\d+`. Others stay exact.

## 2026-12-15 (M1) — Number fields with a stated minimum default to their minimum

The PRD's fixed form-fill table needed a rule for numeric inputs. Fields with `min` get
their boundary value (a classic source of zero-handling bugs, and what makes B02
reachable in plain explore mode); others get 3.

## 2026-12-15 (M1) — `perform` takes a `stepId` argument

The PRD's `Target.perform(action)` does not say who allocates the step id; the engine
needs it for `step.started` before the action runs. `perform(action, stepId?)` is the
smallest change; recorded as an interface adjustment, not a design change.

## 2026-12-15 (M1) — The engine owns the target's event stream

The first CLI wiring gave the target its own print-only emit, which silently dropped
surface and signal events from `events.jsonl`. The engine now takes a target factory and
passes its own emit in, so nothing the target observes can bypass the run log. Found by
checking the M1 acceptance criteria against the actual file, not the console output.

