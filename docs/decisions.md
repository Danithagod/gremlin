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

## 2026-12-16 — Keyed spikes unblocked; direct adapter verified end to end

Danish put the Nexus key in the gitignored repo-root `.env`; commands are run with
`node --env-file=.env ...` so the key never enters chat or logs. `doctor` reports the
key set (47 chars), adapter `direct`, connection ok (served by
`deepseek-v4p1-flash-1214-ultrafast`). S1/S3/S4 results are recorded in
`docs/spikes.md`: direct `auto` returns the served-model field and token usage, JSON
schema compliance was 20/20 in both plain and structured modes, and vision works (kept
off by default per PRD).

First keyed run (`explore,chaos`, 20 steps) made 20 calls across three served models
(`deepseek-v4p1-flash-1214-ultrafast` 13, `glm-5p3-flash` 5, `glm-5p3` 2), produced
model-written finding titles/expected/actual/steps, and rejected two clusters as
"not a bug". 13 attempts parsed on the first try and 7 retried; the ledger records every
attempt. One S1 reply returned its text in `reasoning_content` with `content: null`; the
adapter reads `content`, retries once and falls back to code-only, which is fine for now.

- Studio's run header "calls" stat now uses `max(live model.call count, summary.modelCalls)`
  because historical runs don't replay `model.call` events from `events.jsonl` (they were
  broadcast-only), so keyed runs opened from disk showed "CALLS 0" next to a full ledger.
- Studio server restarted with `--env-file=.env`, so runs started from the UI use the
  direct adapter too.

## 2026-12-16 — First keyed eval; dead-control repro was too weak

Keyed `gremlin eval --steps 120 --time 5m` (run `2026-12-15T21-04-33-673Z-e98750`): 12
findings, 9 confirmed, 5 of 14 planted bugs matched (36%), 8.3 min, 34 model calls across
`deepseek-v4p1-flash-1214-ultrafast` (24), `glm-5p3` (5), `glm-5p3-flash` (2), 3 cached.
Matched: B01/B10 (GR-007), B14 (GR-002), B03 (GR-006), B13 (GR-005).

Two confirmed findings were false positives: GR-011 "Send message button does nothing"
and GR-012 "Clear filters button does nothing". The generated repro for `control.dead`
only asserted that the URL did not change, so any button that updates the DOM without
navigating "reproduced" 3/3. The assertion now also requires the visible text and DOM
node count to be unchanged after the click. A second keyed eval was run to re-measure.

## 2026-12-16 — Keyed eval #2 diagnosis: four pipeline bugs + fixture bug

Keyed eval #2 (run `2026-12-15T21-14-57-140Z-58ae9e`): still 5/14 (36%), 7.1 min, 22 model
calls; GR-011 and GR-012 still confirmed even though the dead-control repro assertion was
applied. Root causes found in the run artifacts:

1. **Soak signals never reached the pipeline.** `runFindingsPipeline` built its signal list
   from `StepRecord.signalIds`; soak signals belong to a loop (`soak_loopN`), not a step, so
   the three `soak.listeners` signals (35.9% growth over 15 repetitions) were dropped. B04
   was missed despite being detected. Fixed: pipeline includes signals with no step record;
   soak findings get a loop trail; `generateSoakRepro` now measures the actual metric
   (`JSEventListeners`/heap via CDP, DOM nodes, latency) instead of always DOM nodes.
2. **Accessibility signals were emitted but never attached to steps.** `runA11yChecks()`
   ran after `detectors.drain()` and returned its signals only as events, not in the
   observation, so the engine never stored them. Fixed: observe + axe run before the drain.
3. **Chaos trails accumulated across resets.** Chaos never called `beginTrail()` on
   `target.reset()`, so repro scripts for chaos findings replayed the whole session
   (explore's last trail + every earlier tactic). GR-008 and GR-009 replayed trails that
   ended on the wrong page and failed 0/3. Fixed: `beginTrail()` on every chaos reset/goto.
4. **`control.dead` false positive on invalid forms (GR-011).** Clicking "Send message" on
   the empty contact form is blocked by native `required` validation — nothing changes, so
   the detector called it dead and the new assertion confirmed it. Fixed: skip `control.dead`
   when the clicked button is a submit control whose form fails `checkValidity()`.
5. **Fixture bug behind GR-012.** "Clear filters" reset state and re-rendered without
   refetching products, and `renderProducts()` dropped the category's selected state; the
   button really did nothing visible when the product list was already filtered. Fixed in
   `apps/buggy-shop/public/app.js`: preserve selected category and reload products on clear.
6. **Explore follow-up heuristic (B05).** Filling "Max price" leaves the screen fingerprint
   unchanged, so "Apply price filter" looked already tried and was never clicked with a
   value. After a fill/select that doesn't change the surface, explore now re-queues
   consuming controls (Apply/Submit/Search/...) with a priority boost.

## 2026-12-16 — Mission mode, speed budget, clustering and a11y fixes

- **Mission mode built (uncut, PRD 9.9).** `propose-missions` and `mission-step` Brain tasks added;
  `packages/engine/src/mission.ts` drives up to 2 journeys (env `GREMLIN_MISSIONS`, default 2)
  with a 20-step cap each, choosing only enumerated action ids. An id that is not on the
  current screen falls back to the code-only choice instead of abandoning the journey.
  Mission runs **after explore and before chaos** (PRD 5 lists it as optional step 9, but
  running it earlier lets chaos double-submit / invalid-form / history tactics build on the
  discovered checkout journey). `gremlin eval` now runs explore, mission, chaos, soak.
- **Chaos fixes.** Double-submit now performs two clicks inside one recorded step
  (`payload.doubleClick`) so the duplicate-write detector sees both requests, and its repro
  replays the double click. Tactics that need app state replay the recorded trail that led
  to the step (`gotoViaTrail`) instead of the shortest graph path, so carts/forms are
  rebuilt. History-abuse tests up to 2 real URL navigations (preferring order/confirmation
  flows), optionally clicks "Keep shopping"-style links on the reached screen, then checks
  Back restores that screen; `nav.back-broken` has its own repro assertion. Invalid-form
  prefers an email field on a screen that also has an order/submit control.
- **A11y detector.** `runA11yChecks()` now runs before the detector drain (signals were
  previously emitted after drain and never attached to the observation). Added a code check
  for visible controls whose only label is empty or symbol-only (axe accepts "★" as a name);
  `a11y.violation` has its own repro assertion. Verified axe alone reports zero violations on
  the shop's icon-only button.
- **Pipeline signal invariant.** The pipeline now includes every raised signal that no step
  references (soak loop signals, chaos history signals, mission-stuck) rather than only
  `StepRecord.signalIds`; regression tests for clustering live in `cluster.test.ts`.
- **Clustering (PRD 12.1 adjustment).** Signals group by detector + normalized message
  across steps; two clusters that each occur on only the same single step still merge.
  A symptom that recurs on other steps (broken image on every screen) no longer gets pulled
  into whichever cluster happened to be first on that step, removing duplicate findings.
- **Speed.** Explore now explores the current screen's actions before paying for a
  reset/replay (`Frontier.pop(currentSurfaceId)`), stops at 50% of the time budget, mission
  at 75%; soak defaults 12 repetitions × 2 working loops and skips loops whose action
  errors instead of repeating timeouts. Also `No path back` drops the whole surface queue.
- **Fixture.** `buggy-shop` Clear filters refetches products and `renderProducts()` keeps
  the selected category; Launch screen exposes Mission mode.

## 2026-12-16 — Keyed eval #7–#9 diagnosis: the 30-second stall, invalid-form flag, follow-up order

Eval #9 (keyed, `--steps 120 --time 5m`) showed the shape of a clean run: explore 120 steps
in 87 s, mission completed checkout in 8 steps (28 s), chaos 34 s, soak 27 s, triage 26 s;
signals included `form.duplicate-submit`, `nav.back-broken`, `a11y.violation`,
`layout.overflow-x`, `form.unescaped-reflection`, `soak.dom` and `soak.listeners`. Root
causes found and fixed while reading it:

- **30-second stall on every click that removed its own element.** The dead-control guard
  evaluated the clicked button after the step to see whether it was a blocked submit
  button, with Playwright's default 30 s timeout. Closing a dialog or navigating removed the
  button, so every such click (Close, Add to cart, Place order, …) stalled 30 s. That is
  why soak iterations took 32 s and explore was slow. The evaluate now has a 500 ms timeout.
- **`form.accepts-invalid` could never fire.** `SETTLE_INIT_SCRIPT` recorded
  `g.invalidSubmit` but `__gremlinSettleState()` did not return it, so the detector always
  saw `undefined`. Added `invalidSubmit` and `submitCount` to the returned state.
- **Follow-up controls did not run immediately after a fill.** Filling "Max price" queued
  "Apply price filter", but other same-screen actions were popped first and re-rendered the
  form, wiping the value; the click then hit an empty filter (dead control) instead of
  exercising the 800 ms price filter. Follow-up controls now get priority 5000 so they run
  next.
- **Repro trails were bloated.** Exploring one screen for many actions without a reset left
  every prior action in the trail (GR-003's repro had 45 lead actions, so each verification
  attempt took ~40 s). Explore repros now use the shortest graph path to the offending
  screen when it is shorter than the trail; mission/chaos keep their state-building trail.
  Generated repro steps also wait 150 ms per lead step (300 ms for the final step).
- **Time budgeting.** Explore stops at 40% of the time budget, mission at 54%, chaos at
  68%, soak at 80%; soak skips a loop whose iteration takes over 8 s, runs 1 working loop
  by default (env `GREMLIN_SOAK_LOOPS`) and no longer calls `HeapProfiler.collectGarbage`
  on every sample (with a 3 s timeout on `Performance.getMetrics`).
- **Mission prompt and driver.** `propose-missions` now requires the first mission to
  complete the primary conversion flow end to end (checkout + confirmation for a shop).
  Actions that did nothing or threw on a screen are hidden from the mission's next step.

## 2026-12-16 — Keyed eval #11: 13/14 confirmed, 6.4 min

Run `2026-12-15T22-07-10-433Z-cc96c7` (`eval --steps 120 --time 5m`, direct adapter):
**13 of 14 planted bugs confirmed (93%)**, 15 findings (14 confirmed, 1 not-reproduced),
133 steps, 64 model calls (ledger includes retries), 6.4 min. Only B02 (cart quantity zero
→ 500) was missed. Confirmed findings all correspond to planted bugs or their symptoms:
no confirmed false positives. Fixes that got here from eval #10 (9/14):

- `payload.doubleClick` now uses `locator.dblclick()` (two real click events) in both the
  target and the generated repro; concurrent `click()` calls raced with navigation and
  sometimes sent only one order request.
- Soak repro scripts read the same metric soak measured: `domNodes` uses CDP
  `Performance.getMetrics().Nodes` (which counts detached nodes kept alive by the leak),
  not `document.querySelectorAll('*')` (which stays flat). Repetitions 12 instead of 30.
- Clusters whose step sets are identical merge (perf.slow-interaction + perf.long-task on
  the same four clicks became one finding whose detectors include both, so B05 matches).
- Triage prompt v2: dead buttons that should do something are bugs; filter/apply clicked
  with no active inputs and validation-blocked submits are not; >500 ms interactions and
  main-thread blocks are real performance bugs.
- Stateful detectors (`form.accepts-invalid`, `form.duplicate-submit`, `nav.back-broken`)
  prefer a chaos/mission signal as the offending step, whose trail rebuilds cart/form state
  in the repro (GR-006 now verifies 3/3 instead of flaky 1/3).
- Default `GREMLIN_MISSIONS` is 1 (the primary conversion journey) so the run stays inside
  the time budget; set `GREMLIN_MISSIONS=2+` to run more proposed journeys. Repro lead
  steps wait 100 ms (200 ms initial load, 300 ms final step).

## 2026-12-16 — Keyed eval #11–#13 and parallel triage

- Eval #11 (run `...22-07-10-433Z-cc96c7`): 13/14 (93%), 15 findings (14 confirmed, 1
  not-reproduced), 6.4 min, 64 model calls. Eval #12 (warm cache, run
  `...22-14-05-551Z-ae93b6`): 13/14, 14 findings all confirmed, 4.4 min, 42 calls (39
  cached). Eval #13 (cold cache, prompt v3, run `...22-19-23-332Z-b3afdf`): 13/14, 14
  findings (13 confirmed), 6.5 min, 52 calls.
- Triage prompt v3: only a search/filter control clicked with no filter inputs set, or a
  submit blocked by native validation, is exempt from dead-control bugs; >500 ms
  interaction/long-task signals are real performance bugs. This stopped the empty price
  filter and console-404 noise findings and lets the Apply coupon dead button through.
- Parallelised triage and write-steps (3 at a time) while still applying results in cluster
  order, to keep cold-cache runs inside the 6-minute target.
- `reproChain` fallback: when an explore step's screen is unreachable by graph path (e.g. a
  cart surface reached with leftover state) and a mission visited a screen with the same
  URL, the repro replays the mission trail (which rebuilds the cart) before the offending
  action. Fixes the Apply coupon repro when the cart surface has no graph path.
- Eval caveat recorded for the README: the eval matches planted bugs by detector substring,
  so B01 and B08 can both be credited to a merged duplicate-order finding that carries
  `js.exception` + `form.duplicate-submit`, and B03 can be credited to another dead-control
  finding. Distinct planted bugs confirmed by their own detector findings are counted
  separately in the README.

## 2026-12-16 — Final keyed eval #14 and clean-app fixture gating

Keyed eval #14 (`eval --steps 120 --time 5m`, cold cache, run
`2026-12-15T22-27-10-742Z-805800`): **13/14 planted bugs confirmed (93%)**, 15 findings,
**all 15 confirmed by reproduction (3/3 each)**, **5.4 min**, 128 steps (120 explore + 8
mission), 55 model calls (48 `deepseek-v4p1-flash-1214-ultrafast`, 5 `glm-5p3`,
1 `glm-5p3-flash`, 1 cached). All PRD 3.3 targets met: recall ≥10/14, wall
clock <6 min, calls ≤150, noise 1/15 (7%) under 30%. Only B02 (cart quantity zero → 500)
is missed. Parallel triage/write-steps (3 at a time) cut the cold run from 6.5 to 5.4 min.
The Apply coupon repro now passes 3/3 thanks to the mission-trail fallback in `reproChain`.

Clean-app check (`?bugs=off`): the check found the fixture was not actually clean across SPA
navigation. Fixes in `apps/buggy-shop/public/app.js`: persist `?bugs=off` in sessionStorage
so internal links keep bugs off, append `bugs=off` to API calls so the server's B02 path is
off too, and gate B06's long-name class, B11's icon button, B03's coupon handler, B07's
`novalidate` and B08's double-submit guard. With bugs on, behaviour is unchanged.

Clean-app check result (keyed, explore+mission+chaos+soak, `--allow-destructive`, run
`2026-12-15T22-41-19-680Z-2294dc`): 88 steps, 10 surfaces, mission completed checkout,
soak reported 0 signals, **0 findings, 0 confirmed**. Two more clean-app issues found while
checking: the server's B02 path only respected `?bugs=off` on API requests (client now
appends `bugs=off` when bugs are off), and soak counted uncollected detached DOM nodes as a
leak once forced GC had been removed from `sampleMetrics`. `HeapProfiler.collectGarbage` is
back (it costs ~7 ms; the earlier 30 s stall was the dead-control evaluate timeout, not GC),
and the clean confirmation route restores the last order so Back returns to the same
"Thank you" screen.

## 2026-12-16 — Final verification after GC restore, Studio keyed run

- Eval #15 (run `2026-12-15T22-45-34-187Z-674dd7`, final code, 30/46 calls cached): 13/14
  (93%), 16 findings all confirmed 3/3, 5.2 min, 46 calls (15 deepseek-v4p1-flash-1214-ultrafast,
  1 glm-5p3, 30 cached). Soak with forced GC restored reports listeners +21.2% over 12
  repetitions and its repro confirms 3/3. Only B02 missed; one confirmed finding is the
  weak "Apply price filter with empty inputs" dead-control (1/16 = 6% noise, under 30%).
- Studio-launched keyed run verified through the UI (Playwright, run
  `2026-12-15T22-44-15-538Z-b3d366`): Launch shows Explore/Mission/Chaos/Soak, a 20-step
  explore+chaos run completed with 12 model calls (8 served by deepseek-v4p1-flash-1214-ultrafast,
  4 cached), 4 findings, no page errors. Screenshots in `spikes/out/` (gitignored).
- Clean-app keyed run (`?bugs=off`, explore+mission+chaos+soak, `--allow-destructive`, run
  `2026-12-15T22-41-19-680Z-2294dc`): 88 steps, 10 surfaces, mission completed checkout,
  soak 0 signals, **0 findings, 0 confirmed** in 2.2 min.

## 2026-12-16 — Audit follow-ups: eval CLI, verdict loop, Studio wiring

Re-audited every item in the 15 Dec technical audit against the working tree. Most P0/P1
items were already fixed by the preceding remediation commits and the uncommitted Mission
work, and are now covered by tests: dead-control validation check uses non-waiting
`evaluateAll` (no 30 s selector timeouts), eval scores the verified repro `check` (one
finding per planted bug), invalid-submit state propagates from `settle.ts` to the detector,
per-detector repro assertions and shortest-trail `reproChain`, phase deadlines for
explore/mission/chaos/soak/pipeline/verify, Brain budget reserved per attempt with free
cache hits, all 30 PRD detectors and 12 chaos tactics, all 8 Brain tasks connected
(`guidance.ts` adds label-surface/classify-actions/form-fill), map screen and degradation
charts in Studio, HAR + per-finding clips/logs, login fixture, doctor via the Brain,
redaction of stored artifacts.

Remaining defects found and fixed in this pass:

- `gremlin eval` read `opts.mode` without declaring `--mode`, so the documented command
  always failed with "Choose supported modes." It now defaults to
  `explore,mission,chaos,soak`.
- Verdicts in `.gremlin/evals/verdicts.jsonl` omitted `detectors` and `origin`, so the
  triage calibration examples, per-detector precision and origin scoping never fired.
  `recordVerdict` now writes both (origin from the run's start URL) and redacts the row.
- "Ignore findings like this" was sent by the Studio but dropped by the server. The
  verdict endpoint now passes `ignoreSimilar`; a `not-a-bug` verdict with it checked
  merges the finding's dedupe key and up to three detector messages into
  `.gremlin/ignore.json` via `addIgnoreRules` (PRD 14.2.2). `ignoreRules` tolerates a
  malformed ignore file instead of failing a run.
- `POST /api/runs` dropped the Studio's session file; it is now validated (400 if
  missing) and passed through as `authFile`.
- Server-launched runs defaulted to Explore only and passed no deadline to verification;
  defaults now match the CLI (`explore,chaos,soak`) and `verifyRepro` receives the run
  deadline so Studio runs cannot overrun the time budget during verification.
- Added `packages/engine/src/review.test.ts` for ignore-rule merging, origin-scoped review
  history and per-detector precision.

### Follow-up after re-running the honest check-keyed eval

