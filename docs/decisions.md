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

## 2026-12-15 (M2) — Repro scripts replay the executed trail, not the graph path

The PRD says to find the shortest path in the state graph to the offending step. The
first implementation did that and the scripts failed to reproduce: actions that build
state without changing screens (adding to cart, filling search) are not edges in the
surface graph, so the fresh context never had the state that triggered the bug. The
pipeline now replays each finding's *executed trail* — every step since the gremlin's
last reset, recorded as it happened. This is longer than the graph path but faithful,
which matters more for reproduction.

## 2026-12-15 (M2) — Verification is honest by default

`reproduced 0 of 3` → `not-reproduced` with halved confidence; only `3 of 3` says
`confirmed`. An early bug made empty verifications look confirmed (`0 of 0`); that state
is now `candidate`, never `confirmed`.

## 2026-12-15 (M2) — Bugs found by Gremlin on its own codebase, M1–M2

Recorded because they are good evidence the approach works and the acceptance checks are
real:

1. The CLI's target was wired to a print-only emit, silently dropping signals and surfaces
   from the run log. Found by grepping `events.jsonl` against the acceptance criteria.
2. Steps were recorded twice per action, so repro scripts replayed every action twice and
   the second click landed on a page that no longer had the control.
3. A regex in the script generator read `\\n` and stripped the letter "n" from every
   finding title.
4. Links named "Cart 0" broke exact locators once the cart held items → digit-wildcard
   name matching.
5. The gremlin tried to click product cards behind an open modal → controls behind modals
   are no longer enumerated.

## 2026-12-15 (M2) — `@playwright/test` resolves by `./cli`, not `./cli.js`

`@playwright/test` exports only `./cli` for subpath imports; `require.resolve("@playwright/test/cli.js")`
throws. The verification runner resolves `./cli` and spawns it with `process.execPath`,
which also avoids Windows `.cmd` shell issues.

## 2026-12-15 (M3) — Live findings need an in-memory path, not just findings.json

`findings.json` is written when a run finalizes, so a verdict taken during a live run
404'd. The run manager now keeps findings as they stream (`finding.created` /
`finding.updated`) and writes the verdict into both the live map and `findings.json`, so a
verdict survives a restart and works mid-run.

## 2026-12-15 (M3) — Finding events carry the whole finding

`finding.created` originally sent a trimmed snapshot without `evidence` or `repro`. The
Studio crashed on the first click (`undefined.find`). The snapshot now includes both, and
the Studio is defensive about missing arrays anyway, because old run folders exist.

## 2026-12-15 (M3) — Contrast check

Measured WCAG ratios for every text/background pair in the tokens:

| Pair | Ratio |
|---|---|
| ink on hangar / panel | 12.99 / 14.63 |
| ink-soft on hangar / panel | 6.09 / 6.86 |
| blueprint on white / panel / hangar | 7.87 / 7.34 / 6.51 |
| tag-red on white | 5.56 |
| tag-green on white | 5.05 |
| ink on tag-yellow | 7.44 |
| white on blueprint | 7.87 |

