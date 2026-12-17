# Plan: Gremlin as a tool any agent can plug in

Status: approved and built, 17 Dec 2026 (name `gremlin-test`, packed, not published, OpenCode
first). What changed while building is in `docs/decisions.md`; the PRD §15 holds the result.

## The goal

A developer in any agent session (Claude Code, OpenCode, Cursor, Codex) adds Gremlin with one
line, points the agent at their app, and the agent runs Gremlin, reads the bugs, fixes them and
replays to confirm. The developer can open the Studio at any time and watch the same run live.

## What is wrong today

1. **The MCP and the Studio are two separate worlds.** `gremlin mcp` creates its own run
   manager in its own process. A run started by an agent is not live in the Studio: no stream,
   no cursor, only a replay from `events.jsonl` after the fact. Two processes can also start two
   browsers against the same app.
2. **It only works from inside this repo.** The CLI finds the Studio at
   `process.cwd()/apps/studio/dist`. Installed from npm, that path does not exist.
3. **Tool results are free text.** The agent has to parse prose. No output schemas, no
   `structuredContent`, no defined errors.
4. **States are loose.** Run status is `running | completed | stopped | failed` with no
   `queued` and no `starting`, and no definition of which tool may be called in which state.
5. **No real install test.** The `spikes/mcp-check*.mjs` scripts are smoke tests against the
   repo build, not against a packed install.
6. **The name.** `gremlin` and `gremlin-qa` are taken on npm. `gremlin-test` and `gremlinjs`
   are free; a scope such as `@<you>/gremlin` always works.

## 1. One local server, everything talks to it

```
agent ──stdio──▶ gremlin mcp ──HTTP──▶ gremlin server (one per project, port 4318)
browser ───────────────────────────────▶ same server  ──▶ Studio, live view, runs
```

- `gremlin mcp` becomes a thin client. On start it reads `.gremlin/server.json` (port, pid,
  version, token). If no server answers there, it starts one detached (`gremlin studio
  --no-open --detach`) and waits for `/api/status`.
- The server writes `.gremlin/server.json` on start and removes it on clean exit. A second
  `gremlin studio` in the same project attaches instead of starting another.
- A random token in `server.json` is required on write calls (start, stop, verdict, replay),
  so another local page cannot start runs. Reads stay open to localhost only.
- Result: one browser, one run manager, every run live in the Studio, whoever started it.

## 2. MCP tools with exact schemas

Every tool declares `inputSchema` and `outputSchema` (SDK 1.32 `registerTool`) and returns
both `structuredContent` (the JSON) and a short text line for clients that ignore structure.
Errors are results with `isError: true` and `{ error: { code, message } }`, never thrown.

| Tool | Input | Output (structuredContent) |
|---|---|---|
| `gremlin_run` | `url` (http/https, required), `modes?` (explore, chaos, soak, mission), `minutes?` 1–60, `steps?` 1–2000, `modelCalls?` 0–500 | `{ runId, state, url, studioUrl }` |
| `gremlin_status` | `runId` | `{ runId, state, phase, elapsedMs, budgets: {steps, time, modelCalls} as {used, limit}, findings: {confirmed, flaky, notReproduced, candidate}, error? }` |
| `gremlin_wait` (new) | `runId`, `timeoutSeconds?` 5–600 (default 120) | the `gremlin_status` output, returned when the state is final or the timeout passes |
| `gremlin_findings` | `runId`, `status?`, `minSeverity?`, `limit?` 1–100 | `{ runId, total, findings: [{ id, title, severity, status, category, actual }] }` |
| `gremlin_finding` | `runId`, `findingId` | `{ id, title, severity, status, category, confidence, expected, actual, steps[], reproScript?, evidence: [{kind, path}] }` |
| `gremlin_replay` | `runId`, `findingId` | `{ findingId, attempts, reproduced, verdict: "fixed" or "still-broken" or "flaky" }` |
| `gremlin_verdict` | `runId`, `findingId`, `decision`, `note?`, `severityOverride?`, `ignoreSimilar?` | `{ findingId, decision, recorded: true }` |
| `gremlin_stop` (new) | `runId` | `{ runId, state }` |
| `gremlin_runs` (new) | `limit?` 1–50 | `{ runs: [{ runId, url, state, startedAt, confirmed }] }` |
| `gremlin_report` (new) | `runId` | `{ htmlPath, markdownPath }` (the static report, PRD §15.1) |

