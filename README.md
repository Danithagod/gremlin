# Gremlin Tester

Exploratory testing for web apps, driven by your coding agent over MCP.

Your agent opens each screen of your app in a real browser through Gremlin, uses it the way a
person would, and flags what is wrong. Gremlin watches every step for errors, failed requests,
dead controls, broken layouts and accessibility problems. It replays each flagged bug three
times in fresh browsers before reporting it, and it reviews the design by principle. Every
finding comes with screenshots, the steps, a Playwright script that reproduces it, and a brief
the agent can fix from.

![Gremlin Studio: a finding confirmed by replay, shown on the page where it was seen, with the findings list and the flight recorder](docs/images/studio.png)

Built for the Fireworks Ultra-fast Buildathon (Indie track), on open models through Fireworks
Nexus.

## Install

You need Node 22 or newer and [OpenCode](https://opencode.ai) 2.6 or newer, with its background
server running an open model such as `nexus-fireworks/auto`. Gremlin makes its own model calls
through that server, so there is nothing else to configure. Chromium is installed on first use.

```bash
npm i -g gremlin-tester
cd path/to/your-app
gremlin init                  # adds Gremlin to OpenCode as an MCP server
opencode service restart      # if the background server was running: loads Gremlin into it
gremlin studio                # optional: watch the agent work in the Studio
```

`gremlin doctor` checks Node, Chromium and the model connection. To install per project
instead, use `npm i -D gremlin-tester` and `npx gremlin-tester init`.

Then ask your agent, for example:

> Use Gremlin to test http://localhost:5173/, then fix the confirmed bugs and replay them.

## How it works

Gremlin's MCP instructions give the agent this loop:

1. **Set up.** `gremlin_app` names the app and every dev server and backend the project
   declares. The agent starts the ones that are not answering, including what sign-in depends
   on, using only `npm run <script>` inside the project.
2. **Plan.** `gremlin_plan` maps the app and returns a plan with questions. The agent answers
   from the code and asks you only what it cannot know.
3. **Test every screen.** `gremlin_open`, `gremlin_observe` and `gremlin_act` take the agent
   through what a user does on each screen, signed out and signed in. `gremlin_design` reviews
   the screen's design. Passwords the agent types are kept as `[private n]`: the browser types
   the real value, and nothing stores it.
4. **Flag.** `gremlin_flag` states each bug as a check Gremlin can test, on the step where the
   agent saw it.
5. **Confirm.** `gremlin_finish` replays every flag three times in fresh browsers.
   `gremlin_finding` gives each finding's evidence and brief: the claim, suspect files with
   lines, a hypothesis, and the command that checks the fix.
6. **Fix.** After a fix, `gremlin_replay` runs the reproduction again and reports `fixed` or
   not.

The agent can also start a full automatic run with `gremlin_run`: coverage of every safe
control, planned scenarios, chaos, soak, a design pass and verification.

### Design review

Gremlin measures the rendered page first: type scale, spacing, alignment, and text contrast
against WCAG AA, with disabled and decorative text exempt. The model then judges the
measurements by design principles (proximity, similarity, alignment, rhythm, hierarchy and
common region). Every issue cites the measurement behind it, and every opinion names the
principle it breaks. Opinions without a measurement are shown, but never become findings. Gremlin also learns the
app's design system from its own screens, flags components that drift from it, and can write
the result to `DESIGN.md`.

## The Studio

`gremlin studio` serves a local dashboard at http://127.0.0.1:4318.

- **Run:** the page at each step, the findings list, and a flight recorder of every step and
  signal.
- **Agent:** the coding agent's live session (prompt, reasoning and Gremlin calls), read from
  OpenCode's background server.
- **Fix with your agent:** sends a finding or design issue to the agent's session, with your
  note. The replay after the fix shows whether it held, and **Fix again** says so if it did not.
- **Design:** each issue framed on the page where it was measured. **Look again** shoots that
  part of the app as it is now, beside the original.
- **Map, Loops and Ledger:** the screens visited, how the app holds up over repeated soak
  passes, and every model call with the model that served it.

Each finding can be stamped as a bug or not, and the report exports as a single HTML file.

## Develop

```bash
bun install && bun run build
node apps/buggy-shop/server.mjs                                    # demo app with planted bugs
node apps/cli/dist/index.js run http://127.0.0.1:4319/ --time 3m   # a run from the command line
node apps/cli/dist/index.js studio
npx vitest run
bun run pack                                                       # .pack/gremlin-tester-<version>.tgz
```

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

Principles kept: no Playwright import outside `target-web`; every model call behind one
interface; everything is an event in `events.jsonl`, and the Studio, report and eval are
derived from it.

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
- It cannot sign in through Google, GitHub or other outside providers. The agent signs up with
  a test account, or uses one you give it.
- A replay starts from a fresh browser, so a bug that needs a signed-in session may not
  reproduce on replay. The agent can still stamp it as a bug from what it saw.
- The Studio is a local desktop tool with no user accounts: it binds to 127.0.0.1, checks the
  Host header, and every change needs the server's own token.
- A model is required, through OpenCode's background server.
- Verification runs the generated script three times; `flaky` and `not-reproduced` are real
  outcomes, not errors.
- Screenshots are stored at viewport size, not downscaled (no native image dependency was
  allowed); the report scales them in CSS.

## Disclosures

- Everything in this repository was written during the build week (first commit 2026-12-15).
- No prior project code was reused. The Studio and report use a Gremlin brand theme built
  on shadcn/ui primitives (Radix, Tailwind CSS v4, lucide-react, sonner, next-themes); this
  supersedes the PRD section 16 "hangar log" styling at the project owner's request.
- Libraries: Playwright, axe-core, Zod, Hono, React, Vite, Commander, the MCP SDK, Vitest,
  Radix UI, Tailwind CSS, lucide-react, sonner, next-themes. Fonts (Mulish, JetBrains Mono)
  are self-hosted from Fontsource.
- The demo apps' bugs are planted on purpose; `?bugs=off` turns them off in the shop.
- The screenshot above is from Voice-router, the project owner's own app.
- `.env` and `.gremlin/` are gitignored; no secrets are committed.