All pass 4.5:1. `--rivet` (#B4BCC4) is 1.79 against the panel and is used **only** for
borders, dividers and axis ticks, never for text. `--ink-soft` was darkened from the PRD's
#5B6878 to #4A5768 to clear 4.5:1 on the hangar background.

## 2026-12-15 (M3) — Fonts are self-hosted, so the demo works offline

B612 regular/bold, B612 Mono and Barlow Condensed 600 are vendored as woff2 in
`apps/studio/public/fonts/` and copied next to `report.html` when a report is written.
Google's older static URLs 404 now; the current ones were taken from the CSS API.




## 2026-12-15 (M4) — Soak, chaos, eval landed; mission, map and MCP did not

Built: soak mode (loop discovery, line fit, drift thresholds), chaos with seven tactics
(viewport swings, double submit, hostile input, invalid form, history abuse, rapid fire,
offline blip), six more detectors (control.dead, perf.slow-interaction, perf.long-task,
layout.overflow-x, layout.broken-image, form.accepts-invalid, form.unescaped-reflection,
form.duplicate-submit, a11y.violation via axe), and `gremlin eval`.

Cut, per PRD 19.7: map screen, mission mode, MCP server.

## 2026-12-15 (M4) — Recall is below target and the reason is structural

Measured 5/14 then 4/14 confirmed. The confirmed set is reliable (B01, B10, B12, B13, B14,
plus B04 via soak in two earlier runs). The misses cluster behind **stateful flows**: the
checkout bugs (B02, B03, B07, B08, B09) need add-to-cart → cart → checkout in one sequence,
and a blind crawl rarely lands that sequence. PRD 9.9's mission mode exists precisely for
this and was cut for time. Options, in order of expected value: build mission mode; seed
explore with the shortest trail that reaches a form; raise soak repetitions for release
runs; turn the model on so triage stops discarding real signals.

## 2026-12-15 (M4) — A late 5xx was attributed to the next step

Settle returned as soon as it saw one quiet poll, so a fetch that started a few
milliseconds after an action was attributed to the *next* step, and the repro then asserted
on the wrong action. Settle now requires 300 ms of continuous quiet requests (PRD 9.5) plus
200 ms without DOM mutations, with a 60 ms grace after the action. Costs ~300 ms per step;
worth it for correct attribution.

## 2026-12-15 (M4) — layoutCount is not a degradation metric

The first soak run "detected" 1900% growth in `LayoutCount`, which is a cumulative browser
counter since page load and always grows. Only heap, DOM nodes, listeners and interaction
latency are tested for drift.

## 2026-12-15 (M4) — B06 and B11 plants were wrong, not the detector

The long product name wrapped instead of overflowing (grid `min-width: auto` let the column
grow), so `layout.overflow-x` correctly stayed quiet. The plant now sets `white-space:
nowrap` on that name and a 360 px viewport measurably overflows (scrollWidth 714 vs 360).
Viewport-swing actions now carry their viewport so the repro replays at the same size.
axe-core was listed as a dependency but never installed; `pnpm install` fixed it.

## 2026-12-15 (M4) — MCP server built, registered in OpenCode

`gremlin mcp` serves six tools over stdio: run, status, findings, finding, replay, verdict.
Tool descriptions state the intended loop (run → wait → read confirmed → fix → replay).
Registered with `opencode mcp add gremlin -- node .../apps/cli/dist/index.js mcp`; OpenCode
reports it connected and exposes the tools to the agent. Verified end to end: the agent
started a run, polled status, read findings and replayed a reproduction without touching
the CLI. This is the demo's Nexus loop.

One trap: the MCP package must not auto-start its server on import, or the CLI process ends
up with two servers on the same stdio. Startup is the CLI command's job.

## 2026-12-15 (M4) — MCP loop verified end to end from OpenCode

The agent started a run with `gremlin_run`, polled `gremlin_status` to completion
(60 steps, 12 screens, 147 signals, 5 confirmed), read `gremlin_findings`, fetched
`gremlin_finding GR-005`, called `gremlin_replay` (3 of 3, still reproduces) and recorded a
`gremlin_verdict`. GR-005 is B06 — the horizontal-overflow plant — now confirmed after the
viewport-swing fix, which is one more planted bug found than the last eval run.

## 2026-12-15 (M5) — Real-app check ran against the Studio and the clean shop

TodoMVC's example files are no longer published at the CDN paths, and its gh-pages branch
no longer carries `examples/vanilla-es6`. Rather than hand-write a fake "real app", the
check ran against the Studio (a genuine React SPA) and buggy-shop with `?bugs=off`. Both
completed without crashing. Recorded honestly as a narrower check than PRD 3.3 asks for.

## 2026-12-15 (M5) — The clean app was not clean

The bugs-off run produced one confirmed finding: the footer "Shipping" link still 404'd, and
the broken product image still loaded, because neither plant was gated by the bugs switch.
Both are now conditional on `bugsOn()`. Re-run: 0 findings, 0 confirmed — zero false
positives on the clean app, which is the noise criterion the PRD cares about.

## 2026-12-15 (M5) — Studio rebuilt on shadcn/ui at Danish's direction

Danish asked to replace the custom "hangar log" design (PRD 16) with shadcn/ui rather than
keep tuning it. Done: Tailwind v4 + `@tailwindcss/vite`, `components.json`, shadcn
`new-york`/zinc theme in `src/index.css`, generated components in `src/components/ui/`
(button, card, badge, tabs, select, input, label, table, scroll-area, separator, tooltip,
sonner, progress), lucide icons, and a light/dark toggle. Launch, Run (live + review),
Inspector, FindingsRail, Stage and Ledger are rebuilt on those primitives. The SSE/event
logic (`useRun.ts`, `api.ts`) is untouched.

Notes for whoever personalizes it next:
- Theme tokens are the shadcn CSS variables in `apps/studio/src/index.css`; change those
  (or `--radius`) to re-skin everything at once.
- The generated components originally imported `cn` from a package named `cn` (the CLI
  resolved the alias before `src/lib/utils.ts` existed). All rewritten to `@/lib/utils`,
  and the bogus `cn` dependency removed.
- The flight recorder is still a hand-written SVG (there is no shadcn chart primitive for
  it); it now uses Tailwind `stroke-*`/`fill-*` classes bound to theme tokens.
- The standalone `report.html` export still uses the old hangar-log tokens; it was not
  part of this rebuild.

## 2026-12-16 — Gremlin brand pass over the Studio and report; two API bugs found

Danish asked for the whole Studio to be double-checked for fit and dressed in the Gremlin
branding: modern, beautiful, a bit eccentric. Done as a token + component pass on top of
shadcn/ui (no backend behaviour changed beyond the fixes below):

- **Theme** (`apps/studio/src/index.css`): warm paper background with a faint blueprint dot
  grid, deep ink text, a louder primer lime (`#c7ec4a`, up from PRD 16.3 `#B9C24B`) for brand
  moments only, and a dark "night shift" theme. Red / amber / green stay reserved for finding
  state. Body font is now B612 (it was listed after Inter, which is not shipped, so the old
  Studio silently fell back to system sans); Barlow Condensed for display; B612 Mono for
  annotations and evidence.
- **Brand mark** (`components/GremlinMark.tsx`, `public/favicon.svg`): a hand-drawn
  pointy-eared, lopsided-eyed gremlin sticker replacing the generic bug icon. Used in the
  header, launch CTA, empty states, ledger and the static report. Hovering the header mark
  wiggles it.
- **Screens**: Launch (sticker-shadow form card, icon mode toggles, scrollable logbook, fits
  above the fold at 1440x900, 1280x800 and 1024x768), Run (inspection-frame stage with corner
  marks, parts-tag findings rail with verdict stamps, dark tape flight recorder, stamp
  animation on verdicts, inspector tabs), Ledger (stat cards with sub-lines, dark code strip
  empty state, themed table), plus a restyled static report (`packages/engine/src/report.ts`)
  that now shares the same paper / ink / primer / mascot language.
- **Layout fixes**: recorder now sits above the fold at 1440x900 and 1920x1080; workspace
  height accounts for the taller wrapped run header between 1024 and 1279 px; inspector is no
  longer hidden below 1024 px (stacks under the stage); mobile header, mode toggles, footer
  and recorder labels no longer overflow or truncate; theme choice persists in localStorage
  and toasts follow it.
- **Bug found and fixed — verdicts hit the wrong run**: finding ids (`GR-001` ...) are only
  unique within a run, and `RunManager.findFinding` scanned runs newest-first. Recording a
  verdict (or replaying) from the Studio on an older run could patch whichever run happened to
  have that id first. `findFinding` / `recordVerdict` / `replayFinding` now accept an optional
  `runId`, the HTTP endpoints accept `?runId=`, and the Studio always sends it.
- **Bug found and fixed — verdict stamps vanished on reload**: the SSE stream replays the
  original event log, which predates verdicts added after the run finished. The server now
  sends persisted findings after the replay, and the Studio also merges `GET /findings` on
  mount, so stamps survive a reload.
- Stage shows a quiet empty state instead of a broken-image alt pill if a screenshot file is
  missing or fails to load.

## 2026-12-16 — Deeper sweep: live/failed/stopped runs, recorder collisions, contrast and fit

A second pass exercised live runs, stopping, failed and missing runs, replay, every
finding's before/after screenshots, filters, keyboard shortcuts, focus order, contrast in
both themes, and a wider viewport matrix (360, 768, 1024, 1152x720, 1366x768, 1440x900,
1536x864, 1920x1080, 2560x1440). What changed:

- **Run states are honest now.** `useRun` tracks `status`, `error` and `stopReason` from
  `run.finished`, and Run combines that with the run summary. Stopped runs show a grey
  "run stopped" badge and "stopped" on the recorder instead of "run complete"; failed runs
  show a red "run failed" badge, an error banner with the first line of the failure and
  what to do next, and an empty stage/recorder message that fits. The Stop button shows a
  disabled "Stopping..." state while the engine winds down. Server `readSummary` now
  recovers `failed` + the error and the target URL from `events.jsonl` for run folders
  that never wrote `run.json` (previously they read back as "stopped" after a restart).
- **Missing runs.** Opening `?run=<unknown>` used to show a stuck "loading run..." screen
  with a live Stop button; `?ledger=<unknown>` claimed there were no model calls. Both now
  show a "run isn't here / no ledger" card with a way back to the runs list.
- **Flight recorder collisions.** Chaos and soak findings carry step ids that never emit
  `step.completed`, so they all piled up under the left edge and hid each other. They are
  now parked at the right edge (after the recorded steps) and any colliding tags are
  nudged left (or into a second row), so every finding is visible. Tag fill colours were
  darkened slightly to keep small white labels above 4.5:1, and the slider has a visible
  focus outline and `aria-valuetext`.
- **Dark-mode verdict buttons.** The outline variant's `dark:bg-input/30` was overriding
  the active verdict fills in dark mode, so a stamped "Confirm bug" / "Clear" button lost
  its colour. Explicit dark variants restore them (red/60 with light text for bug, bright
  success with ink text for clear, inverted ink for duplicate/needs-info). Dark critical
  badges use red/60 for contrast; light success green was darkened to pass 4.5:1.
- **Fit on short laptop screens.** Launch now compacts via a `max-height: 820px` media
  query (smaller display headline, tighter padding/gaps) so it fits above the fold at
  1366x768 and 1152x720 as well as 1280x800, 1440x900 and 1024x768. At 360px the mode
  toggles drop their icons/hints and no longer force a horizontal scroll. Session input
  text is 11px so its placeholder is not clipped in the 4-column row at 1152.
- **Small behaviour fixes**: at least one mode always stays selected (and the server falls
  back to explore if given an empty list — previously deselecting all modes started a run
  that explored nothing); `K` with no finding selected picks the last finding instead of
  the second-to-last; state filter gained Unverified, Stamped (any verdict), Duplicate and
  Needs info; finding cards use `aria-pressed` (tabs keep `aria-selected`); long titles
  wrap in the rail and inspector; step captions show before/after and Space resets when
  stepping; recent-run rows, theme toggle and recorder got visible keyboard focus rings;
  `theme-color` meta follows the theme; footer text and empty-ledger hint meet contrast.

## 2026-12-16 — Third sweep: long-content wrapping, history, screenshot fallback, report

Another pass covered synthetic findings in every severity/status/verdict combination
(including long unbroken URLs, missing screenshots, no screenshots, colliding steps),
browser back/forward, dark toasts, console warnings, mobile inspector bottom, report at
390/768/1440, and launch with an error alert. Fixes:

- **Long unbroken text broke the rail and inspector.** Radix ScrollArea's inner table grows
  to the min-content width of its children, and `overflow-wrap: break-word` does not shrink
  min-content — a long URL in a finding title widened the whole panel and scrolled it
  sideways. Titles, expected/actual text, steps, signal messages and evidence paths now use
  `overflow-wrap: anywhere` (and `min-w-0` where truncating), so they wrap inside the card.
  The report CSS got the same treatment and its "mischief, verified" pill no longer wraps
  at 390px.
- **Stage ignored finding evidence screenshots** unless they carried a `note: "after"`
  field, which real findings never have — it silently used the step fallback instead. It
  now picks the first `after.png` from evidence, derives the `before.png` sibling, and
  falls back to the finding's step only when there is no evidence. The broken-image
  fallback also had a race (an effect could clear the error flag after `onError` fired);
  it is now derived from the failed path, so a 404 shows "This screenshot could not be
  loaded." and a finding with no shots shows "This finding has no screenshots stored."
- **Browser Back left the Studio.** Views were written with `replaceState`, so pressing
  Back from a run exited the app. Navigation now pushes history and a `popstate` listener
  restores the view, so Back walks ledger → run → launch and Forward re-enters.
- **Mobile verdict buttons** clipped "Mark duplicate" by 3px at 360px; the 2×2 buttons are
  slightly tighter (13px text, 8px padding, 4px gap) and now fit exactly.
- Toast descriptions for duplicate/needs-info read "duplicate"/"needs-info"; they now say
  "Marked as a duplicate" and "Flagged as needing more info".
- Checked: no React console warnings on any screen (only the expected 404 when opening a
  missing run); report has no horizontal overflow at 390/768/1440; dark toasts, needs-info
  and duplicate stamps, high/low severity badges and flaky/candidate/not-reproduced states
  all render correctly in both themes.
