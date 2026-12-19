# Working rules for the coding agent

You are building **Gremlin**, an exploratory tester for web apps. The full specification is in
`GREMLIN_PRD.md` in this repository. Read sections 0 to 7 completely before doing anything else,
then sections 8 to 21 as you reach each milestone.

1. Build in the milestone order in section 19. Start with the day 0 spikes in 19.1 and write
   the results to `docs/spikes.md`. Stop and show Danish the spike results before starting M1.
2. At the end of each milestone, run its acceptance checks, report the results, and commit.
3. Do not add features that are not in the PRD. If you think something is missing, ask.
4. Confirm library APIs and CLI flags against current documentation or `--help` before using
   them. Items marked VERIFY are untested assumptions.
5. Never print, log or commit an API key. Read it only from `GREMLIN_LLM_API_KEY`.
6. Keep all model calls inside `packages/brain`. Keep all Playwright code inside
   `packages/target-web`.
7. If something in the PRD is wrong or cannot work, stop, explain what you found, and propose
   a change. Record agreed changes in `docs/decisions.md`.
8. Read this file again at the start of every session.

## Environment notes for this machine

- Windows, Git Bash shell. Use `node:path` for every path. Avoid shell-specific commands in
  package scripts.
- OpenCode v2.6.4 (v2.5.1 at kickoff). The Nexus provider id here is `nexus-fireworks`, not
  `fireworks-ai` as the PRD first stated, and the model id is `nexus-fireworks/auto`. Verified
  with `opencode models`.
- OpenCode 2.6 runs a background server: `opencode service start|status|stop`, `opencode serve`,
  `opencode api <operation | method path>`, and global `--server <url>` / `--standalone`.
  Verified with `--help` on 20 Dec 2026. Its HTTP API is described at `GET /openapi.json`
  (fetch it with `MSYS_NO_PATHCONV=1 opencode api GET /openapi.json` in Git Bash).
- `opencode run` flags: `--model/-m provider/model`, `--format default|json`, `--agent`,
  `--auto`, `--file`. Verified with `opencode run --help`.
- `opencode mcp add <name> [-- <command...>]`, with `--url`, `--header`, `--env`, `--global`.
  Verified with `opencode mcp add --help`.

## Non-negotiables

- No API key in the repo, in logs, in events, in evidence, or in error messages. Redact
  anything matching `fw_[A-Za-z0-9]+`.
- `.env` and `.gremlin/` are gitignored.
- Never run Gremlin against an app Danish does not own.
- Destructive actions stay off unless `--allow-destructive` is passed.