The first eval under the check-keyed scorer (run `2026-12-16T09-51-27-679Z-08590c`,
`--steps 120 --time 5m`) scored **6/14**, not the 13/14 claimed by the earlier loose
matcher. Diagnosed and fixed the regressions that caused it:

- The uncommitted CLI rewrite had flipped the eval's `allowDestructive` from `true` to
  `opts.allowDestructive === true` while dropping the option. PRD 17 says the demo
  configuration allows "Place order"; with destructive actions off, Checkout and Place
  order were filtered out of every surface, so mission could never finish checkout and
  B07/B08/B09 (and cart-dependent B02/B03) were unreachable. Eval restores
  `allowDestructive: true` for the demo (never for ordinary `gremlin run`).
- Replay steps (`rp_*` from explore `replayPath` and chaos/soak `goto`) were counted as
  `step.completed` against the global step budget. In the 120-step run, 46 of 64 explore
  steps were replays, so chaos stopped after 3 tactics and soak got 0 loops (B04 missed).
  `Engine.emit` no longer counts `rp_` steps against the budget/totals; they stay in the
  event log and flight recorder as navigation ticks. Because time-boxing now bounds each
  phase, the documented eval command no longer needs `--steps 120`; the default 250 steps
  with `--time 5m` lets explore use its 36% time share instead of stopping at 64 actions.
- `reproChain` shortened a trail to the graph path and dropped same-surface `fill`/`select`
  steps (they do not change the screen fingerprint). B05's 800 ms price-filter repro then
  replayed the click with an empty max-price field and failed 0/3. `reproChain` now keeps
  the recorded fills/selects on the offending screen from the same trail.
- Removed the bare `"clear"` pattern from `DESTRUCTIVE_PATTERNS`: PRD 9.4 lists "clear
  all", and the substring was marking the benign "Clear filters" button destructive.
- Tests added: `pipeline.test.ts` (same-surface inputs kept, long trails still shortened),
  `risk.test.ts` (denylist boundaries), plus the earlier `review.test.ts`.

### Follow-up after the 11/14 check-keyed run

Run `2026-12-16T09-56-15-539Z-6dbccf` (`eval --time 5m`, defaults) scored **11/14** in
4.9 min with 44 model calls, 17 findings (16 confirmed). The three misses had concrete
causes, fixed here:

- **B04 (soak loop selection).** `findLoops` allowed the same edge twice and did not
  require a loop to change screens, so `Apply price filter` clicked twice on the same
  screen won the only soak slot and filled the candidate cap before the dialog loop was
  visited. `findLoops` now skips self-loop edges and repeated actions in one cycle, so the
  preferred loop is `View details → Close` and the listener leak is measured.
- **B09 (back from confirmation).** Chaos history-abuse picked the header "Buggy Shop"
  brand link (matched `/shop/i`) instead of "Keep shopping", and the eval matcher required
  `/keep shopping/i` even though the confirmed check already proves a back failure on
  `/confirmation`. The tactic now prefers "Keep shopping" then explicit exit labels
  (`continue`, `back to`, `return`, `done`, `home`), and the B09 matcher accepts any
  confirmed `nav.back-broken` check whose route is `/confirmation` and whose landed
  surface differs from the expected one. Tested in `eval.test.ts`.
- **B02 (cart quantity zero → 500).** No tactic tried hostile numbers, and explore did not
  pop the cart quantity fill before its phase deadline. Added a `hostile-number` chaos
  tactic (PRD 9.7 hostile input: negative and huge numbers): it finds surfaces with
  numeric fills, restores state via the recorded trail if needed, and fills `0`, `-1`,
  `999999`, labelling each step `Fill "<field>" with <value>` so findings stay readable.
- The `a11y.violation` reproduction assertion now checks the specific violation for
  `html-has-lang` instead of always asserting an unnamed control, so the 404 page's
  missing `lang` finding reproduces honestly.
- Tests added: `soak.test.ts` (dialog loop beats repeated self-loop), extra `eval.test.ts`
  cases (B09 matching, one credit per planted bug).

### Follow-up after the 12/14 run (B04 fixed, B02 mis-routed)

Run `2026-12-16T10-02-29-705Z-4db4d0` scored 12/14 in 5.1 min with 20 calls; the soak
loop rewrite made B04 confirm (listeners +22.4%, R² 1.0, repro 3/3). The next run
(`2026-12-16T10-08-23-664Z-422e71`) scored 13/14 (B04 credited, 21 findings, 5.2 min,
15 calls). B02 was detected three times (quantity set to 0 → PATCH /api/cart 500) but
not credited, and the duplicate console findings pushed the unexpected share up:

- The `hostile-number` tactic's check carried `route: "/"` because the cart screen it
  reached after replaying a trail was not in the state graph, so the pipeline fell back
  to the start URL. The tactic now adds the observed surface to the graph, so the check
  records `/cart` and B02 matches.
- The browser's own `Failed to load resource` console error duplicated the `net.5xx` /
  `net.4xx` / `layout.broken-image` findings for the same response. `DetectorHost` now
  keeps those lines in `console.txt` but does not raise a separate `console.error`
  signal for them; the network/layout detectors carry the URL and status.

## 2026-12-16 — Cold-cache validation, stateful chaos replay, parallel verification

Re-ran the keyed eval with an empty `.gremlin/cache` (PRD says re-running an unchanged app
should be nearly free, but a cold run is the honest first-run experience). The first cold
run scored 10/14 and the earlier one 8/14 for concrete reasons, all fixed:

- **Verification now runs three findings at a time** (same pattern as triage/write-steps).
  Sequential verification needed ~90 s for 14–19 findings, so on a cold-cache run (more
  model latency before triage) the last five findings were left as unverified candidates.
  Parallel verification finishes in ~35 s and respects the run deadline.
- **Chaos stateful tactics rebuild cart-like state** (`gotoStateful`). Explore resets its
  trail on every replay, and placing an order clears the server cart, so a recorded trail
  that starts at "Cart" or "Checkout" no longer replays later in the run. For double
  submit, invalid form, history abuse and hostile numbers, chaos now prefers a trail that
  contains a state-building click (add to cart / buy now / add item); if none exists it
  replays the last state-building trail and then follows the graph path to the target
  screen. This fixes B07/B08/B09 repros that were flaky or not-reproduced on cold runs
  and lets the hostile-number tactic actually reach the filled cart (B02).
- **Hostile-number candidates prefer sub-pages** (non-root URLs such as `/cart`) over
  root-screen variants, and try up to three surfaces.
- **Phase time shares adjusted** for cold-cache model latency: explore 33%, mission 50%
  (cold mission-step calls are a few seconds each), chaos 64%, soak 72%, leaving the rest
  for triage and the parallel verification.
- **Triage prompt v4**: an optional input being empty does not excuse a dead action
  button (the model had occasionally applied the search/filter empty-input exemption to
  Apply coupon on a cold triage call). Prompt version bumped so old cache entries are not
  reused.

Result: cold-cache run `2026-12-16T10-54-30-024Z-e92fff` scored **14/14 (100%)** in
4.7 min, 145 steps, 69 model calls, 18 findings all confirmed, 4 unexpected (22%).

### Repro assertions poll for network responses

The warm variance run after the cold-cache fixes (`2026-12-16T10-59-20-433Z-3e9537`)
scored 13/14: B07 was found and detected, but its `form.accepts-invalid` repro came back
flaky (2/3). Under three concurrent verifications the 180 ms delayed order response
sometimes arrived after the script's fixed 450 ms wait, so `writes` was still empty when
the assertion ran. Network-based repro assertions (`net.failed`, `net.slow`, `net.4xx`,
`net.5xx`, `nav.404`, `form.silent-failure`, `form.accepts-invalid`,
`form.duplicate-submit`) now poll up to 2–5 seconds for the expected response/failure
before asserting. The same spec passed 3/3 when replayed standalone.

### Clean-app fixture: mobile nav CSS and history-abuse expected surface

Re-ran the clean app (`?bugs=off`, explore+mission+chaos+soak, `--allow-destructive`) with
the new chaos tactics and soak loops: 169 steps, 14 surfaces, 3 findings (2 confirmed).
Both confirmed findings were genuine CSS problems in the demo app itself at 360px — the
header nav links overlapped and their tap targets were under 24px — so the clean fixture
was not actually clean. `apps/buggy-shop/public/styles.css` now wraps the top bar/nav and
gives nav links a 28px minimum height and spacing (B06's nowrap product name is untouched
and still overflows at 360px).

The third finding (`nav.back-broken` after "Checkout", not reproduced 0/3) was a chaos
bug: history-abuse compared the post-Back surface with the *recorded* pre-click surface
id, which goes stale when server cart contents change during replay. It now compares
against the surface actually observed right before the click (`before.id`).

## 2026-12-16 — Validation runs: cold/warm, model-off, clean app, MCP, Studio, feedback loop

- **Cold-cache keyed eval** (`2026-12-16T10-54-30-024Z-e92fff`, empty `.gremlin/cache`):
  14/14 (100%), 4.7 min, 145 steps, 69 model calls, 18 findings all confirmed 3/3,
  4 unexpected (22%). After the repro polling fix, the final warm run
  (`2026-12-16T11-13-33-632Z-b4bf39`) scored 14/14 in 4.4 min with 14 calls, 17 findings
  all confirmed, 3 unexpected (18%). One intermediate warm run
  (`2026-12-16T10-59-20-433Z-3e9537`) scored 13/14 because B07's repro was flaky (2/3);
  network repro assertions now poll for responses.
- **Model-off eval** (`GREMLIN_BRAIN=off`, run `2026-12-16T11-09-37-753Z-5e8750`): 14/14
  (100%), 3.9 min, 173 steps, 0 model calls, 16 findings all confirmed, 2 unexpected
  (12.5%). The code-only fallback now matches the keyed recall under the strict scorer.
- **Clean-app check** after the mobile CSS fix (`.brand` min-height too) and the
  history-abuse expected-surface fix: `?bugs=off`, explore+mission+chaos+soak,
  `--allow-destructive`, run `2026-12-16T11-18-03-131Z-4e157d`: 162 steps, 14 surfaces,
  mission completed checkout, soak 0 signals, **0 findings, 0 confirmed** in 3.3 min.
- **MCP** (`spikes/mcp-check2.mjs`, `spikes/mcp-check3.mjs`): all six tools exercised.
  `gremlin_finding`, `gremlin_replay` and `gremlin_verdict` now take an optional `runId`
  (finding IDs repeat across runs) and the verdict tool accepts `severityOverride` and
  `ignoreSimilar`. A tiny `gremlin_run` (12 steps) completed with default modes and
  2 confirmed findings; a runId-scoped replay against the running app reproduced 3/3.
  The smoke verdict was removed from `.gremlin/evals/verdicts.jsonl` afterwards.
- **Feedback loop** (`spikes/feedback-check.mjs`, code-only runs on port 4321): an MCP
  `gremlin_verdict` with `ignoreSimilar` wrote a row with `detectors`, `origin` and
  `ignoreSimilar`; `.gremlin/ignore.json` received the dedupe key and message; the next
  run suppressed the finding (3 → 2 findings). Test verdicts/ignore file were restored
  afterwards so the real eval set stays untouched.
- **Studio E2E** (`spikes/ui-e2e2.mjs`, run `2026-12-16T11-24-14-101Z-aa3b08`): clock ticks
  every second, recorder grows live, findings rail/inspector render, keyboard `B` stamps a
  verdict, precision appears (`Precision 100% · 1 reviewed`), recorder scrubs, map and
  degradation views render (degradation shows the drift curve on the cold run), ledger
  renders with no page errors. Screenshots for the demo/submission are in `spikes/out/`
  (gitignored), including `nexus-usage-redacted.png` captured from the 69-call cold-run
  ledger with no key text present.
- Remaining non-automatable items: a genuine human review session by Danish (keyboard-only
  per PRD §20) and two real owned non-demo apps for the PRD §3.3 real-world check (the
  vendored TodoMVC copies are empty 404 bodies).

### control.dead repro stability and repro-generation tests

A repeat warm run (`2026-12-16T11-25-54-396Z-552058`) found B03 (Apply coupon dead) but
its `control.dead` repro came back flaky 2/3: the script snapshotted the "before" state
immediately after replaying lead steps, and under concurrent verification the cart page's
async render could land between the before and after snapshots. Generated scripts now
wait for two consecutive stable snapshots (150 ms apart, up to 4.5 s) before capturing
`before`, and compare `after` with the same `snapshotState` helper. Added
`packages/target-web/src/repro.test.ts` covering detector-specific assertions, network
response polling, and the stable-snapshot logic (51 unit tests total).

## 2026-12-16 — PIVOT (PRD v2.0): the model writes the oracle, code checks it

Agreed with Danish after a review of the PRD against the goal "a fast Nexus model reviews
the UI and finds broken functionality". The PRD now reads v2.0; the changes are in PRD
§1, §2.3, §3.1, §3.3, §5, §6.3, §8, §9.9, §10A (new), §11, §12, §14.3, §17, §18.2,
§19.7, §19.8 (new), §20, §21 and §23.

### What we found

1. **The model cannot originate a finding.** Every finding starts with a code detector.
   Triage only rejects or rewords (`packages/engine/src/pipeline.ts:107-131`), and clusters
   below the weight floor are made bugs without the model (`pipeline.ts:130`). The
   model-off eval (`2026-12-16T11-09-37-753Z-5e8750`) scored 14/14 with zero model calls,
   the same as the keyed runs. For a project judged on its use of Nexus, the model added
   no recall.
2. **There is no functional oracle.** The detectors see symptoms (exceptions, 5xx, 404,
   dead clicks, overflow, slowness, leaks). A wrong subtotal, a filter that lets the wrong
   items through, a quantity that is not saved, or a remove button that deletes the wrong
   row throws nothing and is invisible. The benchmark could not show this: each planted
   bug in `bugs.json` was chosen with a detector beside it, and the eval keys on that
   detector.
3. **14/14 is overfit to buggy-shop.** The entries above record about fifteen rounds of
   "B0x missed, adjust a tactic". Shop knowledge leaked into the tester despite the rule in
   `packages/engine/src/eval.ts`: the triage prompt names "Apply coupon" (B03,
   `packages/brain/src/tasks.ts:134`); the propose-missions prompt spells out a shop
   checkout (`tasks.ts:230`); the mission fallback is a hardcoded add-to-cart → checkout
   script (`tasks.ts:273`); chaos, frontier, explore and soak boost shop labels
   (`chaos.ts:82` `add to cart|buy now`, `chaos.ts:361` `keep shopping`, `frontier.ts:95`,
   `soak.ts:142`).
4. **The one model-driven mode mostly ran on the fallback.** `propose-missions` failed 2/2
   in both the cold run (`2026-12-16T10-54-30-024Z-e92fff`) and the final warm run
   (`2026-12-16T11-31-27-666Z-ed1780`): each attempt stopped at exactly 900 completion
   tokens (`maxTokens: 900`, `packages/brain/src/gremlin-brain.ts:149`), the JSON was
   truncated and parsed to null. The direct adapter reads only `message.content` and
   ignores `finish_reason` and `reasoning_content` (`packages/brain/src/adapters/direct.ts:44`).
   Across stored runs, 16 of 21 missions used the hardcoded journey. In the cold run 10 of
   29 triage calls were rejected for a category outside the enum. A mission's "done" is
   trusted and its success condition is never checked (`packages/engine/src/mission.ts:101`).
5. **Speed is not used.** About 70 calls at about 1.5–2 s median in a 4.7-minute run; the
   run is bound by browser settling and verification. A faster model would change nothing
   visible.

### What changes

- **Principle 1 becomes "the model writes the oracle, code checks it".** For each screen
  the model writes *probes* (named readings over the accessibility tree: the subtotal, the
  cart rows with price and quantity, the badge count, the listed prices) and *properties*
  over them: invariants (□P), action contracts ({pre} action {post} with `old()`
  values), eventually-properties and persistence-across-reload. A small JSON property
  language is evaluated by pure code in `packages/core` over recorded snapshots, so
  checking is deterministic, free, and retroactive over the whole trace. PRD §10A.
- **New Brain tasks:** `spec-surface` (probes and properties per new surface, grounded:
  probes that do not resolve are rejected and repaired once), `judge-step` (for a
  state-changing step no contract covers: was this right? returns a contract, which is
  then checked), `adjudicate` (a violation with its counterexample: app bug or wrong
  spec). `triage` stays for detector clusters.
- **Violations go through the existing repro and 3× verification.** The generated script
  replays the steps, captures the snapshot and evaluates the same property. A hallucinated
  oracle cannot reach "confirmed" unless the app really violates the stated, checkable
  claim in three fresh contexts, and `adjudicate` has to call it an app bug first.
- **Missions verify their outcome** with postconditions instead of trusting "done".
- **The benchmark gets a held-out functional set** (F01–F12, PRD §17): eight bugs in
  buggy-shop and four in a second, different small app (`apps/buggy-ledger`). They are
  written and committed *before* the checker is built, then frozen. No string from them
  may appear in the engine or prompts. Recall is reported with the model on and off; the
  difference is the measure of what Nexus contributes.
- **Shop-specific strings come out of the engine and prompts**, enforced by a test that
  greps `packages/` for demo-app labels.
- **Quick fixes:** raise the completion cap per task and treat `finish_reason: "length"`
  as a retryable failure; read `reasoning_content` only for diagnostics; map unknown
  triage categories to the nearest known one instead of rejecting; low-weight clusters
  stay candidates instead of becoming bugs automatically.
- **Budget:** default model budget rises from 150 to 400 calls per run; calls run
  concurrently with exploration (concurrency 8), and the ledger reports calls per minute.

### What this is not

It is not a proof that the app is correct. It is lightweight formal methods: an explicit
specification, checked by runtime verification over every state Gremlin reaches, with
search for counterexamples and machine-checked reproduction. Bounded by the states
explored and by the quality of the properties. The README must say so.

## 2026-12-16 (M6 step 1) — Held-out functional set F01–F12 frozen

Committed before any probe or checker code exists (PRD §17.2, §19.8). Manifests:
`apps/buggy-shop/functional.json` (F01–F08) and `apps/buggy-ledger/functional.json` (F09–F12).
`spikes/fbugs-check.mjs` drives each bug through the UI with `?bugs=f` (must be wrong) and
`?bugs=off` (must be right); all 12 pass.

Choices made while building it, which differ slightly from the PRD's wording:

- **Bug sets have their own switch.** `?bugs=` (and `BUGS=`) now takes `on` (default, both
  sets), `off`, `b` (detector set only) or `f` (functional set only), in both apps. `off` and
  `on` behave as before, so the existing B-set eval and clean-app check are unchanged.
- **F03** compares prices as text, so with a maximum of 50 two items above it appear (129 and
  210); with other maximums some items below it disappear. The PRD said "one item".
- **F05** is case-sensitive matching on name and description. A lower-case product name
  returns nothing unless the word also appears in lower case in a description.
- **F06** needed something to compare: the confirmation page now shows Items, Shipping ($5)
  and Total in every mode, and orders carry `itemsTotal` and `shipping`. The bug adds
  shipping twice. This changes the clean app's confirmation page (a flat $5 shipping is now
  charged); B09 is unaffected.
