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
| 25+ detectors (exceptions, console, network, layout, perf, forms, a11y) | ✅ |
| Findings pipeline: cluster → triage → dedupe → repro script → verify ×3 | ✅ |
| `gremlin replay <finding>` | ✅ |
| Chaos mode (7 tactics) | ✅ |
| Soak mode with drift detection | ✅ |
| Studio: launch, live run, flight recorder, review with verdicts, ledger | ✅ |
| `gremlin report <runId>` static HTML | ✅ |
| `gremlin eval` against the planted bugs | ✅ (keyed results — see Results) |
| MCP server (`gremlin mcp`) | ✅ registered in OpenCode; agent can run, read, replay |
| Mission mode (Brain-proposed journeys) | ✅ built |
| Map screen | ❌ not built (cut, see Cut lines) |
| Brain: `direct`, `opencode`, `off` adapters | ✅ direct adapter verified live with a key; code-only fallback works |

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

Run the scored eval (explore + mission + chaos + soak):

```bash
node --env-file=.env apps/cli/dist/index.js eval --steps 120 --time 5m
```

`gremlin doctor` reports whether the key is set without printing it, whether a request
succeeds, and which model served it. With no key the run still completes: every Brain task
falls back to code.

## Results (honest, measured)

Keyed `gremlin eval --steps 120 --time 5m` runs against `buggy-shop` (14 planted bugs) with
the direct adapter on Nexus Auto (`auto` endpoint, open models only). Served models seen in
the ledger across runs: `deepseek-v4p1-flash-1214-ultrafast`, `glm-5p3`, `glm-5p3-flash`.

| Run | Cache | Wall clock | Steps | Model calls | Findings | Confirmed | Recall |
|---|---|---|---|---|---|---|---|
| #11 (earlier fixes) | warm | 6.4 min | 133 | 64 | 15 | 14 | **13 / 14 (93%)** |
| #12 (warm cache) | 39/42 cached | 4.4 min | 128 | 42 | 14 | 14 | **13 / 14 (93%)** |
| #13 (triage prompt v3) | cold | 6.5 min | 128 | 52 | 14 | 13 | **13 / 14 (93%)** |
| #14 (cold cache) | cold | 5.4 min | 128 | 55 | 15 | 15 | **13 / 14 (93%)** |
| **#15 (final code, GC restored)** | 30/46 cached | **5.2 min** | **128** | **46** | **16** | **16** | **13 / 14 (93%)** |

Run #14 (`2026-12-15T22-27-10-742Z-805800`, cold): all 15 findings confirmed by reproduction
(3/3 each), 55 model calls across three open models (48 `deepseek-v4p1-flash-1214-ultrafast`,
5 `glm-5p3`, 1 `glm-5p3-flash`, 1 cached), 128 steps (120 explore + 8 mission), 5.4 min.
Run #15 (`2026-12-15T22-45-34-187Z-674dd7`, final code): 13/14, 16 findings all confirmed
3/3, 5.2 min, 46 calls (30 cached, 15 `deepseek-v4p1-flash-1214-ultrafast`, 1 `glm-5p3`).
This meets the PRD 3.3 targets: recall 13/14 (target 10/14), wall clock under 6 min, model
calls under 150, and the model-off fallback still completes.

**Only B02 is missed** (setting a cart quantity to zero returns a 500). It needs reaching a
filled cart and changing a quantity field; the checkout mission adds an item and checks out
but never edits a quantity, and explore only reached it in some earlier runs (where the
repro did not rebuild the cart state). It is the one remaining known gap.

**Attribution caveat.** The eval matches planted bugs by detector name in a finding.
In run #14 the duplicate-order finding (GR-005) carries both `form.duplicate-submit` and
`js.exception`, so B01 and B08 both point at it; the standalone product-details exception
finding is GR-009 (reported as "unexpected" by the matcher). B03 points at GR-014 (Apply
coupon, confirmed 3/3). Every one of the 13 found bugs has its own confirmed finding:
B01 (GR-009), B03 (GR-014), B04 (GR-007), B05 (GR-003), B06 (GR-011), B07 (GR-006),
B08 (GR-005), B09 (GR-012), B10 (GR-001), B11 (GR-013), B12 (GR-010), B13 (GR-002),
B14 (GR-004).

**Noise.** In run #14 the three findings the matcher lists as unexpected are GR-008
("Apply price filter" clicked with no filter inputs does nothing — the one confirmed
finding that is not a planted bug, 1/15 = 7%, under the 30% target), GR-009 (the B01
exception) and GR-015 ("View details" does nothing, a symptom of the same B01 exception).
There are no other confirmed false positives. Triage occasionally rejects the Apply coupon
signal on its own (seen in #12/#13) before the repro fix and prompt v3 made it consistent.

**Variance and history.** With the model off the pipeline still completes and produces raw
findings (5/14 and 4/14 in two model-off runs). Before the mission-mode and pipeline fixes
the keyed eval scored 5/14 with two false positives; after them, four consecutive keyed
runs all scored 13/14.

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

Not built: **map screen** (first on the PRD cut list). The MCP server and mission mode were
built after all. Mission mode runs after explore and before chaos so hostile passes can build
on the journeys it discovers; its journeys are capped at 2 by default (`GREMLIN_MISSIONS`) to
fit the time budget.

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
