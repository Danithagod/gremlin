# Day 0 spikes — Tue 15 Dec 2026

Results for the five spikes in PRD section 19.1. These decide defaults before M1 starts.

## Environment checked first

| Check | Result |
|---|---|
| Node | v24.24.0 (PRD needs 22+) |
| npm / pnpm | 11.6.0 / 10.22.0 |
| OpenCode | v2.5.1 |
| Provider id in OpenCode | `nexus-fireworks` (not `fireworks-ai` as the PRD says) — see `opencode models` |
| Playwright | 1.66.0, Chromium headless shell installed to `AppData\Local\ms-playwright` |
| `GREMLIN_LLM_API_KEY` | **not set** at spike time (blocks S1, S3, S4) |

The Nexus key does exist on this machine inside `~/.config/opencode/opencode.json`
(47 characters, `fw_…`). Per PRD section 7.2 the agent must not read it from another
tool's config file, so the direct-path spikes wait for Danish to export
`GREMLIN_LLM_API_KEY`.

## S2 — OpenCode adapter shape: PASS

```
opencode run -m nexus-fireworks/auto --format json "Reply with the word ok"
```

Latency **3.7 s** end to end (includes CLI startup). Output is a **JSONL event stream**,
not a single JSON object:

```json
{"type":"step_start", ...}
{"type":"text","part":{"type":"text","text":"ok","time":{"start":...,"end":...}}}
{"type":"step_finish","part":{"type":"step-finish","reason":"stop",
  "cost":0.0016212,"tokens":{"input":10798,"output":3,"reasoning":0}}}
```

Findings that shape the adapter:

1. Parse line by line; concatenate every `type === "text"` part's `part.text`.
2. **Overhead is real and large: 10,798 input tokens for a 4-word prompt.** OpenCode sends
   its system prompt and tool definitions on every call. This confirms the PRD's preference
   for the `direct` adapter; `opencode` stays as fallback only.
3. The stream contains **no served-model field**, so `ModelCall.servedModel` will be
   `null` on this adapter. The ledger's "which open model served this" screen only works
   on the direct path — worth knowing before the demo video.
4. The PRD's `-m fireworks-ai/auto` is wrong on this machine; the correct id is
   `-m nexus-fireworks/auto`. Recorded in `docs/decisions.md`.
5. Cost is reported per call (`part.cost`), which we can surface in the ledger as a bonus.

## S5 — Observation and recording stack: PASS

Script: `spikes/s5-observe-record.ts` (a tiny shop page served locally, one button that
throws, one required email field).

| Capability | Result |
|---|---|
| `locator.ariaSnapshot()` | Works. Gives exactly the compact role/name/state text the PRD's snapshot wants |
| Video per context | Works. `.webm`, 14 KB, flushed on `context.close()` |
| Screenshot | Works |
| CDP `Performance.getMetrics` | Works: `JSHeapUsedSize` 1.46 MB, `Nodes` 32, `JSEventListeners` 14 |
| `HeapProfiler.collectGarbage` over CDP | Works (heap figure is stable after GC) |
| `pageerror` capture | Works: `["Error: spike boom"]` |

The whole observation stack Gremlin depends on (snapshot, video, heap/DOM/listener
metrics, exception capture) works on this machine with Playwright 1.66. No blockers for
M1.

## S1 — direct `auto` call: BLOCKED, awaiting key

Needs `GREMLIN_LLM_API_KEY` in the environment. Script is ready
(`spikes/s1s3s4-direct.mjs`). Docs checked meanwhile
(https://docs.fireworks.ai/nexus/auto) confirm the contract the PRD assumes:

- base URL `https://api.fireworks.ai/inference/v1`, endpoint `/chat/completions`
- model id `auto`, Fireworks key only → open models only
- the response `model` field names the model that served the turn — this is what feeds
  the ledger

## S3 — structured output reliability: BLOCKED, awaiting key

Will run 20 small JSON-schema requests with and without a structured-output request, via
the same script as S1.

## S4 — vision: BLOCKED, awaiting key

Expected outcome per the PRD: leave `GREMLIN_VISION=off` regardless. Low priority.

## Decision so far

- Default adapter: `direct` if S1 passes once the key is set; otherwise `opencode`
  (works today, but costs ~11k wasted input tokens per call and loses the ledger's
  served-model column).
- `GREMLIN_VISION` stays `off` by default.