- **F07** updates the row, total and header count on the page and never sends the PATCH
  (for quantities above 0; quantity 0 still goes to the server so B02 is unchanged).
- **buggy-ledger** ("Trip Ledger") runs on port 4329 with four people (Asha, Arjun, Ben,
  Chen) and four seeded expenses that divide evenly, so F09 needs a new uneven expense.
  The total on the page is the total of the expenses shown (it follows the filter), so
  "total = sum of listed amounts" is true on the clean app. Delete is destructive by the
  denylist; F12 needs `--allow-destructive`.

## 2026-12-16 (M6 step 2) — App knowledge removed from the tester; B recall measured honestly

PRD §19.8 step 2: every string from the demo apps was removed from `packages/` (chaos
tactics now pick fields and controls by behaviour: a submit control, a 2xx write, an email
input type, a non-navigation button; the frontier boosts form submits instead of
"checkout"/"cart" labels; the coupon example left the triage prompt; `propose-missions`
has no hardcoded journey). `packages/engine/src/overfit.test.ts` enforces it: it collects
product names, people, routes and visible phrases from both demo apps and fails if any
appears in non-test code outside `eval.ts`. Against the old code it reports 14 hits.

Results on buggy-shop with `--bugs b` (detector set B01–B14), all with these changes:

| Run | Recall | Notes |
|---|---|---|
| Before cleanup (commit cce63a6) | 14/14 | with shop-specific labels in chaos, frontier and prompts |
| After cleanup, keyed | 7/14 | explore spent 39 clicks on repeated "View details" and never filled the cart; the mission went to a product dialog |
| After crawler fixes, keyed | **12/14** | 4.9 min, 153 steps, 36 model calls |
| After crawler fixes, model off | 10/14 | 5.0 min, 141 steps, 0 calls; also misses B02 and B07 |

The crawler fixes are general, not app knowledge:

- **Global novelty in the frontier**: an action already performed on another screen loses
  40 points, and a control repeated down a list (same role and name) loses 25 per extra
  copy after the first two. One "View details" per list, not 39.
- **Site navigation ranks below a screen's own controls** (−15 for controls in
  nav/header/footer).
- **The mission map lists controls not yet tried** per screen, so journeys can go where
  explore did not.
- **Search term from the page**: the default search value is a word of four or more
  letters from the screen's own headings or list items, not a fixed word, so a search
  actually returns results.

On the detector set the model is worth two bugs (B02, B07: it fills the cart and the
checkout form on its mission). That gap is the point of v2: on the functional set the
model is expected to matter much more.

The two keyed misses (B01, B03) were *found* and then not reproduced (0/3) by their repro
scripts, a replay problem, not one of reach. To fix in step 7.

## 2026-12-16 (M6 step 3) — Property language as built

The evaluator in `packages/core/src/spec.ts` follows PRD §10A with these differences, all
small and all checked by `spec.test.ts`:

- **Probe selection is a list of steps** (`select: [{role, name, nameMatches,
  textMatches, attr, nth, sibling}]`), each searching the previous matches' descendants,
  instead of `path` + `match`. It is simpler for the model to write and covers both.
  A `read` may descend with its own `select`, which replaces `from: "child"`.
- **`{target: "text"|"money"|"number"}`** reads the visible text of the row, list item or
  card that contained the control the action used, captured before acting. Without it a
  contract cannot say "*that* row is gone" for a control repeated on every row.
- **`within`** (element is contained in a value) joins `includes`; **`len`** joins the
  unary ops.
- The zod schemas live in `spec-schema.ts`, so `aria.ts` and `spec.ts` have no
  dependencies and their compiled code is inlined into property repro scripts.
- Each step stores `state-before.txt` and `state.txt` (full, redacted) and the
  observation carries both, the URLs and the target text.
- `spec-surface` runs once per new surface, at most 3 times per URL path and 16
  properties per path; it is told the claims already written for that path.
- `persists` reloads once per property per run, right after the first matching action.
- Violations at replay steps (`rp_`) count in the statistics but raise no signal: no
  repro script can be generated for them.

## 2026-12-16 (M6 step 4) — First property runs

**Run 1** (buggy-shop, `--bugs f`, keyed, 4.4 min, 113 steps, 48 calls): 25 properties
written on 5 surfaces, 1 unbound, 6 violated, 7 never exercised. Adjudication retired 3
as wrong, each for a reason a reader can check (a count read from a stale element; a
dialog title compared with the whole row text; a price read from "192 pages"). Three
property findings, none confirmed:

- *Order total doesn't match items plus shipping* (F06): reproduced 2/3. The third attempt
  checked the checkout page because the order request was slower than the settle wait.
  Fix: an invariant's script waits until the page reaches the property's screen, and the
  snapshot must be unchanged across three reads 200 ms apart.
- *Stationery filter shows a mountaineering boot* (F04): 0/3. The script replayed a
  shortened path (search "test", then the category) that empties the list. Fix: property
  scripts replay the exact recorded trail, not the shortest graph path.
- *Cart still shows 1 item after the order is confirmed*: **a real bug in the demo app
  that was never planted.** The confirmation is rendered with `pushState` and the header
  count is not refreshed, in every mode. Fixed in `apps/buggy-shop/public/app.js` so the
  clean app is clean. This is the first bug Gremlin found that its authors did not know
  about.

The main loss was model output, not the checker: 14 of 22 `spec-surface` calls failed
(9 truncated, 5 with the answer only in `reasoning_content`), so the cart screen was
never specified and F01, F02, F07 and F08 were never checked. See `docs/spikes.md` (M6,
reasoning effort) for the caps chosen. `judge-step` was added in the same step.

**Run 2** (same settings, with `judge-step` and the new caps; 5.1 min, 133 steps, 51
calls): 45 properties, 40 active, 5 unbound, 8 violated, 15 never exercised; 3 retired as
wrong. `judge-step` looked at "Fill Quantity … with 0", said the total should have dropped
and did not, and wrote that contract; code confirmed it 3/3 (F01). Five property
findings, three confirmed, all three the same F01 event under different claims.

