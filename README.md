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
| `gremlin eval` against the planted bugs | ✅ (recall below target — see Results) |
| MCP server (`gremlin mcp`) | ✅ registered in OpenCode; agent can run, read, replay |
| Mission mode, map screen | ❌ not built (cut, see Cut lines) |
| Brain: `direct`, `opencode`, `off` adapters | ✅ code complete; live runs need a key |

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
```

`gremlin doctor` reports whether the key is set without printing it, whether a request
succeeds, and which model served it. With no key the run still completes: every Brain task
falls back to code.

## Results (honest, measured)

Two full `gremlin eval` runs against `buggy-shop` (14 planted bugs), model off:

| Run | Steps | Wall clock | Findings | Confirmed | Recall |
|---|---|---|---|---|---|
| 1 | 130 | 7.5 min | 7 | 4 | **5 / 14 (36%)** |
| 2 | 120 | 6.8 min | 7 | 3 | **4 / 14 (29%)** |

**This misses the 10/14 target in PRD 3.3.** What is confirmed reliably: B01 (uncaught
exception), B14 (404 link), B10 (broken image), B13 (stuck spinner), B12 (unescaped
reflection), and in one run B04 (listener leak, via soak). What is missed and why:

- **B02, B03, B07, B08, B09** live behind state a blind crawl rarely reaches. The checkout
  flow needs "add to cart → cart → checkout" in one sequence; explore often visits the cart
  before anything is in it. This is exactly what mission mode (PRD 9.9) is for, and it is
  not built. A cheap flow-keyword priority boost was added; it is not enough.
- **B05, B06, B11** do fire as signals in some runs, but the finding either does not
  survive verification or the cluster is triaged away by the code-only fallback. B06's
  repro now sets the viewport it needs; it has not been re-measured since.
- **B04** was caught in two earlier runs (listeners +48.7% over 20 repetitions) but not in
  the last two at 12 repetitions. Soak is real; the default repetition count is now tuned
  for the 6-minute budget and is too low for this leak.
- Recall varies run to run (29–36%) because explore is timing-dependent. That variance is
  itself a finding about the current design.

False positives: the confirmed set is 5/5 real planted bugs in run 1; the noise is in
candidates that never verify (`not-reproduced`), which is the pipeline working as intended.

Clean-app check (PRD 17): `gremlin run "http://127.0.0.1:4319/?bugs=off"` → **0 findings,
0 confirmed** in 40 steps. Zero false positives on the app with its bugs switched off. This
check found a fixture defect: B14 and B10 leaked through the bugs-off switch, so the clean
app was not clean. Both are now gated.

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

Not built, in the order the PRD says to cut: **map screen**, **mission mode**. The MCP server was built after all, because it is the strongest demonstration of the Nexus loop.
Mission mode is the most consequential cut: it is the mechanism for reaching checkout-shaped
bugs, and its absence is the main reason recall is below target.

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
- No prior project code was reused. The design language follows PRD section 16 as written.
- Libraries: Playwright, axe-core, Zod, Hono, React, Vite, Commander, the MCP SDK (not
  wired), Vitest. Fonts (B612, B612 Mono, Barlow Condensed) are self-hosted woff2 files from
  Google Fonts.
- The demo app's bugs are planted on purpose; `?bugs=off` turns them off.
- No API key is committed. `.env` and `.gremlin/` are gitignored.
