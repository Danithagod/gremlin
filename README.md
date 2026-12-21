# Gremlin UI Tester

On npm as `gremlin-tester`; the command is `gremlin`.


An exploratory tester for web apps that coding agents drive while you build. Your agent
(OpenCode, over MCP) starts the app's dev servers, opens each screen through Gremlin's real
browser, acts on it the way a user would, and flags what is wrong as a check. Gremlin watches
every step (errors, failed requests, dead controls, layout, accessibility, design) and
replays each flagged bug three times in fresh browsers before anyone sees it. It can also run
on its own: map the app, ask what it cannot know, plan the scenarios most likely to break, and
explore like a hostile, tireless user. It learns the app's design system from its own screens
and flags components drawn slightly wrong. Every finding comes back with evidence, a
Playwright script that reproduces it, and a brief a coding agent can fix from: suspect files,
a hypothesis to test, and the command that checks the fix. You watch the agent work and review
findings in a local Studio, and stamp each one as a real bug or not.

> Release a gremlin into your app. Come back to a verified list of what it broke.

Built for the Fireworks Ultra-fast Buildathon (Indie track) on Nexus Auto with open models only.

## What works today

| Piece | State |
|---|---|
| `gremlin run <url>` explore + record | ✅ |
| Screen fingerprinting, action enumeration, risk denylist | ✅ |
| All 30 PRD detectors (exceptions, console, network, navigation, layout, perf, forms, a11y, soak) | ✅ |
| Findings pipeline: cluster → triage → dedupe → repro script → verify ×3 | ✅ |
| `gremlin replay <finding>` | ✅ |
| Chaos mode (12 tactics incl. viewport swings, throttle, zoom, keyboard-only, click-while-loading) | ✅ |
| Soak mode with drift detection and live degradation charts | ✅ |
| Studio: launch, live run, flight recorder, state map, degradation, review with verdicts, ledger | ✅ |
| `gremlin report <runId>` static HTML | ✅ |
| `gremlin eval` against the planted bugs | ✅ (keyed on the verified repro check — see Results) |
| MCP server (`gremlin mcp`), set up by `gremlin init` | ✅ registered in OpenCode; the agent drives sessions, runs, reads, replays |
| Agent sessions: `gremlin_open`, `gremlin_observe`, `gremlin_act`, `gremlin_flag`, `gremlin_finish` | ✅ every flagged bug replayed 3 times in fresh browsers |
| The agent starts the app's own dev servers and backends first (`gremlin_app`) | ✅ only `npm run <script>` inside the project |
| Passwords the agent types are kept as `[private n]`, never stored or logged | ✅ |
| Studio Agent tab: the coding agent's live session (prompt, reasoning, Gremlin calls) | ✅ through OpenCode's background server |
| Studio Fix button: hands a finding or design issue to the agent's session, with your note; the replay shows if the fix held, and "Fix again" says so | ✅ through OpenCode's background server; copies the prompt for any other agent |
| MCP inputs checked before they reach the server (ids, paths, one step per call, size limits) | ✅ |
| Mission mode (Brain-proposed journeys) | ✅ built |
| Brain: `direct`, `opencode`, `off` adapters | ✅ direct verified live with a key; `opencode` verified live through OpenCode's background server, no key; code-only fallback works |
| Verdict loop: per-detector precision, triage calibration examples, "ignore similar findings" | ✅ |
| Understand, ask, plan: features, dependencies, scenarios, questions (`gremlin.plan.json`) | ✅ |
| Coverage: every safe control on the planned screens tried once | ✅ |
| Learned design system: component variants across screens, drift judged one question at a time, `DESIGN.md` | ✅ |
| Design review by principle: WCAG AA contrast from measurement only (disabled controls and decoration exempt), then proximity, similarity, alignment, rhythm, hierarchy and common region; each opinion names the principle it breaks | ✅ |
| Agent brief: suspect files, hypothesis, check command (`gremlin_finding`) | ✅ |
| MCP: 21 tools, plan-first loop (`gremlin_app`, `gremlin_plan`, `gremlin_design_system`) | ✅ |