The eval credited one of them to F02 because its claim mentions the header count, but
F02 is about Remove and that finding never pressed Remove. **F02's match rule now also
requires the action to match `remove`** (as F08's does). This makes the frozen rule
stricter, never looser, and is recorded here because it was changed after seeing a
result. Honest score for run 2: **1/8** on buggy-shop. Property findings broken by the
same step now merge into one finding.

**Run 3** (with page-grounded form values, the counterexample bonus and exact-trail
repros; 4.2 min, 116 steps, 57 calls): 34 properties, 29 active, 4 violated, 2 retired as
wrong (both with sound reasons). One confirmed finding: *Cart count remains 2 after the
cart becomes empty*, reached by Remove: F02, honestly. **1/8.**

Across runs 1-3 the oracle has caught F01, F02, F04 and F06 at least once (F04 and F06
in run 1 before the repro fixes), but never more than one per run. What limits recall now
is reach and variance, not the checker: each run reaches a different part of the shop's
state space (two different items in the cart, a quantity of 2 or more, a typed maximum
price followed by "Apply") in the time left after the detector phases.

## 2026-12-16 — Agreed with Danish: shadcn shop, desktop target later, contract phase

1. **A third demo app, `apps/market`**: a shadcn storefront (Vite, React, Tailwind v4,
   Radix portals, sonner toasts, skeleton loading, seeded latency, per-session cart,
   stock, promo, shipping and tax). It sits alongside buggy-shop, which stays the frozen
   detector-set regression. Its 10 functional bugs (set M) are planted by a separate
   agent and sealed: the tester's author does not read `apps/market` source or
   `apps/market/functional.json` before the first measured eval, and that first run is
   reported as the held-out number.
2. **Desktop targets move from non-goal to a post-M6 milestone (M7)**: a Windows target
   that reads the UI Automation tree into the same node format as ARIA snapshots, so
   probes, properties, checker and adjudication carry over; tested on a small desktop app
   we build, inside Windows Sandbox; Electron through Playwright. Screenshot-and-coordinate
   computer use is only a fallback for apps without an accessibility tree. Checked on this
   machine: UI Automation is reachable from PowerShell with nothing installed.
3. **Contract-exercise phase**: after explore, each active contract is exercised at least
   twice from different states (PRD §10A.6), with about 25% of run time taken from chaos
   and soak. Detector recall is re-measured afterwards.

## 2026-12-16 — Exercise phase measured; first sealed run on Thimbleoak

**Exercise phase on buggy-shop** (keyed, one run each, so single-run noise is large):

| Config | B (detector) | F (functional) |
|---|---|---|
| Before exercise (run 3 / crawler fixes) | 12/14 | 1/8 |
| Exercise, explore .30 / mission .42 / exercise .58 / chaos .68 / soak .74 | 8/14 | 0/8 (two findings flaky) |
| + serial verification of server-writing findings, explore .33 / mission .47 / exercise .55 / chaos .69 / soak .76 | 9/14 | **2/8** (F01, F06, both 3/3) |

The flaky property findings passed 3/3 when replayed alone: three repro scripts verified in
parallel against buggy-shop's single global cart corrupted each other. Findings whose
trail wrote to the server are now verified one at a time. Exercise itself did little
(2 contracts, 4 runs): replaying a whole trail costs 20-30 steps. Five property findings
were left unverified when time ran out, three of them the same F01 event: findings with
the same screen, kind and triggering control now merge.

**Thimbleoak, first measured run (the held-out number).** `--app market --bugs on`, keyed:
**0/10**, 5.2 min, 75 steps, 87 calls; 38 properties, 35 active, 4 violated, 17 never
exercised. Clean run (`--bugs off`): **0 confirmed property findings**. The eval prints
the bug descriptions, so the M set is no longer sealed after this run.

Why it found nothing, from the run log (not from the app's source):
- 14 of the 17 screens found were product pages. A variant choice or a quantity change
  makes a new fingerprint, and explore finishes the current screen before leaving it, so
  it never reached the cart, checkout, account or saved pages.
- Product URLs use slugs (`/product/<slug>`), which `scopePathOf` does not treat as a
  parameter, so each product was a different "screen" and was specified separately.
- 1.7 s per step (seeded latency, skeletons) against about 0.5 s on buggy-shop.
- 14 clicks on links with no accessible name ("Click \"link\"").

The detector side reported accessibility findings on the clean app (radios and
checkboxes without accessible names, confirmed 3/3). They may be real defects of the
app; not checked against its source.

## 2026-12-16 — Crawler fixes for a component-library app (Thimbleoak)

Each change is a general crawler rule; none reads or names the app's bugs. Single market
runs after each change (bugs on, keyed), by how far the crawl got:

| Change | Reached | Mission |
|---|---|---|
| URL templates (`/product/:slug`), live regions ignored | `/`, one product, `/saved` | add to cart |
| Coverage first: unseen page types +60, stay bonus capped at 8 actions | + `/account` | stuck on variant radio |
| Names follow layout (`innerText`), replays open known URLs directly | same | add to cart, then the model reasoned past its cap |
| Guidance in the background; truncated answers retried without reasoning; disclosure controls (`aria-expanded=false`) get the coverage bonus; digits ignored in control keys | same | add to cart |
| Controls inside `aria-hidden`/`inert` skipped (behind a modal) | + `/cart`, `/checkout` | stuck on the State select |
| ARIA comboboxes and listbox options, name from content | same | ran out of phase time mid-checkout |

Notes on the less obvious ones:
- **URL templates.** Three or more sibling links that differ only in their last segment
  become one page type; root-level pages are never grouped. Template instances share a
  fingerprint built from roles only, and properties are scoped to the template.
- **`innerText` names.** `textContent` glued block-level children ("5.5 qt$159.00"), so
  the role locator matched nothing; Playwright's accessible name has the space.
- **Truncation retry.** On the second truncation the model had written 25k characters of
  reasoning and no answer. The retry now sends `reasoning_effort: "none"` (accepted by
  Nexus, see spikes.md) instead of only doubling the cap.
- **`aria-hidden`.** With the account menu open, the rest of the page is `aria-hidden`.
  The cart button was clicked there (which only closes the menu), counted as tried, and
  never clicked again from a plain screen.
- **Listbox options.** Only the first, middle and last option of an open listbox become
  actions (51 states otherwise).

**Phase split changed** to explore 0.30 / mission 0.55 / exercise 0.60 / chaos 0.70 /
soak 0.76. A full purchase is about 16 mission steps at ~4 s each; the 42 s mission phase
ended it mid-checkout. Exercise drops to 5% of the run until the repeated measurements
below decide whether it stays.

## 2026-12-16 — Studio packaging and brand (agreed with Danish)

1. **Packaging: local web app.** `gremlin studio` serves the Studio on localhost and opens
   the browser. No Electron wrapper (PRD §21 item 4 default kept).
2. **Brand: new direction**, replacing the §16 "hangar log" language. Three directions
   were drawn on the same run screen (A Black Box, B Proof Sheet, C Mischief); the
   chosen one will be implemented through tokens across every Studio component, and
   §16 updated to match.

## 2026-12-17 — Studio brand and layout chosen (agreed with Danish)

- **Brand: direction D, "natural neutral, concentric"**, from Danish's three references: the
  dashboard for round nested layout, the Natural Neutral sheet for colour, type and icons
  (extracted with the extract-taste skill into `taste/natural-neutral/`), and the dark tile of
  the dark reference for dark mode. PRD §16.1–16.6 rewritten to match; tokens in
  `apps/studio/src/index.css`. Fonts are Mulish and JetBrains Mono, self-hosted via
  `@fontsource-variable`.
- **Layout v2**, from Danish's comments on the canvas: the activity area (screen plus agent)
  is the largest thing; findings move to one right panel with Bugs / Review / Cleared /
  Report tabs; the flight recorder is a bottom widget that can be turned off; the top bar is
  slimmed to 52px and carries the run's navigation, status and actions.
- Not yet restyled: the static HTML report (`packages/engine/src/report.ts`) still uses the
  old look.

## 2026-12-17 — buggy-shop regression after the crawler fixes, and its causes

measure-2 (B ×3) scored 7, 5, 6 of 14, against 9–12 before the Thimbleoak crawler fixes.
Read from the run events, not guessed:

1. **Repeated row controls were starved.** Coverage-first explore caps the stay bonus at 8
   actions, so "View details" ×13 competed with new screens; the novelty penalty counted
   clicks, so replays of the same row looked like many tries. Runs opened 3 distinct rows of
   13 (old runs: 13). Now: novelty counts distinct copies, 3 copies run at full priority,
   picked spread out (first, last, middle) like listbox options.
2. **An a11y violation was merged into the 404 finding.** Clusters that fire on exactly the
   same single step merge; a missing `lang` on the 404 page joined the 404. a11y.* and
   layout.* signals describe the screen, not the action, and no longer merge.
3. **A broken image took the 404 route.** It was first seen after "Back to the shop" from
   /shipping, and the finding's route was the step's start screen. Screen-level signals now
   record the URL of the screen they were seen on.

## 2026-12-17 — Bun replaces pnpm (Danish's request)

- **Bun 1.3 is the package manager and script runner**: `bun install`, `bun run build`,
  `bun run test`. Workspaces moved from `pnpm-workspace.yaml` to `package.json`
  (`packages/*`, `apps/*`); `bun.lock` replaces `pnpm-lock.yaml` (migrated, so resolved
  versions did not change). `bunfig.toml` sets the isolated linker, the strict layout pnpm had.
- **Node stays the runtime** for the CLI, the server, Playwright and Vitest: Playwright's test
  runner is not supported under Bun, and keyed runs use `node --env-file=.env`. Bun runs
  package scripts with Node because their bins have Node shebangs.
- `playwright` added as a root dev dependency: the spikes import it from the repo root, and
  the isolated layout no longer exposes a dependency of `packages/target-web` there.

## 2026-12-17 — The model sees the screen; live view; two caches (Danish's decisions)

- **Vision on by default.** Danish chose for the model to see the UI. `judge-step` and
  `spec-surface` attach the step's after-screenshot (PNG from the run folder); every other
  task stays text. `GREMLIN_VISION=off` turns it off. Before this, the flag was passed to
  the browser target but no task ever attached an image, so the model never saw a screen.
  If a request with an image is refused (4xx other than 429), the retry goes without it.
- **Answer cache keyed without the local port.** The model still sees the full address
  (Danish: keep the host and port in what the agent sees). Only the cache key replaces an
  address on this machine (localhost, 127.0.0.1, [::1], 0.0.0.0, any port) with a
  placeholder, and a cached answer gets this run's address put back. Screenshots are not in
  the key. Cause found: the snapshot text carries each link's full URL, so the same app on
  port 4319 instead of 4399 missed on every question.
- **Provider prompt cache measured.** Fireworks caches prompt prefixes by default (cached
  input is discounted, 50% by default, per docs.fireworks.ai/guides/prompt-caching). Each
  request now sends `prompt_cache_key: gremlin-<task>` so one task's requests share a
  prefix, and the ledger records `usage.prompt_tokens_details.cached_tokens`. The Ledger
  shows "answers reused" (local) and "prompt cached by provider" (tokens) separately.
- **Live view in the Studio.** Following a live run, the activity area shows the browser
  itself, streamed with Chromium's screencast (`Page.startScreencast`, JPEG, acked per
  frame; confirmed in playwright-core's protocol types) and relayed by the server at up to
  ~12 frames a second over SSE (`/api/runs/:id/live`). Frames go straight to a canvas, not
  through React, and are never stored. Step screenshots remain for looking back. This is
  the approach hosted browser tools use for watching an agent; Playwright's UI mode uses
  per-action snapshots instead, which is what the Studio had.
- **Studio rendering.** Run state lives in a store outside React with per-slice
  subscriptions; events apply once per frame. Measured on a live run: the right panel and
  shell do not re-render; the top bar changes only its clock text.
- **judge-step completion cap 2,500 → 6,000.** Across eleven earlier runs about half of
  judge-step calls failed, every time by reasoning past the cap (8–12k characters) and
  returning no JSON. spec-surface already used 6,000 and does not fail this way.

## 17 Dec 2026: Gremlin as an MCP tool for any agent; the gremlin-test package

Danish approved docs/plan-mcp-and-install.md, chose the name `gremlin-test`, and asked to pack
but not publish, and to target OpenCode first. Built as planned (PRD §15.1, 15.2, 15.3, 15.4),
with these differences from the plan:

- **No `queued` state.** Nothing queues: one run at a time, and a second start returns
  `busy`. The states are starting, running, finishing, stopping, completed, stopped, failed.
- **No `brain-unavailable` error.** *(Superseded later the same day by "Gremlin is a harness
  for coding agents, always with a model": a model is now required to start anything, so this
  path no longer exists; see PRD §15.1 "A model is required".)* A run without a key was to
  still work on its detectors, with `gremlin_run` reporting `model: on|off` instead of
  failing. `invalid-input` was added for arguments the server rejects.
- **Errors carry no structured content.** The SDK client validates `structuredContent`
  against the output schema even on error results, so an error object there broke the call.
  The code goes in the text: `Error [busy]: ...`.
- **`gremlin_wait` defaults to 45 s.** The SDK client cancels a request after 60 s by
  default; a 120 s wait timed out in the first test.
- **The package layout.** `bundleDependencies` worked with npm but Bun tried to fetch the
  bundled `@gremlin/*` packages from the registry. The internal packages now ship under
  `lib/` with their imports rewritten to relative paths.
- **Replay from an installed package.** Repro scripts sit in the user's `.gremlin/` folder and
  import `@playwright/test`, which is beside Gremlin, not above the script; the runner now
  gets `NODE_PATH` pointing at it.
- **Port check by connecting.** On Windows, binding 127.0.0.1 succeeded on a port another
  server held on all interfaces (Thimbleoak on 4320). The server now skips any port that
  answers a connection.
- **Step count.** The run summary counted replay steps (`rp_`), which the engine's budget
  does not; status showed 58 of 30 steps. It now uses the engine's rule.
- **Target addresses.** Through MCP, only local addresses unless listed in
  `GREMLIN_ALLOW_ORIGINS` (AGENTS.md: only apps Danish owns).
- **`.env` support.** The CLI takes `GREMLIN_` lines from the project's `.env` when the
  environment does not set them. The key is still read from `GREMLIN_LLM_API_KEY` only.
- **OpenCode 2.5.1** writes `mcp.servers.<name>` with `type: "local"` and a `command` array
  (seen from `opencode mcp add`), and reads it from the project's git root: `init` warns when
  there is no git repository.

Verified: 9 MCP tests (a real SDK client, the real server, the demo shop, no model calls);
the install test with npm and with Bun, 12 checks each; and OpenCode's own agent
(`nexus-fireworks/auto`) driving run, wait, findings and finding on buggy-shop from a folder
with only the tarball installed.

## 17 Dec 2026: buggy-shop redesigned as "Larch & Co.", with a support chat (Danish's request)

Danish asked for the demo shop to look like a real product and to have a chat UI, before
Gremlin is tried on his other projects.

- **Look.** New markup and styles: announcement bar, sticky header with a cart pill, a hero,
  a filter bar, product cards with drawn SVG pictures (no image files), a two-column product
  dialog, a cart with an order summary, a checkout with the order beside the form, and a
  styled 404. The brand is "Larch & Co."; the folder and package keep the buggy-shop name.
- **Bugs unchanged.** B01–B14 and F01–F08 keep their code, labels, ids and the cart's cell
  order. `spikes/fbugs-check.mjs` passes all twelve functional checks (it now trims the name
  cell, which holds the picture too). At 360 px the long name still overflows with bugs on
  (scrollWidth 664) and not with bugs off (360). The overfit guard passes.
- **One fix.** After a search, the new cards' "View details" buttons had no click handler
  (never a planted bug). They do now.
- **Support chat.** A launcher ("Chat with us") opens a panel with a message log
  (`role="log"`), suggested questions, a typing indicator and replies from `POST /api/chat`
  (fixed rules, 0.5–0.9 s delay). It is in neither bug set. The panel minimises when the page
  changes.
- **Eval, model off, `--bugs b`, 5 min.** First run 5/14: Gremlin opened the chat, the panel
  stayed open across pages and covered Checkout, Apply coupon and the footer links, so clicks
  timed out and replays failed. With the panel minimising on page change: **9/14**, 114 steps
  (last recorded on the old design: 10/14, 141 steps). Clicks on the footer links still time
  out while the chat is open on that page.

Open: Gremlin does not close an overlay that covers its target and reports the timeout as a
finding ("did not complete"). Real sites with chat widgets will hit this.

## 17 Dec 2026: Gremlin is a harness for coding agents, always with a model, with design review (Danish's direction)

Danish: Gremlin must never run without a model; it is primarily a harness that a coding agent
uses to test the UI it is building, during development, on local apps (deployments come much
later). The live view must show only what really happens. Playwright alone has no taste, so
Gremlin should review the visual design with proper guardrails. His answers to the four
questions: (1) both modes, agent-driven steps first, Gremlin's own runs second; (2) ask for
design tokens or references at init; (3) Gremlin's own vision model reviews with a critic
prompt, and the screenshot also goes to the agent; (4) design issues get their own Studio tab
and report section.

- **Model required.** `run` and `eval` exit 2 without a key, with `GREMLIN_BRAIN=off` or with
  `--llm-calls` below 1. The server refuses runs and sessions without one (`no-model`, 412).
  Tests inject a stand-in adapter (`new RunManager(dir, { adapter })`) that answers nothing
  usable, so they exercise the code-only fallbacks without a key.
- **Honest live view.** The 450 ms "Looking" timer is gone. The cursor label comes from
  `step.started` (now with `actor`: agent, model, rules or replay) and from `model.started`
  (new: sent just before a request goes out, with the task and whether a screenshot is
  attached) and `model.call`. The scan band shows only while a request with a screenshot is in
  flight. In explore, chaos and soak the rules choose steps, and the label says so.
- **Agent sessions** (`modes: ["agent"]`): `gremlin_open`, `observe` (text, action ids, new
  signals, a screenshot as image content), `act`, `flag`, `finish`. Every step is recorded and
  checked like any other. A flag is an `agent.flagged` signal with a check (text, element,
  count, value or url, stating the correct behaviour); triage takes it as a bug without asking
  the model, and the repro script asserts the check, so a wrong claim is refuted by replay.
  Sessions finish after 10 idle minutes.
- **Design review** (PRD §15.5): measurements first, then a model review that may only cite
  them; unmeasured observations are opinions, kept apart. Design review has its own 8% share of
  the call budget, taken from spec (25→22%), judge (25→22%), adjudicate (12→11%) and triage
  (12→11%), so judging steps cannot spend it. Runs Gremlin drives review up to 3 pages after
  exploring; `eval` sets this to 0, since it scores functional bugs.
- **On the demo shop** (one model call, no reference): first version measured 3 facts; the
  model judged the 17px wordmark intentional, raised the near-white and the 2 px control-height
  mismatch, and listed the broken product image and the overflowing boot title as opinions,
  plus a false "footer cut off" (the screenshot stops at 2400 px). Broken images and text
  spilling out of its box are now measured facts, and the prompt says where the screenshot
  stops. Second probe: both planted bugs became high-severity measured issues with concrete
  fixes, the wordmark was still judged intentional, and the false opinion was gone.
- **MCP:** 17 tools (`gremlin_design`, `gremlin_design_reference` added). Error codes add
  `no-model`, `closed`, `step-failed`.

Open: the design reference is read from token files with simple parsers (CSS custom properties,
`font-family`, Tailwind `fontFamily`/`borderRadius`, JSON tokens by key name); a project whose
tokens live elsewhere (CSS-in-JS, a Figma export) should use notes or reference pictures for now.

## 17 Dec 2026 (later): backend hardening from the MCP audit — run ids, session abort, honest interrupted runs

Danish had a second agent audit the MCP backend, ran the audit's three repro scripts (all
reproduced), corrected its overstatements, and passed the corrected brief. What changed:

- **Run ids are validated.** Every run id that reaches the file system is checked against
  `isRunId()` (`/^[A-Za-z0-9-]+$/`, which matches every `RunStore.newRun` id exactly); a bad id
  is "no such run" (404), never a path. The `/artifacts` guard now uses the `path.relative`
  check `setDesignReference` already used, instead of `startsWith`. `GET /api/report/:id` no
  longer writes anything (it serves an existing report or 404s); the Studio's Export button
  POSTs `/api/runs/:id/report` with the token and opens the returned URL. The server also
  refuses any request whose Host is not 127.0.0.1, localhost or [::1] (DNS-rebinding guard).
- **A session that fails to start no longer hangs.** `AgentSession.abort(reason)` rejects every
  queued command; `startRun` calls it with "The app did not load at <url> (<error>). Is the dev
  server running?" when the engine fails, and `requestStop` calls it too. `gremlin_open` checks
  that the app answers (the same check as `/api/check`) before starting and returns
  `invalid-url` with that message. MCP server calls now time out (120 s for agent commands and
  replays, 30 s otherwise) and a timeout is `step-failed`, not `server-unavailable`.
- **Interrupted runs are shown honestly.** `RunStore` writes `running.json` (pid) at run start
  and removes it at finalize/close. A folder without `run.json` is `running` while that pid
  lives (an in-flight CLI run, say), and otherwise `failed` with "interrupted: Gremlin stopped
  mid-run" plus the count of signals that were never triaged. `startedAt` comes from the
  timestamp in the run id (folder mtime is the run's *end*), and a finalized run's `endedAt` is
  `startedAt + totals.durationMs`. A `stop-requested` run read back from disk says `stopped`,
  matching the live summary.
- **Smaller fixes.** `gremlin_observe` is honestly annotated (it advances the signal cursor
  and writes a file, so not read-only, not idempotent). `forbidden` joined the MCP error codes
  (and PRD §15.2's closed set); an agent command for a missing run is `not-found`. The MCP
  client finishes the sessions it opened when its stdio transport closes, and frees a finished
  run's in-memory event buffer 60 s after it ends. `/api/check` probes only addresses
  `checkTargetUrl` allows. A 404 from a server running a different version says so instead of
  "not found". `gremlin_design` attaches the outlined crops and the screenshot only when it is
  under ~1 MB (its path is returned either way).

Verified: the three audit repro scripts are now vitest tests (`packages/server/src/server.test.ts`,
`packages/core/src/store.test.ts`): every traversal request 404s and nothing is written outside
`.gremlin/runs`; a session that cannot start rejects within seconds with the reason; interrupted
runs read as `running`/`failed` as above. Full suite, `bun run build`, and
`node scripts/install-test.mjs` pass.

Second review pass (same day): corrupt/partial JSON in a run folder (a crash mid-write) no
longer throws from `readSummary` or the read routes — `run.json`, `running.json`,
`findings.json`, `graph.json`, `ledger.json`, `design.json` are read through a tolerant helper;
interrupted summaries count the steps and screens the run got through; a run folder whose
start failed records `Run failed: <reason>` so it reads as failed, not interrupted; the events
stream 404s for unknown runs instead of holding an SSE connection open; replay with a
malformed `runId` is `not-found` (not `no-repro`); `gremlin_design` caps total attached images
at ~3 MB (1 MB each) and lists what was omitted.

Open: how the PRD's "recall with the model on minus recall with the model off" (§3.3) should be
measured now that the CLI refuses to run with the model off and `--compare-brain` was never
built — waiting on Danish's decision.

**Decided (Danish, 17 Dec 2026):** the headline number is measured with `gremlin eval --brain off`
— eval alone may run code-only, to measure what the model adds; `run`, the server and agent
sessions keep requiring a model. PRD §17 updated (`--compare-brain` was never built).

## 17 Dec 2026 (evening): v2 eval baseline measured with `--brain off`

Default budgets (5 min, 250 steps, 400 model calls), warm cache, one run each. The market run
was killed mid-verification by a tool restart once (its folder then read as `failed /
interrupted` with its step count — the new honest-summary path in the wild) and re-run.

| Run | Result | Wall clock | Steps | Model calls |
|---|---|---|---|---|
| buggy-shop `--bugs f` (model on) | F **1/8** (F06) | 5.2 min | 138 | 103 |
| buggy-shop `--bugs f --brain off` | F 0/8 | 3.9 min | 113 | 0 |
| buggy-ledger `--bugs f` (model on) | F **2/4** (F10, F12) | 4.0 min | 46 | 56 |
| buggy-ledger `--bugs f --brain off` | F 0/4 | 3.9 min | 40 | 0 |
| buggy-shop `--bugs b` (model on) | B **8/14** (57%) | 5.2 min | 116 | 98 |
| market `--bugs on` (model on) | M **0/10** | 5.2 min | 77 | 73 |
| buggy-shop `--bugs off` (model on) | 0 confirmed property findings | 5.2 min | 139 | 78 |
| buggy-ledger `--bugs off` (model on) | 0 confirmed property findings | 5.2 min | 81 | 65 |
| market `--bugs off` (model on) | 0 confirmed property findings | 5.2 min | 74 | 68 |

Against PRD §3.3 / §19.8: functional recall with the model on is **3/12** (target ≥7/12); the
model-on-minus-off difference is **3** (target ≥6; model off is 0/12 as expected, no
properties); B recall is **8/14** (target ≥12/14; missed B01, B03, B04, B07, B09, B11). Met:
0 confirmed property findings on all three clean apps, every run under 6 min, at most 103
model calls. Market's sealed set stays at 0/10.

Notes from the logs: buggy-shop F misses are all cart/filter/checkout flows (F01–F05, F07,
F08); its run produced one confirmed property finding (F06) and one candidate functional
finding (coupon). The chat widget's overlay keeps showing up as a confirmed layout finding and
covers targets (the open item from the buggy-shop redesign). Market spends its 5 min on
product pages (1.7 s/step), reaching 18 screens and 77 steps.

## 17 Dec 2026: market UI built out on shadcn primitives (Danish's request)

Danish asked for the buggy shop's UI to be updated with shadcn and proper styled components.
Per the 2026-12-16 decision (buggy-shop stays the frozen detector-set regression; the shadcn
shop is `apps/market`), the work went to `apps/market` and buggy-shop was left untouched.

- **New shadcn primitives** in `apps/market/src/components/ui/`: `alert`, `breadcrumb`, `empty`
  (new-york style, matching the existing files; `EmptyTitle` accepts `asChild` to keep headings).
- **Header:** mobile navigation via a left `Sheet` ("Open menu"); desktop nav, account menu,
  cart sheet and announcement bar unchanged.
- **Screens:** structured footer (Shop / Account columns); active-filter chips and `Empty`
  no-match state on the catalog; `Breadcrumb` and an `Alert` shipping note on product; `Empty`
  states on cart, checkout, saved, account orders and 404; numbered step cards and inline error
  icons on checkout; success `Alert` on the order confirmation page.
- **Bugs unchanged.** No store/server/bug logic touched and every trigger string, label,
  `data-testid` and aria-label kept. Verified in Playwright (24/24 checks): all ten M-bugs
  reproduce with bugs on (M01 sort breaks after Load more; M02 5 vs 1 card; M03 stock frozen
  on variant change; M04 discount frozen at −$2.20; M05 wrong variant removed; M06 Express
  $14.95 with unchanged total; M07 account total $22.00 vs confirmation $29.77; M08 stock
  14→13 after buying 3; M09 saved item returns on reload; M10 plus-address rejected). With
  `?bugs=off` the matching clean behaviours all pass (sorted pages, count matches, stock
  follows variant, discount −$4.40, total follows shipping, account total matches, plus
  address accepted, saved remove persists). No horizontal overflow at 390 px on any route;
  no console errors or warnings.

## 17 Dec 2026: overlays, covered clicks, contrast from pixels, off-screen content, dev servers

Danish asked for the false findings from the first GhostUI docs run
(`ghostui/.gremlin/runs/2026-12-17T12-34-09-534Z-4aaf68`) to be fixed in Gremlin. That run
opened the search panel (a fixed full-window layer, no dialog markup), never closed it, and
spent 8 of 17 explore steps on 5 s timeouts against sidebar links behind it; three
"confirmed" findings (GR-003/005/006) were its own covered clicks, replayed. Changes:

- **Visual modals** (`domfacts.ts`): a fixed layer covering ≥90% of the window that is on
  top at most of 16 sample points, while some control outside it is covered, counts as an
  open dialog. Only its controls and Escape are offered (PRD §9.3).
- **`a11y.escape-not-closing`** (weight 0.6): Escape leaves open a marked-up dialog, or a
  panel whose text says Esc closes it. Repro asserts the panel is still there after Escape.
- **Covered clicks**: before a click the target is checked with `elementFromPoint` (inside
  its own shadow tree when it has one), scrolled to the centre once, and if still covered the
  step fails at once with "covered by …" and raises nothing (`control.timeout` is not raised
  for covered targets or "intercepts pointer events").
- **Overlap check** (`layout.ts`): with a full-window layer open, controls outside it are
  behind it and are not compared with the panel's (it produced GR-007 in the rerun).
- **Contrast from pixels** (`pixels.ts`, no new dependency): candidates from computed styles
  (failing pairs, translucent or faded text, text over images or gradients; at most 16 per
  page) are shot with the text drawn and transparent; each glyph-core pixel is compared with
  the pixel behind it, median taken. Candidates that read fine are dropped.
- **`offscreen` fact**: text or controls past the left or right window edge with no scrolling
  box between them and the page; under a clipping box only if wider than the window or
  spilling past both edges (a carousel's peeking card is not reported).
- **Dev servers**: Next/Vite/webpack overlays are hidden while design is measured and shot;
  `perf.*` signals on a dev server say so and weigh ≤ 0.3; a finding from them alone is low
  severity and not replayed, so it is never "confirmed".
- **Pre-existing bug fixed**: the in-page collector is a template string, so `/\s+/g` became
  `/s+/g` and every "s" in heading names and in text-named ARIA controls became a space.

Checks: 143 tests. Code-only shop eval (`--brain off --bugs b`): 6/14 with these changes and
6/14 for 92bb25f built in a separate worktree, same misses (B01–B04, B07–B09, B11), so no
regression; the drop from 10/14 (16 Dec) predates this work. The eval runs recorded in
92bb25f from 12:58 UTC on (B 8/14, market 0/10, the three `--bugs off` checks) ran on an
earlier, partial build of these changes; the F numbers before it did not.

GhostUI docs rerun (same settings: explore+mission, 5 min, 120 calls;
`2026-12-17T13-51-27-334Z-b9ced1`): 41 steps (was 21), 46 model calls, no covered-click or
timeout findings, the search panel's Escape bug found and confirmed (GR-006), the theme
switch and icon buttons without names confirmed, "Get Started" no longer reported as
unreadable, "View Demo" read as 2.79:1 from pixels, the phone hero reported as `offscreen`
(high). Its GR-007 (overlap) was the panel; fixed afterwards and checked without the model.

Open: the exercise phase spent 64 s re-reaching screen s2 nine times for three properties
whose trigger control is not on s2 ("no control on s2 matches its trigger").

## 17 Dec 2026 (evening): property scope, exercise, snapshot parsing, accessibility clusters

From Danish's GhostUI run `2026-12-17T15-03-38-935Z-5f3f20` (explore, mission, chaos, soak;
5 min): 8 findings, 4 of them the same unnamed theme switch (2 confirmed, 2 not reproduced);
exercise spent 56 s re-clicking "Get Started" for two contracts it could not trigger; P-006
("the Return Values table lists the three theme hooks") was checked on every `/docs/*` page
and read 2 rows on the Theming page itself. Fixes, all in PRD §10A.3, §10A.6 and §12:

- **Snapshot parsing** (`aria.ts`, pre-existing bug): Playwright writes a node whose text has
  ": " as a single-quoted YAML line (`- 'row "setTheme (theme: Theme) => void …"':`). The
  parser read it as a nameless text node, so the row and its cells disappeared. Unwrapped now.
- **Template scope** (`spec.ts`): properties keep `originPath`, the page they were written
  on. On a sibling page of a learned template they apply only where every probe they read
  finds something; product pages still share their properties, docs pages do not.
- **Exercise** (`exercise.ts`): a contract not yet triggered goes to its own screen first,
  then to scope screens whose recorded controls include a match, each once; with none, it is
  not tried again (was: the first screen of the scope, three times per contract).
- **Triggers**: a regex trigger also matches the label without verb and quotes
  (`/^switch$/` matches `Click "switch"`); the model wrote such triggers and none ever fired.
- **Accessibility clusters** (`cluster.ts`): rule + element identity (state attributes and
  truncated HTML ignored), so axe and the name check on the same element merge.
- **Accessibility repro** (`repro.ts`): only name rules and `html-has-lang` get an assertion;
  a contrast finding was otherwise "confirmed" by any unnamed control on the page.

Checks: 148 tests (one browser test flaked under full-suite load and passed alone). Code-only
shop eval (`--brain off --bugs b`): 6/14, same misses as before (B01–B04, B07–B09, B11).
P-006 re-checked on the run's saved snapshots: 3 rows and true on /docs/theming, not
applied on /docs/getting-started or /docs/examples.

## 17 Dec 2026 (evening): Studio responsiveness pass

Studio now works from 320 px phones to wide desktops with one padding rhythm:
shell `p-2 sm:p-3` and `gap-2 sm:gap-3`; boards stay `p-2`; inner panels `p-3 sm:p-4`;
page containers `px-4 py-5 sm:px-6 sm:py-6 lg:px-8`.

- **Breakpoints.** Small (<640): one column, the view controls get their own full-width row
  under the logo; Run/Map/Loops/Ledger and Stop/Export are icon-only with aria-labels and
  titles; the status pill shows the short state ("Complete") without the budget. Medium
  (640–1023): same controls inline, run view stacks stage → recorder → findings in the
  page's scroll area with bounded panel heights. Large (≥1024): the locked two-column run
  view (findings panel 392 px at lg, 420 px at xl).
- **Fixed bugs found on the way.** On stacked layouts the height-constrained flex wrapper
  collapsed the left column and the stage painted over the findings panel; FindingsPanel's
  `scrollIntoView` scrolled the page past the stage on open (now scrolls its own list only);
  the findings tabs truncated labels even on desktop (icons removed, responsive counts, badges
  hidden under 360 px); the recorder legend/heap line and stage heading squeezed or wrapped
  at 1024 (legend appears at xl, heap at 1360 px, heading has a minimum width so the toolbar
  wraps as a unit); recorder finding tags used percentage spacing and overlapped on narrow
  widths (now placed in pixels, 35+ px apart, in a row that scrolls sideways when they do
  not fit); RunMap's fixed viewport-height formula could clip on short windows (now fills its
  panel); Degradation/Loops scroll inside their panel; ledger run id wraps; stat labels wrap
  instead of truncating (only the sub-line stays at two lines).
- **Verified** at 320, 360, 667×375, 768, 1024, 1280, 1440 in light mode: no document
  overflow, no element spilling the viewport, no overlap, no auto-scroll on open, no cut tab
  or header labels, inspector verdict buttons fit at every width. Screenshots/diagnostics
  were run against the built Studio served by `gremlin studio`; `apps/studio` tests pass.

## 17 Dec 2026 (night): declared properties (agreed with Danish)

Properties came only from the model (spec-surface, judge-step, missions), which has to guess
intent from the screen and guessed scope and values wrong on GhostUI. Danish agreed a fourth
source: claims the developer or their coding agent writes down, checked on every run.

- **File**: `gremlin.properties.json` beside `gremlin.config.json`, `{"properties": [{page,
  claim, when?, kind?, id?}]}`. Plain sentences; `page` is a path with `*` for one segment.
- **Placement**: a new brain task, `declared-claims` (spec share), turns each claim into a
  property on a screen of its page, given the actions recorded there (so "Escape is pressed"
  can name `Press Escape to close the dialog`), or says the screen does not show it. Up to 5
  screens per claim. The model does not judge or add claims.
- **Exercise**: visits the pages of claims not yet placed (two screens each, or opens a plain
  path), and runs declared contracts first.
- **Never retired**: `wrong-property` on a declared property becomes a finding that the app
  and the claim disagree ("either may be out of date"); not merged with model findings.
- **Outcome per claim** in `declared.json` (held, violated, unchecked, not placed + reason).
- **MCP**: `gremlin_declare` (18 tools): list, add or replace, remove, or a run's outcomes.
  Server routes `/api/properties` and `/api/runs/:id/declared`.
- **Eval**: never reads the file (`declaredProperties: false` in the eval's config).
- Not built (cut for the deadline): asking for claims during init; Studio display beyond
  the existing property list (claims show there with source `declared`).

Checks: 4 new tests (file handling; placement, violation and per-claim outcomes with a
stand-in model; adjudication keeps a declared claim and reports it while retiring a model
claim); MCP test for the tool. Full suite 153 tests; `mcp.test.ts` "reports a confirmed
finding" fails in about half of full-suite runs and passes alone: its 1-minute run reaches
verification with no time left ("reproduced 0 of 0"), the same findings as passing runs,
and the same happened in runs before this change (load, not this feature). Code-only shop
eval: 6/14, same misses as before.

## 18 Dec 2026: understand, ask, plan; the learned design system; the agent brief (agreed with Danish)

Research (reports/, not committed) and the audit of the shop eval agreed on two things.
None of the 8 missed shop bugs was a detector problem: 4 were never tried (B01 lamp never
opened, B02 quantity, B03 Apply coupon, B09 back after ordering), 1 was cut short by time
(B04, 11 of 12 soak loops) and 3 were found but not confirmed for lack of verify time or the
wrong replay step (B07, B08, B11). And models judge design reliably only when code measures
and the model answers a narrow question about what code picked out. Danish asked for a human
in the loop: understand the app first, ask questions, write the answers down, plan feature
sets and their dependencies, then test in that order. Agreed design:

1. **Understand, ask, plan** (PRD §9.11). After explore has mapped the app, one model call
   (`plan-app`, new `plan` budget share) writes what the app is for, its feature sets (pages,
   what each depends on, up to 4 scenarios each: happy, edge, hostile) and up to 5 questions,
   each with a default answer. The plan is saved in the project as `gremlin.plan.json` and
   reused by later runs (the same plan every time) until the agent asks to plan again.
2. **Who answers**: the coding agent first (it has the source and the user's intent), through
   `gremlin_plan`; it passes on to the developer only what it cannot answer. A run never
   waits: unanswered questions take their default. An answer "yes" to a question that carries
   a claim adds that claim to `gremlin.properties.json` (declared, checked every run).
   `gremlin_plan` with a URL runs a short understand-only pass (explore + plan) so the
   questions come before any testing.
3. **Test in order**: features in dependency order. Per feature, a coverage pass (code) tries
   each control on the feature's screens that no phase has tried yet, then its scenarios run
   through the mission loop. Mission mode now takes its journeys from the plan.
4. **Dependency grouping**: each finding is tagged with its feature. A feature with a
   confirmed finding is broken; a feature that depends on it, and whose scenarios failed or
   whose screens were not reached, is reported as blocked by it, not as separate bugs. The run
   writes `plan-result.json`: per feature, coverage (controls tried / seen), scenario outcomes,
   findings, status.
5. **The learned design system** (PRD §15.6). On every new screen any phase reaches (dialogs,
   a filled cart, the confirmation), code samples the styles of its components (buttons,
   inputs, links, headings, badges). Across screens, the same kind of component is grouped by
   its style; a style seen on two or more pages (or three or more times) is an established
   variant; a style seen once that differs from an established variant in at most two small
   ways (colour within a few ΔE, a 1-4 px size, radius or padding) is a drift candidate. The
   model gets one narrow question per candidate, with the two crops side by side: intended
   variant or drift. Drift becomes a design issue citing the measured differences. The system
   is written to `.gremlin/design-system.json` and a `DESIGN.md` draft; `gremlin_design_system`
   returns it and can accept it into the project (`gremlin.design.json` plus `DESIGN.md`),
   after which it is the design reference and its variants are expected.
6. **The agent brief** (PRD §12.1). `gremlin_finding` leads with a fixed brief: the claim
   (expected / actual), the feature, suspect source files (stack frames of the error, or
   project files containing the control's label), a hypothesis labelled as one, the check
   command, then evidence paths. The signal data (stack, status, URL) is no longer stripped.
   Design drift is listed by `gremlin_design_system`; a drift the team meant is accepted as an
   intended variant with `variant: <issue id>`, which adds it to `gremlin.design.json`.
7. **Determinism and pictures** (PRD §11.3). Checked live: the Nexus plan serves open models
   only through its router (`auto`); a pinned model id is refused (403, "not included").
   So the model is not pinned. Requests use temperature 0 and a fixed seed
   (`GREMLIN_LLM_SEED`, default 7); `auto` sent a screenshot to an open vision model
   (deepseek-v4p1-flash-1214-ultrafast), returned the same answer twice and honoured JSON
   mode with an image. Screenshot handling no longer fails silently: a refused screenshot is
   logged, a task that needs its picture falls back instead of asking without it, the
   OpenCode connection says it cannot send pictures, and the design review's cache key
   includes the picture.
8. **Scheduling**: the last 20% of the time budget is kept for triage and verification;
   verification goes confirmed-likely first; soak gets the loops it needs.

Cut for the deadline: model ensembles and voting, fine-tuning or grounding models, Figma or
Storybook import, pixel baselines, hover, focus and dark-mode states, deep debugging probes,
Studio work beyond showing the plan and the design system.

## 18 Dec 2026: built and measured: plan, learned design system, agent brief, scheduling

What the 18 Dec decision above turned into, and what the runs showed. All runs on buggy-shop,
5 min unless noted, from `gremlin eval`.

**Learned design system: design set D added (PRD §17.3).** Six near-miss drifts, each one
component on one page, in one stylesheet linked only with `BUGS=d`. The first clean-shop run
listed six near-duplicates that were not bugs: buttons 2px taller than their 40px min-height
(content, not design) and headings whose size and weight both differ (an empty state's 18/700
beside a card's 16/600: another text style, not a slip). So, before D was planted:
- height within 2px counts as the same; font size is near only within 2px (radius and padding
  stay at 4px);
- size and weight changed together is a different style, never a near-duplicate.
Results (3 min, explore + plan):

| Run | Planted drifts listed | Judged drift by the model | Near-duplicates not planted |
|---|---|---|---|
| `--bugs d`, model off | 6 / 6 | (none judged) | 0 |
| `--bugs off`, model off | n/a | n/a | 0 |
| `--bugs d`, keyed (31 calls) | 6 / 6 | 6 / 6 | 0 |

Like B01-B14, set D was written after the thresholds were set, by the people who set them: a
regression test, not a held-out measure. The model was asked one narrow question per candidate
with the two crops; it called all six drift and invented none.

**Agent brief (PRD §12.1).** Suspects come from code: stack frames mapped to project files,
files containing the acted-on control's label, files containing the failing request's path.
The hypothesis is one sentence per detector written by code (no model call, nothing invented);
property findings have none. Live signals in agent sessions carry the top of the stack or the
request. Changed from the 18 Dec text, which said the hypothesis would come from triage: a
code-written one costs nothing and cannot name a cause the evidence does not show.

**Scheduling.** Code-only runs showed where the time went:
- coverage spent 103 replay steps to try 27 controls (a reset and a full path replay after every
  click that left the screen). It now goes back by opening the screen's URL (one recorded step
  that starts a fresh, short trail), replaying only when the URL gives a different screen;
  labels tried less often anywhere go first, so header links tried on every screen wait;
- soak got no loops (0 of 12 repetitions) when chaos ran long. Chaos now ends at 60% of the
  time when soak is on; soak gets to 74%. With that, soak found B04 again (code-only run 2);
- verification goes strongest first (severity, then confidence), so what time cuts off is the
  weakest;
- for equal-weight signals, the finding is replayed from the shortest trail (an a11y finding
  replayed from a search that filtered the list away failed every time).
Keyed, `plan-app` ran out of tokens (18 551 characters of reasoning in 6000 tokens) and hit the
20 s request cap; it now has 16 000 tokens and 60 s, as a one-off call. Scenarios got 42 s and
ran one of 26 in feature order, so checkout was never reached. Scenarios now run the main path
through the deepest feature first (it walks every feature it depends on, with up to 20 steps),
then edge and hostile scenarios riskiest first; explore ends at 18%, coverage at 27%,
scenarios at 45%. 7 of 16 judge-step answers had no JSON; the direct adapter now asks for
JSON mode (checked live on `auto`, with and without a screenshot).

Code-only B-set recall moved 6/14 → 7/14 → 7/14 across these changes (B01 and B04 each found
in one of two runs; the B items behind a filled cart need the model's scenarios).

Keyed B-set runs (5 min, explore + plan + chaos + soak, Nexus `auto`) as the fixes landed:

| Run (18 Dec) | Change | Model calls | Recall |
|---|---|---|---|
| `03-22-31` | plan stage, first keyed run | 76 | 7 / 14 |
| `03-34-52` | scenario order, new windows, JSON mode, plan-app 16k tokens | 50 | 6 / 14 (plan call took 38 s; verification cut off) |
| `03-42-29` | coverage while planning; replays stop at the first failure | 77 | 11 / 14 |
| `03-48-53` | main path by risk; soak runs a loop from a screen that offers it | 66 | 12 / 14 |

In the last run the main path placed an order in 8 steps, soak found B04 from an equivalent
screen, and the misses were B03 (Apply coupon sits on a filled cart that coverage never sees)
and B09 (chaos ran out of time before its history tactic). The 16 Dec 14/14 runs had no plan,
design or property phases in the same 5 minutes.

### 18 Dec (afternoon): stateful screens, chaos order, a main path that finishes, Studio plan view

- Coverage reaches a screen whose state neither its URL nor the shortest path rebuilds (a filled
  cart) by the recorded trail that first reached it. Trails with a destructive action (unless
  allowed) or a reload are skipped. After the scenarios, coverage runs once more over the
  screens they reached that coverage had not tried, until 49% of the time.
- Chaos: history abuse runs right after double submit and prefers submits whose trail rebuilds
  state; the invalid-email fill runs before hostile numbers. Seen live: rounds of hostile
  numbers used up the window first.
- The plan prompt (version 3) asks for a main path carried to its end. A feature that ends in a
  form or a final action fills every field and completes it, and success is what the page
  shows afterwards. Seen live: a plan whose checkout scenarios stopped at "checkout loads", so
  no order was ever placed and B07, B08 and B09 had nothing to act on (7/14).
- Studio has a Plan tab with features in dependency order, a status for each, controls tried,
  scenario outcomes, linked findings, the questions with the answer or default assumed, and
  pages reached outside any feature. It is fed by the `plan.ready` and `plan.result` events.
  The Design tab shows the learned system's counts and puts component drift beside the
  established component.

Recall varies run to run with the plan the model writes. Keyed runs today, same code except
as noted: 12/14 (`16-22-03`, before the chaos reorder), 7/14 (`16-29-07`, the plan above).
Code-only (no plan): 8/14 (`16-33-48`).

Two more, from the runs with plan prompt version 3 (9/14 `16-39-59`, 10/14 `16-44-45`; both
plans now placed an order on their main path):

- Replays run one at a time when their trail sent any write, answered or not. Before, only
  successful writes counted. A finding whose "Place order" was refused during the run (empty
  cart, 400) was replayed in parallel with the double-submit finding. In the replay its order
  went through and emptied the shared cart the other replay was ordering from. Both real
  findings (duplicate order, back after checkout) came out 0 of 3, and both reproduce 3 of 3
  when replayed alone with `gremlin replay`.
- Scenarios end at 42% instead of 45%, post-scenario coverage at 46% and the exercise at 48%.
  Chaos gets the 3% (about 9 s in a 5 min run). Scenarios ran two or three of 27 in each run;
  chaos steps take about 0.65 s, and double submit plus history abuse used all 27 s replaying
  checkout trails, so the invalid-email and hostile-input tactics never ran.

With both: 11/14 (`16-55-20`, B02 B03 B07) and 13/14 (`16-59-48`, B03). In the 11/14 run
chaos's invalid email was accepted, but that signal merged with an empty-fields submit, and
the finding was replayed from the empty one. The detector now records each invalid field and
how it was invalid (empty, wrong format, pattern, out of range, length). The fields go in the
message, which keys the cluster, and the replay requires the same kinds. Then 14/14
(`17-08-48`) and 13/14 (`17-13-45`, B03); code-only 8/14 (`17-18-32`).

B03 is missed when coverage spends the window after the scenarios on header controls. Coverage
now counts labels that differ only by a number as one control ("Cart 0", "Cart 1"), and among
equally tried controls it takes first the ones found on the fewest screens. That puts a
page's own controls before site chrome.

### 18 Dec (evening): first runs on an app outside this repo (Voice-router)

Gremlin ran from the project's own folders (`router/` for the dashboard, `router/docs/` for the
docs site), model on, 5 min, destructive actions off. That project has no stored provider
credentials, so its speech calls used mock providers. What broke in Gremlin, and the changes:

- **Replays never ran outside this repo.** The project's package.json says `"type":
  "module"`, so Playwright loaded the replay script as an ES module, and ES module imports
  ignore NODE_PATH, which is how the verifier points the script at Gremlin's own
  `@playwright/test`. Every finding came out "0 of 0, candidate". Inside this repo it had
  only worked because resolution walked up into this repo's `node_modules`. The verifier now
  writes `{ "type": "commonjs" }` beside each script. A replay that cannot run now logs the
  runner's first error instead of passing silently.
- **A link's own locator missed it.** CSS capitalised "Rate Limits guide". The label read
  off the page was "RATE LIMITS GUIDE", and the role locator matched names exactly, so the
  click timed out and became a confirmed "link not found". Names now match whole and in any
  case, in the target and in replay scripts.
- **A working copy button looked dead.** Headless Chromium refuses `clipboard.writeText`
  unless granted. The app's catch then reset quietly, and the button was reported as giving
  no feedback. Gremlin's context and its replays now grant clipboard read and write, as a
  person's browser does after a click.
- **Plans were tied to a folder, not an app.** The dashboard crashed on load, so its plan
  had one feature ("Root page load and reload"), and every later run would have followed
  it. A plan now records its origin. A run against another origin plans afresh without
  saving over it. A plan is re-made, keeping the answers, when most screens seen in a run
  (at least three) are outside every planned feature.

What Gremlin found there: the dashboard throws "useConfirm must be used within a
ConfirmProvider" on every load and renders nothing. `App` calls `useDashboardStore()`, which
calls `useConfirm()`, above the `<ConfirmProvider>` that App itself renders. The bug is in
the committed code, and the unit test mocks `ConfirmProvider`, so it never failed. The
replay reproduces it 3 of 3 once the CommonJS fix is in. On the docs site, besides the two
false positives above: horizontal scrolling at 360 px and two tap targets under 24 px, both
confirmed 3 of 3.

Two more from the docs-site re-runs:

- **One over-long field threw away a whole plan.** The stale-plan check fired correctly (the
  first plan had seen 2 of 20 paths), and the new plan was rejected because its app
  description was over 400 characters. The plan schema now cuts text and lists at their
  limits and drops a malformed feature, scenario, question or claim; it rejects only an
  answer with no description or no feature list. The next run wrote an 8-feature plan
  covering the site.
- **Back after a click that did not navigate.** History abuse clicks once more in the page
  after the navigation, and then expected Back to return to the page it clicked on. After a
  copy button or a toast, which add no history entry, Back rightly leaves the page, and that
  was confirmed as "Back skips a screen". The second click now sets the expectation only when
  it changed the URL.

Precision on the docs site (third run, before the second fix), checked by hand: of 6 findings
confirmed 3 of 3, the page wider than the window on the Playground (1540 px at 1280, from
`div.pg-shell`) is real; small mobile tap targets are plausible; overlapping links on one page
could not be reproduced at rest. Two were model-written properties ("the sidebar always lists
the current page") checked after a search had filtered the sidebar, and one was the Back
case above. A 3 of 3 replay shows that a result repeats, not that it is a bug: property checks
that misread the page still need work, and triage dismissed about 30 others in each run.

## 19 Dec 2026: design review that repeats

Looking at Gremlin's own design output on the Voice-router docs site (three runs, crops and
contrast values checked by eye): the measurements were right, the way they became issues was
not steady. One faint header label on three pages was three issues, so 8 "high" issues were 4
problems; the model set severity, so the same fact ranked differently between runs; a page that
never rendered got five opinions; one drift verdict was given without the established
component's picture; and the pages reviewed depended on visit counts, so two runs reviewed
different pages and shared about half their design facts. Changes, all inside §15.5–15.6:

- **One issue per measurement, on every page it is on.** A measurement is the same when its
  kind, selector and value are; measured again elsewhere it joins its issue (`pages` lists
  them), and only new measurements go to the model. A page with nothing new costs no call.
  Each measurement belongs to one issue, even when the model cites it twice.
- **Severity from the numbers.** Contrast under two thirds of what WCAG asks (under 3:1 for
  body text), content cut off by the window and broken images are high; clipped or spilling
  text, stretched images, fallback fonts and departures from the project's tokens are medium;
  1–2 px details are low. The model words an issue; code ranks it.
- **The model cannot drop a serious measurement by leaving it out.** A high-severity fact it
  neither cites nor calls intentional stands as its own issue; a fact it calls intentional is
  not asked about again in that run.
- **Nothing rendered, nothing reviewed.** No text and no measurements: logged, no model call.
- **Review pages chosen without visit counts:** the start page, then the first page of each
  planned feature, then the rest by depth and path.
- **No drift verdict without both pictures.** A candidate missing either crop stays a listed
  candidate; a style first seen on a crowded page (8 crops per screen) is cropped on its next.
- **Token files by content.** `init` suggested token files by name only and missed
  Voice-router's `src/styles.css` (24 variables on `:root`). Any stylesheet under the usual
  source folders with six or more variables on `:root` is now suggested. A 0 px radius is kept
  as a token (square-cornered designs), and circles and pills are no longer counted as corner
  radii.
- **Studio:** the Design tab can accept a run's learned system into the project, and mark a
  drift issue as an intended variant (the routes existed; the buttons did not).
- **Back after a copy button, again.** The 18 Dec fix covered the second click of the history
  check; this time the first click was the copy button, picked as a "navigation" because two
  docs pages share a screen fingerprint in the graph. The check now runs only when that click
  changed the URL right then. Confirmed on the next docs run (skipped, logged); B09, the
  planted Back bug, is still found.

Results with these changes: the docs site gave the same 14 measured design issues, severities
and pages in three consecutive runs (fact overlap 100%; 48–50% between 18 Dec runs that picked
different pages), with 4 design-review calls each. Buggy-shop keyed: 13 / 14 (`09-03-47`; B01
missed because exploration opened only the first product's dialog in its 54 s, unrelated to
these changes: the Aurora Lamp is the third of 13 cards). Design set D keyed: 6 / 6 measured,
6 / 6 judged drift, 0 unplanted. Still open on the docs site: two model-written properties
("the sidebar lists the current page") that a search filter breaks.

## 19 Dec 2026: the project's tokens by name, claim conditions, repeated evals (agreed with Danish)

Proposed after the design-review pass above as G, I and H; Danish approved all three ("proceed
with all").

- **G: the project's own tokens, by name.** With no design reference set, a run now uses the
  project's token stylesheet (a CSS file under the usual source folders with six or more
  variables on `:root`) and says so in the log. Token names are kept and `var()` aliases
  resolved. A contrast fact is named by its token pair when the text colour as the CSS sets it
  is a token (`--text-light on --surface`); the screen-read colour is not used for this, since
  anti-aliased small text drifts ΔE 6–10 from its token. The surface comes from the screen. A
  failing pair is one issue across elements and pages ("fix the token once"). When the pair as
  set passes, the text is faded by opacity: the message says so and no token is blamed.
  Off-palette colours get their nearest token within ΔE 12. Departures from tokens Gremlin
  found itself rank low, since nobody chose them as the reference. **Token contrast**: code
  pairs text tokens with surface tokens (a `X-foreground` only with its own `X`, as shadcn
  names them) and lists pairs under AA, worst first, with the pages a design issue measured
  them on, in DESIGN.md, the `design.system` event, the Studio's Design tab and
  `gremlin_design_system`. The learned system is now written after the page reviews so the
  pairs can name pages.
- **I: conditions on page claims.** An invariant may carry `pre`, checked in the same state:
  □(pre → P). The model is told to give claims about a full list a condition on the search
  box or filter that narrows it. Independently, an invariant that reads a list is not judged
  while a search or filter field has text, unless the claim reads that field itself. An empty
  text field now reads as empty; it read as its label before ("Search documentation"), so a
  condition "the search box is empty" could never hold. Spec prompts are at version 2.
- **H: `gremlin eval --repeat n`.** The same eval n times (1–10), each against a freshly
  started app; worst, median and best per set, the bugs credited in fewer than n runs, false
  alarms on the clean app; a summary in `.gremlin/evals/`. One run's recall can be luck.

What the first `--repeat 3` showed (19 Dec, `09-45-37`, `09-50-34`, `09-55-29`): 11, 13 and 10
of 14 (median 11). Two causes, neither new today, both fixed:

- **B11 found every run, never reproduced (0/3 each time).** The repro chain replayed earlier
  fills made on the offending screen, assuming a fill leaves the screen as it is. "Fill Search
  with lamp" did not: it filtered the catalog to one card (another screen), and the replay then
  looked for the 13th "View details". Only fills and selects that left the screen unchanged
  are replayed now.
- **The chaos window was spent by one tactic.** Back after a navigation (first since 18 Dec, so
  B09 is not cut) replayed two state-building trails, 14 of chaos's 31 s; invalid forms (B07)
  and hostile numbers (B02, a quantity of 0) then ran out of time in two runs. The first
  navigation still always runs; a second only within the tactic's fair share of the time left.

Results after the fixes: buggy-shop `--repeat 3` gave 14, 11 and 12 of 14 (`10-08-42`,
`10-13-46`, `10-18-43`; worst / median / best 11 / 12 / 14; B11 3/3). `10-13-46` explored for
54 s without reaching `/checkout`, so its plan had no checkout scenario and the three order
bugs were never tried; in `10-18-43` the quantity check was cut 2 s short at the end of chaos.
Design set D: 6 / 6 measured, 6 / 6 judged, 0 unplanted (`10-30-56`; a run at the same time
as a docs run reached only 68 steps and missed the two drifts on `/checkout`, so it is not
counted). Docs site (`10-24-49`): faded text is no longer named by its passing tokens, no
sidebar findings, and one new confirmed property finding that looks real: after the
Multilingual preset the playground sends `"language": "auto"` while its Language dropdown
still shows English.

- **Text fields read as what is typed in them.** A textarea's value is a child text line in
  the snapshot, not inline; the `value` read missed it before, and the empty-field change
  above made `text` miss it too (adjudication caught two properties on buggy-shop's chat
  reading `""`). Both reads now take the inline value or the child text lines, never the
  label or placeholder.

## 19 Dec 2026: checked end to end over MCP, and on a second app of Danish's

**MCP, driven by a script as an agent would** (stdio, the 20 tools, one agent session on
buggy-shop): 38 of 42 checks passed first time. One was a real gap: `gremlin_act` with a
`goto` to another origin was not refused. It is now, with a reason ("… is outside this session.
Give a path on the app, e.g. /settings."). The other three were the check's own mistakes (a
destructive step tried on an empty cart, a flag sent without its required `check`, the plan
asked of a session that never plans). A follow-up check passed 17 of 17: "Place order" is not
offered without `--allow-destructive`, an outside `goto` is refused, a flag with a check is
replayed and confirmed (GR-001, 3 / 3), and `gremlin_design_system` answers after
`gremlin_finish` (before it, it now says the system is written when the run ends). No key-like
string in any of the 106 tool outputs.

**marketing-os** (Danish's app, React + FastAPI, behind a login). Run from a scratch folder so
nothing is written into its repository; the backend used a copy of its database and no `.env`,
a throwaway account, and `--login` with a small sign-in module; tokens from its `src/index.css`
named by hand in the scratch folder's `gremlin.config.json`. What broke, all fixed:

- **No replay signed in.** The run signed in through `--login`, but repro scripts started
  signed out, landed on the login page and reproduced nothing: 24 findings, 0 confirmed.
  Scripts now sign in the same way first (the login module, or `--auth`'s storage state).
- **The app's own redirect raced the login module.** A signed-out visit to `/dashboard` is sent
  to `/login` by the app while the module navigates there too; Playwright stops one navigation
  for the other. The run won this race by luck; the replays lost it every time. Both now wait
  for the start page to go quiet (network idle, at most 5 s) before the module runs.
- **The token audit flagged white `--text-inverse` on white `--surface-1` (1:1)** and nine more
  pairs like it, and took React Flow's dot-grid colour for a surface because its name has
  "background" in it. Inverse text is checked only on inverse surfaces; colours named as
  patterns, dots, handles, borders, lines and the like are not surfaces. What is left is real:
  `--text-muted` (#737373) on `--surface-3` (#f0f0f0) is 4.16:1, under AA for body text.
- **"The model was unavailable", logged for 20 scenarios.** The model was fine: the first
  scenario (a 20-field brand profile) used the scenarios' whole share of calls (8% of 400 = 32),
  and every later step was refused for budget. The log now says that, once, and the scenarios
  left are counted as unrun.

The run after those fixes (10 min, `12-22-04`) confirmed 11 of 32 findings. Read against the
app's source (read only), they split:

- **Real:** "Create Template", the bell (Notifications) and the "Alex" avatar have no click
  handler; Save Changes in Brand Profile returns early with no message when the account has no
  brand (as a fresh sign-up does, since registering answers 500 after creating the user);
  `GET /api/v1/settings/preferences` answers 500 (the router selects a Pydantic schema as if it
  were a table), which the browser reports as CORS because a crash response carries no CORS
  headers; four icon-only buttons with no accessible name.
- **Not the app:** DOM growth from opening and closing TanStack Query's devtools. In the run
  before, the devtools' offline switch also produced a "blank screen when reloading offline".
- **Wrong:** clicking the open "General" tab "does nothing", which is right for an open tab.

Fixed:

- **The item already current in its group is not a dead control.** Known by `aria-current`,
  `aria-selected`, `aria-pressed`, `data-state`, or, where an app marks it only by styling (as
  marketing-os does), by being the one button whose classes differ from its matching siblings
  (at least two). A dead button among siblings styled alike is still reported.
- **Framework devtools are left alone.** On a dev server, controls inside TanStack Query's or
  React Query's devtools, or labelled "devtools", are not offered as actions, and the layout,
  design and accessibility checks skip those panels.
- **A CORS block on one request is triaged as a likely server failure** and titled by the
  request, not as a CORS setting (triage prompt v6).

Not changed, for Danish to decide: the scenarios' share of model calls. 8% of 400 is 32 calls;
on marketing-os the first scenario (a 20-field form) used all of them and 30 of 32 scenarios
never ran, while 265 of the run's 400 calls went unused. On buggy-shop the scenario time window
is what ends them (1 to 5 of 21 to 32 run).

**Model call budget raised to 1000 (Danish, 19 Dec: "increase the models call budget to the
max").** 1000 is the most Studio's gauge offers, and is now the default for `gremlin run`,
`gremlin eval`, Studio's presets, the server and `gremlin_run` over MCP (whose cap rises from 500
to 1000). The shares keep their percentages, so the scenarios get 80 calls instead of 32. Time
and steps end a run long before 1000 calls: a 10-minute run on marketing-os used about 150.

Run 4 on marketing-os (`12-45-51`, 10 min, after the fixes above): 15 of 33 confirmed, no
devtools finding, no open-tab finding, and the two blocked requests titled as likely server
errors. Checked against the source, 14 are real: dead buttons with no handler (API Docs and Get
Started on the landing page, Save and Share in the workflow editor, Fit to screen in the
preview, Create Template, the bell, the avatar), Brand Profile's silent save, and three server
errors: the preferences 500 above, and `POST /generate/analyze-market` and
`/generate/generate-preview/stream` both failing with slowapi's "parameter `request` must be an
instance of starlette.requests.Request" (a rate-limited route whose `request` parameter is not
the HTTP request). One was wrong:

- **React Flow's "Zoom In" was called dead.** Its only effect is a new transform on the
  viewport's inline style, and settling ignores inline styles on purpose (an animation would
  never let it end). A second observer now notes inline style changes for the dead-control check
  alone, counting an element only if its style had been still for a second, so a running
  animation does not hide a dead button.

## 19 Dec 2026: a third app of Danish's, Port (his portfolio)

Port is a Vite + React portfolio with WebGL scenes, shader canvases and hash routes
(`/#/work/project-one`). It was run from a scratch folder against its dev server, with
`src/styles/theme.css` as the token file; nothing was written into the repo. Run 1 (8 min): 25
steps, 8 findings, none confirmed. What went wrong was Gremlin's, in five ways:

- **A click that never happened broke a contract.** On the WebGL page the main thread was busy
  for up to 7.8 s, so the click on AUTO-CYCLE timed out. The property "clicking the cycle control
  advances the clip" was then checked on the unchanged screen and called false, and became the
  run's one high-severity finding. A failed action now skips contracts and the step judge on that
  step; invariants are still checked, and the timeout is its own signal.
- **Hash routes read as "/".** Every screen's path was the page's path, so the model's plan put
  all seven features on "/" (each then showed the same "10/102 controls tried"), and properties
  written for the work page were checked on the home page ("no category filter on the main
  page"). The hash is now the route when it starts with `/` (`#/x` or `#!/x`) in property scopes,
  path templates, screen fingerprints, plan pages, declared claim pages and explore's direct
  open; an anchor (`#faq`) is still not a route.
- **Accessibility findings could never be confirmed.** Only a missing name or a missing `lang`
  had a replay check, so contrast and ARIA findings (5 of Port's 8) skipped every attempt and
  verify called them "interrupted". The replay now injects axe-core and runs that one rule, and
  passes only if axe flags the same element (its selector is now recorded with the violation).
  A script with nothing to check is no longer run, and an all-skipped replay says so.
- **The token audit counted each pair four times.** Tailwind v4 repeats every token as a utility
  colour (`--color-foreground: var(--foreground)`); such an alias is now the token it points to. A
  role alias (`--card-foreground: var(--foreground)`) stays a token of its own.
- **Body text was checked on the frame around the page** (`--foreground` on `--outer-background`,
  1.04:1). A backdrop (outer, backdrop, scrim, overlay) now pairs only with a foreground named
  for it.

Run 2 (after those fixes): the plan put features on their own pages (`/`, `/work`,
`/work/project-one`), the token audit named the two real pairs (`--accent-foreground` on
`--accent` at 3.36:1, `--muted-foreground` on `--muted` at 4.23:1), and still nothing was
confirmed. Replayed by hand with time to spare, three findings reproduced 3 of 3 in 9 to 21 s
each, so two more things were wrong:

- **The design review ran 49 s past its slot.** A page review took about 45 s here, and the loop
  only checked the deadline before starting a page, so it began a third page 9 s before the end
  and left verification 44 s. Another page now starts only if the time the last one took still
  fits.
- **A rotating hero read as Back skipping a screen.** Port's hero holds each of five slides for
  4.4 s, and each slide is a different screen, so home was eight screens at `/` and Back always
  "landed elsewhere"; the replay's check (the text differs from before) passes on such a page
  too. When Back reaches the right address but another screen, the screen is now watched for up
  to 8 s: if it becomes the one we left, Back worked; if it changes by itself, only the address
  can be judged, and it matched. A screen that stays wrong is still reported (B09).

Run 3: 2 of 9 confirmed, and the run ended 9 s over its budget instead of 68 s. One of the two
was the rotating hero above: the watch was then 5 s and stopped with the chaos window.

Run 4 (`15-43-57`): 6 of 10 confirmed, 3 not reproduced, all within the budget (451 s). The one
left a candidate was wrong: **a scenario called itself stuck under Port's intro loader**, a
full-screen animated grid that covers the page after a reload. Only Escape and reload were on
offer, so the model gave up, and "the main path is blocked" became a high finding. Before taking
"stuck" for an answer, a scenario now waits 2.5 s once and looks again; if the screen offers new
controls it goes on.

Checked against Port's source: the "JUST DANISH" shader `div` carries an `aria-label` with no
role, so screen readers ignore it (`text-grainy-shader.tsx`); small labels at 45% foreground
opacity fail contrast; axe flags the orange "SCROLL INTO PERFORMANCE" line and the giant
background numerals at 8% opacity (decorative by design, which is Danish's call); and the
"currently operating as" pill clips its text.

Not changed: on a page this heavy each step took 4 to 10 s, and closing the context took about
45 s after the budget ended in run 1, most of it saving a 163 MB video of the canvases (the trace
took about 15 s). The video stays at 1280x800 so clips stay readable; a longer `--time` suits
apps like this.

## 19 Dec 2026: steadier runs, and checking the plan before a run (agreed with Danish)

Three-run evals on buggy-shop scored 14/11/12 and 11/13/10. The misses were whole flows: in one
run 20 of 26 scenarios never ran, and three of the six that did were the same cart flow. Danish
approved five changes: wait out screens that change on their own, reserve time for replays,
cover every flow once before repeating any, give each phase a step budget worked out from the
app's pace ("be generous about it"), and let the team check what Gremlin understood before a run.

**1. Screens that change on their own.** Port's rotating hero made home eight screens and made
Back look broken. Now, when a page changes between two looks with nothing done in between, the
names that changed are learned for that route and left out of its fingerprint (a look where most
names changed is still loading and teaches nothing). Steps run with `prefers-reduced-motion:
reduce` (Playwright `reducedMotion`, checked in its types), and replays use the same; the design
pass turns it off to judge the real page. Signals a moving page can show for a moment (blank,
sideways overflow, clipped or overlapping controls, a spinner) are read again 800 ms later and
raised only if still there. Measured: a test page with a rotating heading keeps one surface id
over five looks; a flash of blank is not raised, a real wipe is.

**2. Time for replays.** Triage and verification keep 15 s plus 3.5 s per group of signals at or
above the triage floor, between 22% and 45% of the run; earlier phases end by then, and triage
takes at most 70% of what is left. Unreplayed findings stay candidates and the log names them.
Replays wait for the page to settle as the run does instead of fixed pauses: a list that
re-fetches 900 ms after Back now gives 0 of 3 for a broken Back where the old 500 ms pause gave a
false 3 of 3.

**3. Every flow once.** The riskiest main path first (deepest on a tie), then one scenario per
feature in turn, deeper features first, high and medium risk before low; a scenario sharing most
title words with another of its feature's goes last. The plan prompt also asks that no two
scenarios of a feature check the same behaviour.

**4. Step budgets.** When explore ends, its time per step (plus the median model latency for
scenarios) sets each later phase's steps: 1.25 times what its share of the time holds, at least 5.
A phase ends when its work is done, its steps are spent, or its ceiling (its share plus a few
points) passes. Logged as `Pace: ... Step budgets: ...`.

**5. Site profile and checking the plan.** The plan gains a profile: facts code measured (hash or
path routes, screens, moving parts, canvas or video, sign-in, seconds per step) and the model's
reading (who it is for, what it is meant to be like, up to 4 things that look deliberate). There
is no list of kinds of site (§6.3 principle 5). The Studio's launch screen shows the plan for the
address with fixed kinds of input only, never interface the model writes: two short texts,
a checklist of what is meant to be that way (the model's guesses plus the team's own), a checklist
of flows per feature with "add a flow", and yes/no or free answers with the default shown. Save
calls `POST /api/plan/review`; `gremlin_plan` takes the same (`skip`, `add`, `intended`). "Map it
first" runs the understand-only pass when there is no plan. Runs never wait. Only what the team
ticks as intended reaches triage, with their answers, as notes: a finding about something they
confirmed is meant is not counted as a bug (Port's faint numerals, say). Team flows run right
after the first main path. The Studio's Mission toggle now also sends `plan`, so Studio runs
follow the plan (the free mission runs only when no plan could be written); before this, Studio
runs never planned.

**What the first eval of 1 to 4 showed, and what changed.** Step 1 alone scored 13/13/13. With all
four it scored 10/9/13, for three reasons:

- *State rebuilt too eagerly.* To recover B03 (the coupon on a filled cart), a replay whose screen
  was first reached by steps that wrote to the server replayed those steps first. That also
  turned the one-click footer link on the checkout page into eight steps through a cart: slower,
  flaky as the shared cart changed (1 of 3), and verification ran out before the last findings.
  Now the short replay runs first, and the rebuilt one only when the short one reproduces nothing;
  it is kept if it reproduces more. Which lane a finding verifies in follows what its replay
  writes, not what the run's trail wrote.
- *Ceilings that overlapped.* With spare time, scenarios could run to 49.5% of the run while the
  coverage of the screens they reached had to end by 48%: it got 0 s, so the checkout behind the
  cart a scenario had filled was never reached. A phase that starts late now still gets its own
  slice (4% for that coverage, 2% for contract exercise); chaos absorbs the difference.
- *A plan with no checkout.* In one run explore reached the cart only while it was empty, so the
  plan had no checkout feature and B07 to B09 were lost. The coverage fix above is what reaches it
  then.

**Second eval, with those three fixes: 10/10/10.** Steadier, but the same four lost every time:
the coupon (B03), the dialog leak (B04), the invalid email (B07) and Back from the confirmation
(B09). The time had moved. Coverage and scenarios always ran to their ceilings with the spare
added (95 s and 149 s, against about 85 s and 126 s in the step 1 runs), so chaos got 30 s instead
of 36 and stopped before its invalid-form tactic, and soak got 7 to 10 s and finished no loop. The
reserve at 15 s plus 3.5 s a group held back about 106 s for 26 groups, and verification still
ran to the last second, because the one-at-a-time lane (replays that write) carried the rebuilt
state retries (about 15 s each, none of which reproduced anything) ahead of the Back and coupon
findings. Changed:

- Phases end at their shares again; a step budget can only end one early. The step budgets stay
  and are logged.
- The reserve is 10 s plus 2.5 s a group, between 22% and 40%.
- Rebuilt-state retries run after every first replay has run, one at a time, while time is left.

**Third eval, rebalanced: 8/12/11.** The phases had their time back (chaos about 32 s, soak 16 s
with the leak found in all three runs, verification done before the end in two). What varied was
reach: one run never opened the product whose dialog throws (B01) and its chaos spent 20 s on
three state-rebuilding clicks that each waited out a 5 s timeout against a cart the shared server
had emptied, so hostile input (B12) never ran. Across the nine runs since the new order, the
checkout's edges (B07, B08, B09) were credited about half the time, against 3 of 3 with the old
order, which ran the checkout's scenarios first. The first main path used up its feature's turn,
so the checkout's riskiest edge waited for round two, and a five-minute run fits three to five
scenarios. The main path is a journey through the features it depends on, so it no longer uses
its feature's turn: that feature's riskiest edge comes next, while the state is fresh.

**Fourth eval, with the order change: 12/10/11.** Chaos still ran only two of its tactics in two
runs. The reason was in its trail replays: to reach the checkout it replayed Cart, Keep shopping,
View details, Add to cart, Cart, Checkout; the first click already landed on a filled cart (the
shared server cart was not empty), and the next three clicks waited out a 6.5 s timeout each for
controls that were not on the page. A trail replay now skips ahead when a step lands on a screen
a later step starts from (or does nothing), so state the server already holds is not rebuilt.

**Fifth eval: 12/13/13** (worst 12, median 13; 38 of 42 bugs over three runs, against 39 for the
step 1 runs and 30 to 33 for the runs in between). Chaos ran all six tactics in two runs, soak
found the leak in all three, and the coupon (B03) was credited once. Still short of the goal of
13 in the worst run: in run 1 chaos did not reach invalid-form and hostile-number (B07, B02).

## 20 Dec 2026: model calls through OpenCode's background server (experiment, agreed with Danish)

Danish pictured Gremlin's own model calls going through OpenCode, the way the coding agent's do,
so one OpenCode login serves both and nothing asks for an API key. Until now they did not: the
coding agent reached Gremlin over MCP, but Gremlin called Fireworks itself with
`GREMLIN_LLM_API_KEY`, and the old `opencode` adapter spawned `opencode run` per call (about 11k
prompt tokens of OpenCode's own, and a cold start each time). Built on the branch
`experiment/opencode-server`, to keep or discard after Danish tries it.

**What OpenCode 2.6.4 offers (checked live).** One background server per user (`opencode service`),
its address, process id and password in `~/.local/state/opencode/service.json`, HTTP Basic with
the user `opencode` (what `opencode api` does). `POST /api/session/{id}/generate` answers from a
session's context without adding to its history, takes images as `data:` files, returns token
counts with prompt-cache hits, and runs calls on one session in parallel (four at once, 1 to 2 s
each). Not usable: the session-less `/api/experimental/generate/text` (it does not see the Nexus
provider, which comes from a plugin) and `/api/location/reload` (it restarts every loaded location
and cancels the user's pending prompts).

**How Gremlin uses it.**

- Gremlin writes `<temp>/gremlin-opencode/<config hash>/opencode.json`: a model entry `gremlin`
  on top of the user's provider (same model id) whose request body carries temperature 0, the
  seed and JSON mode, and a hidden agent `gremlin-brain` that denies every tool. A model entry's
  body reaches the provider; an agent's does not (checked with `max_tokens: 3`). Without the deny
  rule, every tool definition is sent: about 12k prompt tokens, against about 800 with it.
- OpenCode loads a new folder on first use. A session asked for an agent OpenCode has not loaded
  yet silently gets the default agent with all its tools, so Gremlin waits until its agent is
  listed, and refuses a session that comes back with another agent.
- The generate endpoint takes no output cap. Without one, answers ran long: in the first eval,
  spec-surface averaged 7k completion tokens against 4 to 5k on the direct path (where the cap is
  6000), took 10.8 s on average, and 5 of 22 hit the 20 s timeout. The model entry now declares a
  ladder of caps as variants (the tasks' caps and their doubles, each also with reasoning off);
  each call goes to the session of the smallest cap that fits, and an answer that used its whole
  cap is reported as cut off, so the existing retry (twice the cap, reasoning off) applies.
  Checked live that a variant's body adds to the model entry's body (JSON mode kept).
- Sessions have fixed ids (`ses_gremlin<hash><variant>`), are opened on first use, archived so
  they stay out of the user's session list, and reused across runs.
- Choosing the adapter: `GREMLIN_LLM_API_KEY` set means direct, as before; otherwise a running
  OpenCode server means `opencode`; otherwise Gremlin refuses to run, with a message naming both.
  `GREMLIN_BRAIN=opencode` forces it. The Studio, `doctor` and the MCP's no-model error say so.

**What this path gives up.** The response does not say which model the router chose, so the
ledger reads `nexus-fireworks/auto via OpenCode` instead of `deepseek-v4p1-flash-…` or
`glm-5p3`; the direct path stays the one that shows open models served each call. Every call
carries about 800 tokens of OpenCode's own context, mostly from its prompt cache.

**Reading OpenCode's password.** Gremlin reads the local server password from OpenCode's service
file, as OpenCode's own CLI does. It never prints, logs or returns it (errors carry only an HTTP
status), and never calls the endpoints that return provider settings, so the provider key stays
inside OpenCode. The alternative, spawning `opencode api` per call, keeps the password out of
Gremlin but costs a process start per call. Danish agreed to reading the service file (20 Dec).

**Evals** (buggy-shop, 3 runs of 5 minutes each, each set from an empty answer cache so every
first answer is asked live):

| Route | Runs | Worst / median | Bugs over 3 runs |
|---|---|---|---|
| OpenCode, no caps | 12, 10, 11 | 10 / 11 | 33 of 42 |
| OpenCode, with caps | 9, 13, 13 | 9 / 13 | 35 of 42 |
| Direct, same empty cache (baseline) | 14, 12, 12 | 12 / 12 | 38 of 42 |

Through OpenCode with caps, 7 to 16 answers a run were cut off and retried with reasoning off;
the slowest tenth of calls took 5.5 to 6.3 s, against about 4 s direct. The 9 was a run whose
scenarios never reached the checkout's edges (B07, B08, B09). On one spec-surface prompt sent
six times, direct answered in 6 to 10k tokens (served by deepseek-v4p1-flash); through OpenCode
at temperature 0 the reasoning reached a 12k cap in 5 of 6 calls (about 9k at temperature 0.6).
Neither OpenCode's prompt layout nor its headers explain it (both checked on the direct path:
7 to 8k); what OpenCode adds to the request, or which model it is routed to, cannot be seen.
Three runs a route are too few to separate them. The direct path stays the one the evals, the
README numbers and the video use; the OpenCode path is for people who have OpenCode and no key.

## 20 Dec 2026: the Studio shows every step the agent or the CLI takes (asked by Danish)

Danish, testing Voice-router through OpenCode: the Studio and the CLI are not in sync; every step
the agent or the CLI takes should show in the server and the Studio. What was missing:

- **Agent commands without events.** An agent session emitted events for acts and flags only.
  Looking at the screen, a refused action, a design check and finishing left no trace, so the
  Studio sat still while the agent worked.
- **Tools after a run.** Reading the findings or one finding, replaying, verdicts, stopping
  and the report changed nothing in the Studio.
- **CLI runs.** `gremlin run` runs in its own process. The Studio read its log once and did not
  follow it, so a CLI run looked frozen until it was reopened.
- **Live events without seq.** The engine passed events to listeners before the store stamped
  them, so the live stream had no seq (or time) and a viewer could not resume after one.

What changed:

- A new event, `agent.activity` `{tool, text, ok}` (§8.3). The agent session emits it for
  every command it runs (an act is shown by its step events) and for every command it refuses.
- `POST /api/runs/:id/activity` (token required): the MCP server reports wait, findings,
  finding, replay, verdict, stop and report after each one. `gremlin replay` and `gremlin
  report` do the same, through the server when one runs, else straight into the run's log.
  Status polls are not recorded; `gremlin_wait` is one line per call, and the Studio counts a
  repeated line up (×2) instead of repeating it.
- On a finished run the event is appended to its log, continuing its seq, and streamed to
  anyone watching.
- The events stream follows the log of any run this server is not running, once a second, so
  CLI runs and later activity show as they happen; `?after=<seq>` resumes after a seq. The
  Studio reopens a finished run's stream with it when the run is shown again.
- The engine hands listeners the event as written (seq, at, runId).

Checked: an agent session over MCP against the demo shop, with the model through OpenCode and a
stream open like the Studio's. All 12 commands arrived in order on the stream, from the first
look at the screen to the report, the refused action marked failed. New tests cover the
session's activity, the route (token, bad tool, unknown run), following a log another process
appends to, and resuming after a seq.

Found on the way: the agent ran `npx playwright install chromium`, which fetched Playwright
1.66.1, downloaded Chromium build 1260 and deleted build 1259, which the repo's Playwright 1.66.0
uses: Bun installs never register a project with Playwright's browser cache, so 1259 looked
unused. Reinstalled 1259 from the repo's Playwright, which also registered it.

## 20 Dec 2026: health checks before every run, done by Gremlin (asked by Danish)

Danish: "whenever we initialize, all of these health checks should just happen. We cannot expect
the user to be doing this." What we had been checking by hand on Voice-router: whether the web
dev server ran, whether its backend on port 3000 ran, whether port 3000 was held by another app
(the ultra-whisper site), and whether the Chromium build Playwright needs was there (an agent's
`npx playwright install` had deleted one).

What Gremlin does now (PRD §15.4, "Health checks"):

- Before every run and session it checks the page, every local backend the app's dev server
  proxies to (read from the project's Vite or Create React App config, matched by port), and
  that a proxied health path is not 404 (another app on the port). It refuses to start with
  `app-not-ready` and a message naming the file, the paths and the port to start, and creates
  no run folder. Testing an app with its backend down only finds that the backend is down.
- It installs and registers the Chromium its Playwright launches: when the server starts, at
  `init`, `doctor` and before a run. `doctor` checked for any `chromium-*` folder before;
  now it checks the executable this Playwright launches.
- `gremlin init` and `gremlin doctor` print each dev server, its backends and whether each
  answers; init's example prompt uses the app's real address. The Studio's address check
  includes the backends.
- The MCP instructions tell the agent to start what an `app-not-ready` answer names in its own
  terminal and call again.

Not done: Gremlin does not start the app's servers itself. It cannot know which command starts
which server, and long-running processes belong in the developer's or the agent's terminal.

Checked: on Voice-router, `doctor` lists `web/vite.config.ts` on 5173 and `docs/vite.config.ts`
on 5174, both sending /health and /v1 to port 3000, and reports another app on that port while
the ultra-whisper site holds it. Tests cover reading both proxy forms, a CRA proxy and skipped
folders, matching by port, a backend that is down, another app on the port, the 412 with no run
folder, and the Studio's check.

## 20 Dec 2026: Gremlin knows which app it tests before the Studio starts (asked by Danish)

Danish: the Studio's address was hard-coded (`http://127.0.0.1:4319/`, the old demo shop), and
the agent pointing Gremlin at an app in OpenCode did not move it. Gremlin should know the address
before the Studio starts, or ask "which one do you want to connect to?" as a yes-or-no question.

Agreed change (PRD §15.4 "Where Gremlin points", §14 tool table):
- One target per project in `.gremlin/target.json` (`url`, `from`: studio-start, agent,
  studio or cli, `at`). Every run and session writes it, so the agent's `gremlin_open` moves
  it and the Studio follows within 5 seconds (until someone types in the field).
- `gremlin studio` chooses it first: `--url`, or in a terminal `Gremlin will test
  http://localhost:5173/ (web/vite.config.ts, answering). Connect to it? [Y/n]`; on no, the other
  dev servers by number or any address. Without a terminal it keeps the last target or takes the
  first dev server that answers. Then it says what is still down.
- New MCP tool `gremlin_app` (the 21st): the target, the dev servers with their backends and
  whether each answers, and `toStart`. `url` is optional on `gremlin_open` and `gremlin_run`
  (default: the target). The server's instructions tell the agent to call it first.
- `gremlin_open` now answers `app-not-ready` (not `invalid-url`) when the app or a backend does
  not answer, like `gremlin_run`.
- The dev server scan reads at most 300 folders, so a project in a home or temp folder stays fast.

Checked: server tests for the target routes (no target at first, the dev server list, PUT with and
without the token, a run moving the target); MCP tests for `gremlin_app` after the agent's run and
`gremlin_open` without a url opening the target.

## 20 Dec 2026: testing starts in the coding agent, which starts the app's servers (asked by Danish)

Danish: testing should start in OpenCode. The agent starts every server the app needs without
asking the user, then gives the Studio URL; put it in the system prompt.

I first ran it myself and read the two OpenCode sessions Danish had run. What I found:
- Both of Danish's sessions ended with "Invalid request. Check the request parameters." from the
  model's provider after about 20 minutes. OpenCode 2.6 calls MCP tools in code mode (the model
  writes a script that calls `tools.gremlin.*`), and every picture from every call in a script
  is attached to the result: one script that ran `gremlin_design` on three pages at two widths
  returned 54 pictures, 5.7 MB; the session's tool results reached 9.3 million characters.
- The MCP server started two Studios for one project (4318 and 4319): tool calls that arrived
  together each launched one, and the start question made the launch slower.
- A Studio started by the MCP server, with nothing running yet, pointed Gremlin at the docs app
  (the first config found) instead of the web app.
- Gremlin reported the docs app down while it was starting: Vite's first answers took longer
  than the 2-second probe.

Agreed change (PRD §15.4 "The agent starts what the app needs", "Pictures in results"):
- The server's instructions: call `gremlin_app` first, start each server in `toStart` in the
  background without asking, call again until it is empty, give the user the Studio URL, then test.
- `gremlin_app` returns `studioUrl`, `suggested` (the likeliest app when no target), and for every
  dev server and backend the package.json script that starts it; `toStart` items carry
  `command` and `cwd`. `gremlin_open` and `gremlin_run` use the suggestion without a url.
- One picture per result and 10 per run; past that, the path (`screenshot: true` still attaches).
- One Studio launch shared by concurrent calls, a 60-second wait for it, and a second
  `gremlin studio` stops before serving. A Studio without a terminal never picks a target.
- Dev servers count as down after 8 seconds without an answer.

Checked by running it: a headless `opencode run` on Voice-router with Danish's kind of prompt
("use Gremlin to test the UI and deeply review the app; use the studio") called `gremlin_app`,
started `npm run dev:api`, `npm run dev` in web and in docs in the background without asking,
planned http://localhost:5173/, answered the plan's questions from the code, started a run and
gave the Studio link. Tests cover the start commands (Voice-router's layout and an app at the
root), the suggestion, the target route's new fields, the picture budget and one picture per
design result.

Found later in the same trial, and fixed (bugs in Gremlin, no change to the PRD):
- A select inside its label (`<label><span>Amount</span><select>`) was named with every option's
  text, so its locator missed it and the agent's choice of $10 silently stayed $25. The name is
  now the label text before the select, and a select's name is matched as a prefix (the browser
  adds the chosen option after it), in runs and in repro scripts.
- A screen whose whole content is `role="status"` (Voice-router's payment-return page) had every
  control hidden as if it were a toast. A status region with a page heading, or one that fills
  much of the screen, is now the page.
- That same region counted as a loading indicator that never goes away. A status region now
  counts only when it is not `aria-busy="false"`, holds no heading, and shows a progress bar, a
  spinner graphic, loading words or no text; the repro script runs the same count.
- All 12 findings of a session that signed up first came back not reproduced: each replay signed
  up again with the same email. On a sign-up screen, an email now gets a fresh tag per replay.

Open, for Danish to decide: password fields are never filled (PRD §5, "Gremlin does not guess
credentials"), so the autonomous run's scenarios behind sign-up stalled and the agent typed its
password one key at a time with `press`.

## 20 Dec 2026: the agent types passwords in its sessions (agreed by Danish)

Danish agreed that agent-typed passwords should work. PRD §5 "Gremlin does not guess credentials"
still holds: Gremlin never chooses a password, and autonomous runs still never fill one. In an
agent session a password field is a fill the agent must give the value for (a test password for an
account it creates, or one the user gave it). The value stays in memory for the run; actions,
events, steps and repro scripts carry `[private 1]`; the browser types the value; Gremlin's
replays get it through `GREMLIN_PRIVATE` in the replay process's environment; a replay by hand or
after a restart types a generated test password; `redact()` scrubs the value from any stored text
as a second guard. PRD §15.4 "Passwords in agent sessions".

Checked: the session refuses a password fill without a value; the resolved action holds only the
token; the browser target types the real value while its events never contain it; a repro script
holds only the token and reproduces 3 of 3 with the value from memory, 0 without it.

## 20 Dec 2026: second OpenCode trial: passwords work; observe looked at an old screen; a token leaked

Checked live on Voice-router: the agent filled password fields directly (a wrong password got
"Invalid email or password", then it created an account), and no file of the session contains
the typed values; labels read `Fill "Password" with [private 1]`. The select fix held: the agent
added $10 of credits as chosen.

Fixed:
- `gremlin_observe` returned the screen as it was after the last action, so what changed on its
  own (a streaming demo's transcript) stayed invisible until the next action. It now looks at the
  page again, and a known screen's actions come from the latest look, not the first.

Stopped the trial: the agent ran `spacetime login show --token` looking for admin access, which
printed Danish's SpacetimeDB CLI token into the model's context (sent to the provider) and into
OpenCode's saved session. Told Danish to revoke it. The server's instructions now say: never read
or print credentials to get further (CLI login tokens, .env values, password hashes, auth
databases); test with accounts created in the app or given by the user, and report what could not
be reached. The first trial had read `data/auth.json` (user emails and roles); the second also
saw password hashes there.

## 20 Dec 2026: agents wrote their own browser scripts instead of using Gremlin

Seen in Danish's manual OpenCode sessions on Voice-router: the agent wrote Playwright scripts in
OpenCode's temp folder (a 22-page layout sweep of the docs app at two widths; earlier, sign-in and
admin flows), loading Playwright from inside Gremlin's install. Harmless to the app, but none of it
shows in the Studio, is kept as evidence, replays or reaches the report. The instructions now say to
do all browser work through Gremlin, and how to check many pages (gremlin_act goto plus
gremlin_design, or gremlin_run).

## 20 Dec 2026: Danish's third manual OpenCode session on Voice-router

The agent followed the new flow: `gremlin_app`, started the web app itself, gave the Studio URL
13 s in, wrote no browser scripts of its own, read no credentials, and typed a password it chose for
the account it created (stored as `[private 1]`; no Gremlin file holds it). 24 min, 140 tool calls,
no error; four runs (two agent sessions, two autonomous).

Gremlin's own faults, fixed:
- Nine of eleven session findings were "not reproduced": every replay stopped at step 3, a pricing
  FAQ button. Gremlin named it with its `aria-hidden` "+" ("…mean? +"); the browser does not, so
  the locator never matched (the click had also timed out in the session, raising a false
  dead-control signal). Accessible names now leave out `aria-hidden` parts (also a required
  field's "*").
- A step whose action failed is kept as evidence and ends its own trail, but later steps' trails
  leave it out, so one failed click no longer makes everything after it unreplayable. A failed
  navigation stays in (the page may have moved).
- The docs' DIARIZED preset, clicked twice, was "confirmed" dead: the second click rightly changed
  nothing. A control that already changed the page on that route, and is not a toggle (switch,
  checkbox, aria-pressed, aria-expanded), is no longer called dead for doing nothing again.

Left as is: SpacetimeDB (port 3001) was down and `gremlin_app` could not know it (no proxy entry);
the agent found it from console errors and started it. One model false positive ("Google sign-in
clears the email"), which the agent marked not-a-bug.

## 20 Dec 2026: the agent's session in the Studio, a staged prompt, and a cleaner run screen (asked for by Danish)

Danish's review of the Studio during a live session: show what the agent is doing and thinking,
not only its Gremlin calls; show in the header that it is working and for how long; keep run state
honest ("verify" while the agent was still working); remove before/after and the shortcuts; stop
the agent trace from covering the screen; a wider side panel with an agent panel.

- Agent feed (packages/server/src/agent-feed.ts): the Studio server follows OpenCode's event stream
  (`GET /api/event` on its background server, password from its service file, held in memory and
  never sent to the browser) for sessions in this project's folder: the user's prompt, reasoning and
  messages as they stream, each tool call with its input, Gremlin calls inside code-mode scripts,
  result and status, and when the session starts and stops working. Every text goes through
  `redact()` plus a token pattern, is cut short, and shows project paths as "./". Served as
  `GET /api/agent` and `GET /api/agent/events` (SSE, batched every 150 ms). Without OpenCode the
  panel shows Gremlin's own activity lines.
- Studio: an Agent tab beside Findings in a wider side panel (run screen and launch screen), a header
  pill "Agent working · m:ss" from the session's real busy time, phases named in words, and replay
  progress ("Replaying findings · 3 of 11", from a new `verify.progress` event). The launch screen
  opens a run the agent starts. Removed: the before/after switch, the Space key, the Shortcuts menu
  and the letter shortcuts (Escape still closes a detail), and the agent lines drawn over the stage.
- MCP instructions rewritten as six stages (set up, plan with a coverage list of screens, test every
  screen through Gremlin at desktop and phone width, flag with checks, confirm with verdicts, report
  with each finding's source "seen through Gremlin" or "from reading the code" and coverage).

## 21 Dec 2026: security fixes from the deep audit (asked for by Danish)

A source-only audit (no OS sandbox on this machine, so nothing ran during it) left 23 leads that
need validation and confirmed none. Danish ruled out other accounts on the same machine as
attackers. The six with the largest effect for a user who points Gremlin at a cloned project are
fixed here, each with a regression test. The theme they share: files a project can commit were
treated as if the user wrote them.

- A project's `.env` may still hold the key and other settings, but not `GREMLIN_LLM_BASE_URL`,
  `GREMLIN_ALLOW_ORIGINS`, `GREMLIN_LLM_OPENCODE_MODEL` or `GREMLIN_PRIVATE`: with the base URL, a
  committed `.env` could send the user's own key to a host of its choosing. Those come only from
  the user's environment; the CLI says on stderr which ones it ignored (core/project-env.ts).
- `/artifacts` answers carry `Content-Security-Policy: sandbox allow-same-origin; default-src
  'none'; ...` and `nosniff`. HTML in a run folder (a committed or copied run) was served live on
  the Studio's origin, whose page holds the write token. No script runs there now; report.html has
  none, and keeps its fonts and pictures.
- `.gremlin/server.json` is checked before use: port and pid must be plain numbers, and the
  address is rebuilt as `http://127.0.0.1:<port>/`; the stored url is ignored. `/api/status`
  names its pid to a caller with the token, and a server whose pid differs from the file's is not
  this project's (gremlin stop kills that pid). Browsers open through
  `rundll32 url.dll,FileProtocolHandler` on Windows instead of `cmd /c start`, which parsed `&`
  in a stored url or a project folder's name as a command separator.
- `gremlin init` registers the absolute command of a global install or a checkout, and
  `npx -y gremlin-test@<version>` for a project install or npx's cache; arguments are quoted for
  the shell OpenCode's shim needs. `npx gremlin-test` named a package nobody had published, so
  anyone who registered the name would have run as the user. The replay command the MCP tool
  suggests pins the version too.
- Replay scripts keep the run's origin limit: navigations to other origins are blocked in every
  tab and at every redirect hop, and service workers and downloads are off, as in the run. A replay
  types agent-typed passwords too, so it must not follow a page somewhere the run refused to go.
- Verification runs a copy of the script that imports Gremlin's own `@playwright/test` by
  absolute path, from a folder whose tsconfig.json ends Playwright's search. Run from the project,
  the project's `node_modules/@playwright/test` and its tsconfig `paths` both took precedence over
  NODE_PATH; both were shown to run planted code before the fix. The script on disk keeps the
  package name, so it can still be re-run by hand.

Left for later, recorded in the audit report: the rest of the leads (among them committed
`.gremlin/target.json` skipping the local-address check, report numbers interpolated raw, the
design-reference and trim containment, Windows bare commands found in the project folder first)
and the MCP tool annotations, which the audit did not reach.

## 21 Dec 2026: the Studio opens on the agent's session while the agent works (asked for by Danish)

Danish opened the Studio while his coding agent was already working in the project and got the
start form ("Release a gremlin into your app"), with the agent's session tucked into the side
panel, below the fold on a narrower window. That reads as if nothing is happening. The start
screen now leads with what the agent is doing:

- While an OpenCode session in this project is working, or went idle less than 10 minutes ago
  (an agent that just asked the user something), the main area is the agent's session: its
  prompt, reasoning, messages and tool calls, with its real working time, under "Your agent is
  testing" (or "is waiting", "was stopped", from the session's real state). A live run shows
  as a "Live in the browser" row. The form is behind "Start a run yourself"; "Back to the
  agent" returns. The header's agent pill also returns to it.
- The screen waits for the agent's state and the run list (or 1.5 s at most) before it draws,
  so the form no longer flashes up first. Once drawn, a dropped connection does not blank it.
- Following moved from the start screen into the app: opened while a run is live, the Studio
  goes straight to that run; a run that starts later opens from the start screen, or from a
  finished run the Studio was following (the agent's plan run ends, its session starts). It
  never leaves a live run or the ledger, nor a run someone opened from the history themselves.

## 21 Dec 2026: a Fix button in the Studio hands findings to the agent (asked for by Danish)

Not in the PRD. Danish asked for it: Gremlin finds the bugs, and the same screen should start
fixing them, so the loop closes where the evidence is (and shows how fast the agent fixes on
Nexus/Fireworks). Also fixed: "Accept as the design system" worked (it wrote
gremlin.design.json and DESIGN.md) but said so only in small grey text, so it looked like it
did nothing. The button now reads "Accepted" in the success colour, the note says where the
files went, and a toast confirms.

- Each finding (unless cleared or a duplicate) and each measured design issue has **Fix with
  your agent**, with an optional note. The server builds a short prompt (`@gremlin/core`
  fix-prompt.ts): the finding's id and title, then "read it with gremlin_finding, make the
  smallest change, confirm with gremlin_replay, tell me what you changed". A design issue's
  prompt carries its measurements, Gremlin's suggestion and the shared token, and asks for the
  project's own tokens and a re-check with gremlin_design. The note goes last, as the person's.
  Everything passes through `redact()`; the note is cut at 2000 characters.
- The server queues the prompt into the folder's current OpenCode session (`POST
  /api/session/{id}/prompt`, delivery `queue`: it waits for the agent's current work, never cuts
  into a turn). Verified against OpenCode 2.6 with a throwaway session (inbox only, then
  deleted). The route needs the server's token, like every write.
- Without a session (another agent, or none), the same prompt is copied to the clipboard.
- Each replay of a finding (the agent's gremlin_replay or the Studio's Replay button) is kept
  in the run folder's fixes.json with when its fix was sent. A replay after the fix that still
  reproduces it shows "The fix did not hold" and **Fix again**, whose prompt tells the agent so;
  a replay that passes shows "Fixed". A replay before any fix is not a failed fix.
- The model calls are the agent's own, in OpenCode; Gremlin makes none for this.

## 21 Dec 2026: focus on a design issue, look again, follow up and settle (asked for by Danish)

Not in the PRD; Danish asked for it right after the Fix button.

- **Focus.** Opening a design issue in the Design tab turns the stage into that issue's page
  (the screenshot Gremlin measured), scrolled so its elements sit in the middle, each in a
  glowing frame drawn from the measured boxes. The frame pulses three times, then holds; it keeps
  pulsing only while the agent works on the issue's fix (a session busy since the fix was sent),
  with the agent's latest step and real working time beside it. `prefers-reduced-motion` stops
  the pulse.
- **Look again.** One fresh screenshot of that section of the app as it is now
  (`@gremlin/target-web` look.ts: open the page at the measured viewport, let it settle, shoot the
  region around the boxes; it clicks and types nothing, and only the run's origin loads). Kept in
  the run folder; the stage shows Before (cut from the measured screenshot) beside Now.
- **Follow up, settle.** After a fix goes out, **Settle** records that the person accepts it
  (fixes.json `settledAt`, and it can be taken back); **Not yet** sends the agent a follow-up in
  their words, with what it is about and how to check (gremlin_replay, or the page through Gremlin).

## 21 Dec 2026: the agent tests in sessions first; gremlin_run comes after, short

Danish saw the agent "stuck in a loop" and unable to reach the dashboard. The instructions had
not changed since the session that signed up and reached /overview; the agent chose differently:
straight after the plan it started a 10-minute gremlin_run, which cannot sign in, and no session
can open while a run goes, so for 10 minutes Gremlin re-clicked the public pages (Sign in, the
pricing FAQ) and the agent waited. Sign-up also could not have worked then: SpacetimeDB, which
holds the app's accounts, had stopped with the OpenCode service restart (restarted since).

Now stage 3 says it outright: test screens in a session first, sign up or in through gremlin_act
for screens behind a login, one gremlin_design per screen and width (never again on a screen
already reviewed), and only afterwards, if time remains, a gremlin_run of 3 to 5 minutes. The
gremlin_run description says it cannot sign in and blocks sessions while it runs; the plan's
answer ends with the same next step.
- Also asked for by Danish: set-up now tells the agent to start every service the backends
  need, above all what sign-up and sign-in depend on (a database such as SpacetimeDB, an auth
  server, docker compose services), from the README, docker-compose and the backend's config,
  and to check that signing up or in works before testing screens behind a login. gremlin_app
  sees only the dev servers and the backends they call; its answer says so.

## 21 Dec 2026: the design review judges by principle

Danish asked for a review grounded in design principles (Gestalt: proximity, similarity, spacing)
and for contrast to be fundamentally correct. On a test page with planted problems, the old
prompt reported a decorative watermark and a disabled button as high contrast failures (from
measurement), missed a form whose labels sat nearer the wrong field, uneven card gaps and a
section heading smaller than the titles under it, and offered taste ("feels left-heavy").

- Measurement (target-web): text WCAG 1.4.3 exempts is not measured for contrast: a disabled
  control or one in a disabled fieldset (`:disabled`, `aria-disabled`), and text hidden from
  assistive technology (`aria-hidden`, `inert`).
- Prompt (brain, promptVersion 3): `DESIGN_PRINCIPLES` ranks correctness first (no clipping or
  overflow, no broken image or fallback font, WCAG AA 4.5:1 or 3:1 for large text, contrast only
  from the measured ratio), then proximity, similarity, alignment, rhythm, hierarchy, common
  region, and says how to look (compare repeated items side by side, find what each label is
  nearest, compare headings with the text under them, report only what is plain). Contrast on
  text people need to read is never intentional. Opinions start with the principle they break;
  none about contrast, colour or taste.
- maxTokens 16,000 and a 60 s timeout: at 6,000 the model reasoned past the cap every time and
  the no-reasoning retry judged worse (it invented an alignment problem). With room to reason:
  one call of about 6 s, and in two runs the same three correct opinions and no wrong ones.

## 21 Dec 2026: the Studio stays on the run a fix was sent from; a quieter agent panel

Danish: after "Fix with your agent", the Studio jumped to a new session and lost the run, and
he had to go back to the start screen to find it. Cause: while following the agent, a new run
replaced a finished one, and the fix prompt's re-check (gremlin_open, gremlin_design,
gremlin_finish) opens a new session run. Now sending a fix or a follow-up stops following:
a run the agent starts is offered in the top bar ("New agent session"), and from it "Back to
your run" returns. Replays already stayed in the run.

Also asked for: a less crowded Studio.
- Agent panel: the user's and the agent's messages and Gremlin calls stay; thinking, reads,
  searches, commands and edits between them fold into one line per stretch ("2 thoughts · read
  3 files · 1 command", edited files named, the current step live). Lone thoughts join the next
  stretch. Long messages clamp to four lines, thinking to two; rows share one icon column.
- Finding: steps to reproduce, evidence, and severity and note are one line each until opened;
  the verdict buttons and Replay stay in view. The decided verdict button had dark text on a
  dark ground in dark mode (the outline button's dark styles won); fixed.
- Dark mode: page #1b1a22, panels #2b2a37, cards on a panel #393849, stronger borders.
- A planning run says what it does: "Mapping the app for the plan · 6 screens found · trying
  /pricing", then "Mapped 6 screens for the plan · see Plan", and its findings list says it does
  not look for bugs. The plan run tries each control on a page (the pricing FAQ, one answer after
  another), so the screen looked unchanged while it worked.

## 21 Dec 2026: the package is gremlin-tester

Danish chose `gremlin-tester` (free on npm, as are its punctuation variants). The name has no
"mcp" in it: `gremlin-mcp` is Apache TinkerPop's official MCP server for its Gremlin graph
language, so a Gremlin MCP name would be read as that one, and npm would refuse its punctuation
variants. MCP is in the description and keywords instead (mcp, mcp-server,
model-context-protocol, opencode, ai-agent). The commands are `gremlin` and `gremlin-tester`;
README title "Gremlin UI Tester". A global install is named by its absolute path in OpenCode's
config, so existing setups keep working; a project or npx install runs `npx -y
gremlin-tester@<version>`.

## 21 Dec 2026: the README is the product page

Danish asked for a professional README: the product is called **Gremlin Tester** (the title,
the package description and its README). The README leads with a Studio screenshot
(`docs/images/studio.png`, a finding reproduced 3 of 3 on Voice-router, his own app), then
install, the agent loop, the design review and the Studio. The status table and the measured
results sections were removed; the evidence stays in this file and in
`docs/with-and-without-gremlin.md`. Model setup is documented through OpenCode only: the
`GREMLIN_LLM_API_KEY` path is no longer described in the README, though the code still reads it
for evals. How it is built, cut lines, limitations and disclosures stay; the disclosures now
name the Studio's real fonts (Mulish, JetBrains Mono).
