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