## Quick start

```bash
bun install                              # Bun 1.3+ installs; Node 22+ runs everything
bun run build
node apps/buggy-shop/server.mjs          # demo app on http://127.0.0.1:4319
node apps/cli/dist/index.js run http://127.0.0.1:4319/ --steps 120
node apps/cli/dist/index.js studio       # http://127.0.0.1:4318
node apps/cli/dist/index.js mcp          # MCP server on stdio for coding agents
```

Add a model. With OpenCode 2.6+ running and set to an open model (`nexus-fireworks/auto`), there
is nothing to add: Gremlin asks OpenCode's background server, through your OpenCode login.

```bash
opencode service start                   # if it is not running already
node apps/cli/dist/index.js doctor       # "Through: OpenCode server at http://127.0.0.1:…"
```

Or call Fireworks directly with a key (this also shows which open model served each call):

```bash
export GREMLIN_LLM_API_KEY=fw_...        # never committed, never logged
node apps/cli/dist/index.js doctor       # confirms a one-token auto call and names the model
# or keep the key in a gitignored repo-root .env and run with:
node --env-file=.env apps/cli/dist/index.js doctor
```

Run the scored eval (explore + mission + chaos + soak; the demo configuration allows
"Place order" per PRD 17):

```bash
node --env-file=.env apps/cli/dist/index.js eval --time 5m
```

`gremlin doctor` reports whether the key is set without printing it, whether a request
succeeds, and which model served it. A run needs a model; only `gremlin eval --brain off`
runs code-only, to measure what the model adds.

### With your coding agent

Install it into your app from npm:

```bash
cd path/to/your-app
npm i -D gremlin-tester                                 # or: bun add -d gremlin-tester
npx playwright install chromium                       # once, if Chromium is not installed
npx gremlin-tester init                                 # adds Gremlin to OpenCode as an MCP server
npx gremlin-tester studio                               # optional: watch the agent in the Studio
```

To try changes from this repo, pack it and install the tarball instead:
`bun run pack` writes `.pack/gremlin-tester-0.1.0.tgz`, then `npm i -D path/to/that.tgz`.

Then ask the agent, for example: "Use gremlin to test http://localhost:5173/, then fix the
confirmed bugs and replay them." Gremlin's MCP instructions give the agent this loop:

1. **Set up.** `gremlin_app` names the app and every dev server and backend the project
   declares; the agent starts the ones that are not answering (`npm run <script>` inside the
   project only).
2. **Plan.** `gremlin_plan` explores briefly and returns the plan and its questions. The agent
   answers from the code (`answers`), asking you only what it cannot know. A "yes" that names a
   rule becomes a declared claim checked on every run.
3. **Test every screen.** `gremlin_open`, `gremlin_observe`, then `gremlin_act` through what a
   user does there; `gremlin_design` reviews the screen's design. Passwords the agent types are
   kept as `[private n]`: the browser types the real value, nothing stores it.
4. **Flag.** `gremlin_flag` states each bug as a check Gremlin can test, on the step where the
   agent saw it.
5. **Confirm.** `gremlin_finish` and `gremlin_wait`: every flag is replayed three times in fresh
   browsers. `gremlin_findings` and `gremlin_finding` give each finding's evidence and brief
   (claim, suspect files with lines, hypothesis, check); the agent records `gremlin_verdict`.
6. **Report and fix.** `gremlin_report` gives the Studio report link. After a fix,
   `gremlin_replay` re-runs the reproduction three times: `fixed` or not. In the Studio, **Fix
   with your agent** on a finding or design issue sends it to the agent's OpenCode session (with
   an optional note), opens the agent's panel to watch it work, and shows whether the replay
   after the fix still reproduces it; **Fix again** tells the agent it did not hold. **Settle**
   accepts a fix; **Not yet** sends the agent a follow-up in your words. Opening a design issue
   focuses the stage on its page with the measured elements in a glowing frame, and **Look again**
   shoots that section of the app as it is now, beside what Gremlin measured.

