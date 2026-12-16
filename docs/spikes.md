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
| `GREMLIN_LLM_API_KEY` | not set on 15 Dec; **set in `.env` on 16 Dec** (47 chars, never printed) |

The Nexus key was already present in `~/.config/opencode/opencode.json`; per PRD section
7.2 the agent did not read it from there. Danish put a key in the gitignored repo-root
`.env`, and the direct-path spikes were run on 16 Dec with `node --env-file=.env`.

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

## S1 — direct `auto` call: PASS (16 Dec, keyed)

Script: `node --env-file=.env spikes/s1s3s4-direct.mjs`.

- HTTP 200 in **2.18 s**, no extra headers beyond the Bearer key.
- `model` in the response: **`glm-5p3-flash`** — the served-model field works, so the
  ledger's "which open model served this" column is populated.
- Usage returned prompt/completion tokens and a cost figure.
- Note: that reply put its text in `reasoning_content` with `content: null`; the other
  sampled calls (and all `gremlin doctor` calls) returned normal `content`. The direct
  adapter reads `content`, retries once on invalid JSON, and falls back to code-only.

`gremlin doctor` (with `.env`): `Brain adapter: direct`, key set (47 chars), connection
ok — served by `deepseek-v4p1-flash-1214-ultrafast`.

## S3 — structured output reliability: PASS

20/20 valid JSON on the plain prompt, **20/20 valid** on the structured-output request;
average latency 1.40 s plain vs 1.10 s structured. The Brain's "retry once on invalid
JSON" remains a safety net.

## S4 — vision: works, stays off by default

5/5 answered "red" from the image probe (served by `deepseek-v4p1-flash-1214-ultrafast`).
Per PRD, `GREMLIN_VISION` stays `off` by default (text-first design; vision is opt-in).

## Decision

- Default adapter: **`direct`** (S1 passes). `opencode` stays as fallback only — it works
  without an env var but costs ~11k wasted input tokens per call and loses the ledger's
  served-model column.
- `GREMLIN_VISION` stays `off` by default.
- First keyed run (`explore,chaos`, 20 steps): 20 model calls, 3 served models
  (`deepseek-v4p1-flash-1214-ultrafast`, `glm-5p3-flash`, `glm-5p3`), 13 first-attempt
  valid + 7 retried; triage produced human titles and rejected two non-bugs.

## M6 — reasoning effort on `auto` (2026-12-16)

`spikes`-style probe (scratchpad script, key never printed), five calls with a small JSON
task, all served by `deepseek-v4p1-flash-1214-ultrafast`:

| `reasoning_effort` | reasoning chars | completion tokens | latency |
|---|---|---|---|
| (unset) | 1063, 950 | 285, 261 | 3.8 s, 2.8 s |
| `low` | 798, 891 | 216, 256 | 2.6 s, 11.2 s |
| `none` | 0 | 55 | 7.5 s |

The parameter is accepted. `low` barely changes the reasoning; `none` removes it. In the
first property run, 9 of 22 `spec-surface` calls were truncated at 2,500 tokens (about 10k
characters of reasoning before any answer) and 5 returned `content: null`. Decision: keep
reasoning on (the specification is the part that needs thought), give `spec-surface` 6,000
tokens, `judge-step` 2,500 and `adjudicate` 1,500, and take the last JSON object from
`reasoning_content` when `content` is null.
