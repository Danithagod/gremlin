# Gremlin

An exploratory tester for web apps. Point it at a URL; it explores like a hostile, tireless
user, records everything, and comes back with a list of findings — each with evidence and a
Playwright script that reproduces it. You review them in a local Studio and stamp each one
as a real bug or not.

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
| MCP server (`gremlin mcp`) | ✅ registered in OpenCode; agent can run, read, replay |
| Mission mode (Brain-proposed journeys) | ✅ built |
| Brain: `direct`, `opencode`, `off` adapters | ✅ direct adapter verified live with a key; code-only fallback works |
| Verdict loop: per-detector precision, triage calibration examples, "ignore similar findings" | ✅ |

## Quick start

```bash
bun install                              # Bun 1.3+ installs; Node 22+ runs everything
bun run build
node apps/buggy-shop/server.mjs          # demo app on http://127.0.0.1:4319
node apps/cli/dist/index.js run http://127.0.0.1:4319/ --steps 120
node apps/cli/dist/index.js studio       # http://127.0.0.1:4318
node apps/cli/dist/index.js mcp          # MCP server on stdio for coding agents
```

Add a model:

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
succeeds, and which model served it. With no key the run still completes: every Brain task
falls back to code.

## Results (honest, measured)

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
packages/server     local HTTP API + SSE, run manager, verdicts
apps/cli            the gremlin command
apps/studio         React Studio (shadcn/ui, Gremlin brand theme, light + dark)
apps/buggy-shop     demo app with 14 planted bugs and bugs.json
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
- The Studio is a local desktop tool; no auth, binds to 127.0.0.1 only.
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