Instead of driving the browser itself, the agent can start a full automatic run with
`gremlin_run` (coverage, scenarios, chaos, soak, the design pass, verification).
`gremlin_design_system` shows the learned variants and drift with crop pairs; `accept` writes
`gremlin.design.json` and `DESIGN.md` into the project, `variant` keeps a drift on purpose.

## Results (honest, measured)

### The same agent with and without Gremlin (20 Dec)

One agent (OpenCode 2.6.4, `opencode run --auto`, `nexus-fireworks/auto`), one app Gremlin was
not tuned on (Danish's Voice-router: web app, docs site and API, run locally), the same prompt
to test the UI and review the app. For the second run the Gremlin MCP server was switched on
and the prompt asked the agent to use Gremlin and the Studio; nothing else changed.

| | Without Gremlin | With Gremlin |
|---|---|---|
| Time / cost | 10.6 min / $0.59 | 38.7 min / $0.45 |
| How it saw the UI | Installed Playwright in a temp folder and wrote four scripts | About 100 actions, 116 observations and 29 design reviews through Gremlin |
| Bugs reported | 9 | 18 confirmed + 4 leads |
| Replayed to confirm | none | every confirmed bug, 3 of 3, in fresh browsers |
| Found only by this run | 6 (four from reading code) | 15 confirmed |

Without Gremlin the agent was fast and good at bugs that code reading finds, but it checked
numbers instead of looking: it reported "no horizontal overflow at 1440px or 390px" on public
pages and "no page errors" on the docs, and missed the docs overflow at phone width and the
white-on-beige code blocks on every docs page. With Gremlin the agent missed one behaviour that
looked intended (an "Add credits" button that mints free credits). One run of each; details and
caveats in [`docs/with-and-without-gremlin.md`](docs/with-and-without-gremlin.md).

### Planted bugs (18–19 Dec): plan, design system, brief

All runs on `buggy-shop`, Nexus Auto (`auto`, open models only), `gremlin eval` defaults
(5 min, explore + plan + chaos + soak). Each phase now shares those 5 minutes with planning,
scenarios, the contract exercise and the design pass, which the 16 Dec runs below did not have.

**Detector bugs (B01–B14), keyed:**

| Run | Recall | Model calls | Missed |
|---|---|---|---|
| `03-22-31` first run with the plan stage | 7 / 14 | 76 | scenarios starved, checkout never reached |
| `03-48-53` schedule fixed | 12 / 14 | 66 | B03, B09 |
| `16-22-03` history after submits, trail replays | 12 / 14 | 56 | B03, B07 |
| `16-29-07` same code; the plan's checkout stopped at "loads" | 7 / 14 | 51 | no order placed |
| `16-59-48` main path completes forms; writing replays run alone; chaos +3% | 13 / 14 | 47 | B03 |
| `17-08-48` invalid fields named in the finding | 14 / 14 | 55 | none |
| `17-13-45` same code | 13 / 14 | 53 | B03 |
| `09-03-47` (19 Dec) steadier design review; Back checked only after a real navigation | 13 / 14 | 51 | B01: exploration opened only the first product's dialog |

**Three runs in a row (`gremlin eval --repeat 3`, 19 Dec).** One run's recall can be luck, so
these are the numbers to quote:

| Code | Runs | Worst / median / best | Credited in fewer than 3 runs |
|---|---|---|---|
| 19 Dec, tokens and claim conditions | `09-45-37`, `09-50-34`, `09-55-29` | 10 / 11 / 13 | B11 0/3, B02 1/3, B03 1/3, B07 2/3 |
| + repro and chaos timing fixes | `10-08-42`, `10-13-46`, `10-18-43` | **11 / 12 / 14** | B02, B03, B07, B08, B09 2/3 each |

The first set found two old bugs in Gremlin, both fixed in the second: B11 was detected
every run but its replay retyped a search that had filtered the list away, and one chaos
tactic could spend the whole 31 s chaos window. What is left is real variance: a run whose
54 s of exploration does not reach `/checkout` plans no checkout scenario and misses the three
order bugs (B07, B08, B09, run `10-13-46`), and the quantity check (B02) is the last chaos
tactic and does not always fit. Summaries are in `.gremlin/evals/`.

With the model off (`--brain off`, no plan, no scenarios) the same 5 minutes find 8 / 14
(`17-18-32`): the bugs behind a filled cart and a placed order need the model's scenarios.
Recall still moves with the plan the model writes. The rows from `16-59-48` to `17-13-45` are consecutive runs,
not picked; every run between fixes, worse ones included, is in `docs/decisions.md`.

**Design drift (set D, PRD §17.3):** six near-miss drifts, each one component on one page.

| Run | Drifts measured | Judged drift by the model | Near-duplicates not planted |
|---|---|---|---|
| `--bugs d`, model off | 6 / 6 | none judged | 0 |
| `--bugs off`, model off (clean shop) | n/a | n/a | 0 |
| `--bugs d`, keyed (31 calls) | 6 / 6 | 6 / 6 | 0 |
| `--bugs d`, keyed, 19 Dec code (drift judged only with both crops) | 6 / 6 | 6 / 6 | 0 |

Set D and B01–B14 were written by the people who built the detectors and the learner, after
the thresholds were set: they are regression tests, not held-out measures. What changed and
why is in `docs/decisions.md` (18 Dec).

### Outside this repo (19 Dec): the Voice-router docs site

An app Gremlin was not tuned on (Danish's own; 20 pages, Vite + React), keyed, 5 minutes, two
consecutive runs of the same code with the same settings:

| | 18 Dec code (3 runs) | 19 Dec code (`08-48-39`, `08-55-03`) |
|---|---|---|
| Measured design issues | 15, 8 of them "high" | 14 and 14, 4 "high" in each |
| Design facts shared between runs | 48–50% (95% when the same pages happened to be picked) | 100% |
| Same issue ids, severities and pages in both runs | no | yes |
| One faint header label on three pages | 3 issues | 1 issue listing the 3 pages |
| Design-review model calls | 4 | 4 |

Every high-severity issue was checked against its crop by hand: a 2.65:1 subtitle, a 2.37:1
callout title, 2.18:1 code-block labels and content cut off at 390 px. Functional findings still
vary between the two runs (3 and 5 confirmed), and two of them were false positives, both fixed
since: a property written about the sidebar that a search filters, and a Back check after a
copy button.

**With the project's own tokens (19 Dec, `09-36-56`, `10-24-49`).** No design reference was
set; the run found `src/styles.css` (24 variables) and used it. Contrast issues are named by
token pair, one issue across pages: `--text-light on --surface` on /, /getting-started and a
third page, `--text-light on --bg-hover` on the callouts. Code alone pairs every text token
with every surface token: four `--text-light` pairs fail AA (2.15–2.89:1), listed in DESIGN.md
with the pages they were measured on. Text that fails only because it is faded is not blamed
on its tokens ("the tokens --surface on --text-main pass at 19.8:1; the text is faded by
opacity"). The sidebar findings are gone; claims about a list are not judged while its search
has text. One new confirmed finding (3 / 3): after the Multilingual preset the playground sends
`"language": "auto"` while its Language dropdown still shows English.

### Earlier (16 Dec): explore, mission, chaos, soak only

Keyed `gremlin eval --time 5m` runs against `buggy-shop` (14 planted bugs) with the direct
adapter on Nexus Auto (`auto` endpoint, open models only). Served models seen in the ledger
across runs: `deepseek-v4p1-flash-1214-ultrafast`, `glm-5p3`, `glm-5p3-flash`.

**How planted bugs are credited.** The eval never matches prose or detector names in a
finding's title. A planted bug is credited only when a finding's reproduction script
actually asserted the planted symptom (the verified `repro.check` records the detector,
action, route and observed data of the passing assertion) with a complete 3-of-3 replay,
and one finding can earn credit for at most one planted bug. This is covered by
`packages/engine/src/eval.test.ts` (a dead "Help" button cannot be credited as B03, a
partial replay scores nothing, two findings cannot both claim one bug).

The earlier runs #11–#15 (13/14) were scored with a looser detector-name matcher that
could credit one finding for several bugs; they are superseded by the check-keyed runs
below. Re-running the honest scorer on the 15 Dec code first gave 6/14, which exposed real
regressions; fixing those, then fixing what a cold-cache run uncovered (sequential
verification overrunning the deadline, chaos trails that did not rebuild cart state, no
numeric hostile-input tactic, flaky repro assertions), produced the runs below.

| Run (2026-12-16) | Cache | Wall clock | Steps | Model calls | Findings | Confirmed | Recall |
|---|---|---|---|---|---|---|---|
| `09-51-27` first honest run (`--steps 120`) | warm | 3.2 min | 120 | 37 | 11 | 8 | 6 / 14 (43%) |
| `09-56-15` demo allowance + budget + repro fixes | warm | 4.9 min | 166 | 44 | 17 | 16 | 11 / 14 (79%) |
| `10-02-29` chaos history/numbers + soak loops | warm | 5.1 min | 172 | 20 | 18 | 18 | 12 / 14 (86%) |
| `10-08-23` soak loop rewrite | warm | 5.2 min | 172 | 15 | 21 | 21 | 13 / 14 (93%) |
| `10-14-20` before cold-cache fixes | warm | 4.9 min | 172 | 5 | 19 | 19 | 14 / 14 (100%) |
| `10-48-11` cold, before fixes | cold | 4.9 min | 136 | 60 | 16 | 14 | 10 / 14 (71%) |
| **`10-54-30` cold cache, after fixes** | **cold** | **4.7 min** | **145** | **69** | **18** | **18** | **14 / 14 (100%)** |
| `10-59-20` B07 repro flaky (fixed) | warm | 4.5 min | 172 | 29 | 19 | 18 | 13 / 14 (93%) |
| **`11-09-37` model off (code-only)** | **—** | **3.9 min** | **173** | **0** | **16** | **16** | **14 / 14 (100%)** |
| `11-13-33` warm variance | warm | 4.4 min | 174 | 14 | 17 | 17 | 14 / 14 (100%) |
| `11-25-54` B03 repro flaky (fixed) | warm | 4.2 min | 173 | 5 | 16 | 15 | 13 / 14 (93%) |
| **`11-31-27` final code, warm** | **warm** | **4.1 min** | **170** | **5** | **16** | **16** | **14 / 14 (100%)** |

Cold-cache run `2026-12-16T10-54-30-024Z-e92fff` (first run, empty `.gremlin/cache`):
18 findings, all 18 confirmed 3/3, 69 model calls, 4.7 min, 4 unexpected confirmed (22%).
Final warm run `2026-12-16T11-31-27-666Z-ed1780`: 16 findings, all 16 confirmed 3/3, 4.1 min,
5 model calls, 2 unexpected confirmed (12.5%). Model-off run
`2026-12-16T11-09-37-753Z-5e8750`: completes in 3.9 min with zero model calls, 14/14
confirmed, 2 unexpected. Every PRD 3.3 target is met under the strict scorer: recall 14/14
(target 10/14), wall clock under 6 min, model calls under 150, noise under 30%, and the
model-off fallback completes with raw findings.

**Noise.** In the final run the two confirmed findings that do not match a planted bug
are a dead "View details" button after searching (a symptom of the B01 exception) and an
unlabelled `<html>` on the app's own 404 page. Both are kept in the report rather than
filtered out.

**Variance and history.** Cold and warm runs both reach 14/14; the two intermediate 13/14
runs were detected-but-flaky repros (B07's response timing and B03's page-render snapshot),
fixed by polling for network responses and waiting for a stable screen in generated
scripts. With the model off the pipeline still completes and reaches 14/14.

Clean-app check (PRD 17): `?bugs=off` survives SPA navigation and gates all 14 planted
bugs. Re-checked with the final chaos/soak tactics and the demo app's mobile nav CSS fixed
(the header links genuinely overlapped and had sub-24px tap targets): keyed run with
explore+mission+chaos+soak against `?bugs=off` (`--allow-destructive`, run
`2026-12-16T11-18-03-131Z-4e157d`): 162 steps, 14 surfaces, mission completed checkout,
soak 0 signals, **0 findings, 0 confirmed** in 3.3 min.

Real-app check (PRD 3.3): two runs that are not the buggy demo —

| App | Steps | Result |
|---|---|---|
| Gremlin Studio itself (React SPA) | 35 | completed, 9 screens, 11 signals, no crash |
| buggy-shop with `?bugs=off` (clean app) | 40 | completed, 0 findings |

TodoMVC was the intended third-party app, but its published example artifacts are no longer
reachable from the CDN (404), so the check ran against the Studio and the clean shop instead.
That is a narrower real-world check than the PRD asks for and is recorded as such.

## How it is built

```
packages/core       types, events, fingerprinting, run store, redaction
packages/target-web Playwright target, detectors, settle, axe, metrics, verification
packages/brain      the only place model calls happen; adapters, tasks, budget, cache, ledger
packages/engine     explore/chaos/soak, frontier, graph, findings pipeline, repro, report, eval
packages/server     local HTTP API + SSE, run manager, verdicts, agent sessions, the agent feed
packages/mcp        the MCP server coding agents use (21 tools); talks to the local server
apps/cli            the gremlin command (run, studio, stop, init, report, replay, eval, mcp, doctor)
apps/studio         React Studio (shadcn/ui, Gremlin brand theme, light + dark)
apps/buggy-shop     demo app: 14 detector bugs (B), held-out functional bugs (F), 6 design drifts (D)
apps/buggy-ledger   second demo app: a shared-expenses tracker with planted functional bugs (F)
```

Principles kept: no Playwright import outside `target-web`; every Brain call behind one
interface with a code-only fallback; everything is an event in `events.jsonl`, and the UI,
report and eval are derived from it.

## Cut lines (PRD 19.7)

The map screen (first on the PRD cut list), the MCP server and mission mode were all built
after all. Mission mode runs after explore and before chaos so hostile passes can build on
the journeys it discovers; its journeys are capped at 1 by default (`GREMLIN_MISSIONS`) to
fit the time budget. Reviewer notes, severity overrides and "ignore findings like this"
ship with the verdict stamp.

## Limitations

- Chromium only. Web apps only.
- For apps you own. Only local addresses can be tested unless you list an origin in
  `GREMLIN_ALLOW_ORIGINS`. Actions that look destructive (delete, pay, sign out) are skipped
  unless you pass `--allow-destructive`.
- A project's `.env` may hold the key, but not `GREMLIN_LLM_BASE_URL`, `GREMLIN_ALLOW_ORIGINS`
  or `GREMLIN_LLM_OPENCODE_MODEL`: a cloned project must not choose where your key and
  screenshots go. Set those in your own environment. Replays keep the run's origin limit.
- The Studio is a local desktop tool with no user accounts: it binds to 127.0.0.1, checks the
  Host header, and every change needs the server's own token.
- A model is required: OpenCode's background server or `GREMLIN_LLM_API_KEY`. Only
  `gremlin eval --brain off` runs code-only, to measure what the model adds.
- Verification runs the generated script three times; `flaky` and `not-reproduced` are real
  outcomes, not errors.
- Screenshots are stored at viewport size, not downscaled to 1280 px (no native image
  dependency was allowed); the report scales them in CSS.
- With the model off, finding titles are the detector message, not a judged sentence.

## Disclosures

- Everything in this repository was written during the build week (first commit 2026-12-15).
- No prior project code was reused. The Studio and report use a Gremlin brand theme built
  on shadcn/ui primitives (Radix, Tailwind CSS v4, lucide-react, sonner, next-themes); this
  supersedes the PRD section 16 "hangar log" styling at the project owner's request.
- Libraries: Playwright, axe-core, Zod, Hono, React, Vite, Commander, the MCP SDK, Vitest,
  Radix UI, Tailwind CSS, lucide-react, sonner, next-themes. Fonts (B612, B612 Mono, Barlow
  Condensed) are self-hosted woff2 files from Google Fonts.
- The demo app's bugs are planted on purpose; `?bugs=off` turns them off.
- No API key is committed. `.env` and `.gremlin/` are gitignored.
