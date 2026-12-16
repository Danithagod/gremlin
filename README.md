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
pnpm install
pnpm build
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
regressions (the eval's demo destructive allowance had been dropped, replay steps were
consuming the step budget and starving soak, `reproChain` dropped same-surface fills, and
soak's loop finder picked no-op self-loops). After fixing those:

| Run (2026-12-16) | Wall clock | Steps | Model calls | Findings | Confirmed | Recall |
|---|---|---|---|---|---|---|
| `09-51-27` before fixes (`--steps 120`) | 3.2 min | 120 | 37 | 11 | 8 | 6 / 14 (43%) |
| `09-56-15` demo allowance + budget + repro fixes | 4.9 min | 166 | 44 | 17 | 16 | 11 / 14 (79%) |
| `10-02-29` chaos history/numbers + soak loops | 5.1 min | 172 | 20 | 18 | 18 | 12 / 14 (86%) |
| `10-08-23` soak loop rewrite | 5.2 min | 172 | 15 | 21 | 21 | 13 / 14 (93%) |
| **`10-14-20` final** | **4.9 min** | **172** | **5** | **19** | **19** | **14 / 14 (100%)** |

Final run `2026-12-16T10-14-20-918Z-72decc`: all 19 findings confirmed by reproduction
(3/3 each), 4.9 min wall clock, 172 steps, 5 model calls (one open model served all
provider calls; the rest of the triage was cached or code-only). Every PRD 3.3 target is
met under the strict scorer: recall 14/14 (target 10/14), wall clock under 6 min, model
calls under 150, noise 5/19 unexpected confirmed findings (26%, target ≤30%), and the
model-off fallback still completes.

**Noise.** The five confirmed findings that do not match a planted bug are: a dead
"View details" button after searching (a symptom of the B01 exception), a broken "Back to
the shop" link on the app's own 404 page, overlapping header navigation at 360 px, an
unlabelled `<html>` on the 404 page, and mobile nav touch targets under 24 px. Four are
real secondary issues in the demo app; one duplicates a planted bug's symptom. All are
kept in the report rather than filtered out.

**Variance and history.** With the model off the pipeline still completes and produces raw
findings (5/14 and 4/14 in two earlier model-off runs; the check-keyed scorer is stricter
for code-only runs). Triage occasionally rejects the Apply coupon signal on its own;
prompt v3 plus the trail fixes made it consistent across the runs above.

Clean-app check (PRD 17): `?bugs=off` now survives SPA navigation and gates all 14 planted
bugs (the check found leaks: B06's long-name class, B11's icon button, B03's coupon, B07's
`novalidate`, B08's double-submit guard, B02's server path and `?bugs=off` itself were not
persistent). Keyed run with explore+mission+chaos+soak against `?bugs=off` (`--allow-destructive`,
88 steps, 10 surfaces, mission completed checkout): **0 findings, 0 confirmed** in 2.2 min.
Soak reported 0 signals on the clean app (forced GC restored so detached nodes are not
mistaken for a leak).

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