Changes from the PRD table: `runId` becomes required on finding tools (IDs repeat across
runs), plus four new tools: `wait` (so agents stop polling in a loop), `stop`, `runs` and
`report`. `gremlin_wait` replaces the advice to poll.

Error codes, closed set: `not-found`, `invalid-url`, `not-allowed` (origin not local and not
on the allow list), `busy` (a run is already running on this server), `not-finished`,
`no-repro`, `server-unavailable`, `brain-unavailable`.

## 3. States, defined once

Run state:

```
queued ─▶ starting ─▶ running ─▶ finishing ─▶ completed
                         │            └────▶ failed
                         └─▶ stopping ─▶ stopped
```

- `starting`: the browser is launching and the first page loading.
- `finishing`: budgets spent; repro, triage and the report are still running. Findings can
  still change.
- Final states: `completed`, `stopped`, `failed`. Only in final states are findings stable.

Which tool works in which state:

| Tool | queued, starting | running | finishing | final |
|---|---|---|---|---|
| status, wait, stop | yes | yes | yes | stop: no-op |
| findings, finding | yes, possibly empty | yes, candidates | yes | yes |
| replay, verdict, report | `not-finished` | `not-finished` | `not-finished` | yes |

Finding state stays as today (`candidate`, `confirmed`, `flaky`, `not-reproduced`), plus the
verdict (`bug`, `not-a-bug`, `duplicate`, `needs-info`). These go into `packages/core/types.ts`
as the single source; the server, MCP and Studio all import them.

## 4. Install and start

One package on npm (name to choose), with the Studio's built files inside it:

```
npx <pkg> studio                 start the server and open the Studio
bunx <pkg> studio                the same with Bun
npx <pkg> doctor                 check Node, Chromium, the key; offers to install Chromium
npx <pkg> run http://localhost:3000
npx <pkg> mcp                    what agent configs call
npx <pkg> init                   (new) writes the MCP config for the detected agent
```

- **Chromium**: `doctor` and the first `studio` or `run` check for Playwright's Chromium and,
  if missing, run `playwright install chromium` after asking.
- **Key**: read only from `GREMLIN_LLM_API_KEY`. `init` never writes the key; the MCP config
  passes the variable through from the environment.
- **Agent setup**, what `init` writes or prints:
  - Claude Code: `claude mcp add gremlin -- npx -y <pkg> mcp`
  - OpenCode: `opencode mcp add gremlin -- npx -y <pkg> mcp`
  - Cursor and others: a `mcpServers` JSON block.
  VERIFY each command against the client's current `--help` when building.
- The Studio path resolves from the package's own folder (`import.meta.url`), not the
  working directory. Runs still go to `.gremlin/` in the project the user is in.

## 5. Tests

1. **Schema tests** (vitest, `packages/mcp`): every tool's output validates against its
   `outputSchema` for each state, and every error code is reachable.
2. **Protocol test** (vitest): a real MCP client from the SDK connects over stdio, lists
   tools, checks the names and schemas against a snapshot, then runs against buggy-shop with
   `modelCalls: 0`: `run → wait → findings → finding → replay → verdict → report`.
3. **Shared-server test**: start a run through MCP, connect to the Studio's event stream and
   check that the same run is live there; a second `gremlin mcp` attaches to the same server.
4. **Install test** (script, run before each release): `npm pack`, install the tarball into a
   fresh temp folder with npm and again with Bun, run `doctor`, start `studio`, fetch the page,
   run the protocol test against the installed binary.
5. **State tests**: replay before final returns `not-finished`; stop moves to `stopped`; a
   second run while one runs returns `busy`.

## Order and size

| Step | What | Estimate |
|---|---|---|
| 1 | States in core; server keeps them | half a day |
| 2 | Shared server, `server.json`, token | 1 day |
| 3 | MCP tools rebuilt with schemas, four new tools | 1 day |
| 4 | Package layout, Studio path, `init`, Chromium check | 1 day |
| 5 | Tests 1–5 | 1 day |

About 4–5 days. With the deadline on 21 Dec, steps 1–3 and tests 1–2 fit, and they carry the
demo (an agent running Gremlin while the Studio shows it live). Steps 4 and 5 (publishing to
npm) can follow, or be cut to `npx` from a packed tarball for the demo.

## Decisions needed

1. Approve the plan as a PRD change (§15.1, §15.2, new §15.4 states)?
2. Package name: `gremlin-test`, `gremlinjs`, or a scope such as `@<you>/gremlin`?
3. Publish to npm before the deadline, or demo from a packed tarball and publish after?
