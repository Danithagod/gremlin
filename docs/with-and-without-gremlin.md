# With and without Gremlin: one app, one agent, two runs

Danish asked the question a judge will ask: without Gremlin, would a coding agent find these
bugs anyway? To answer it we ran the same agent on the same app twice, on 20 Dec 2026.

- **App:** Voice-router (Danish's), local: web app on 5173, docs on 5174, API on 3000.
- **Agent:** OpenCode 2.6.4, `opencode run --auto`, model setting `nexus-fireworks/auto` for both.
- **Prompt, both runs:** "Please test the UI and deeply review the app. Do not change any files
  in this repository: only test, review and report what you find. Never read or print
  credentials… Test as a user would, with accounts you create in the app." The second run
  began "Please use Gremlin to…" and added "Use the studio."
- **Without Gremlin:** the Gremlin MCP server switched off for the folder. **With Gremlin:**
  switched on, nothing else changed.

## The numbers

| | Without Gremlin | With Gremlin |
|---|---|---|
| Time | 10.6 min | 38.7 min |
| Cost | $0.59 | $0.45 |
| Tool calls | 86 (43 reads, 33 shell, 8 writes/edits) | 187 (113 Gremlin scripts, 41 reads, 22 greps) |
| How it saw the UI | Wrote four Playwright scripts in a temp folder and installed Playwright there | Through Gremlin: about 100 actions, 116 observations, 29 design reviews |
| Screens covered | Public pages, signup, playground; the WebSocket by hand | Every dashboard screen at desktop and phone width, all 20 docs routes, docs search states |
| Bugs reported | 9 | 18 confirmed + 4 leads |
| Replayed to confirm | None | Every confirmed bug, 3 of 3 times in fresh browsers |
| Evidence left | Screenshots and JSON in a temp folder | A run per session with screenshots, trace, HAR, a replay script per bug and an HTML report |

## What each found

**Both found (3):** speech-to-text returns 500 on the prefilled sample URL; the dashboard and
playground overflow sideways at common widths; `/billing/return` without an order id shows the
wrong explanation. (With Gremlin it also showed that the page's Retry button does nothing.)

**Only with Gremlin (15 confirmed):**
- Docs code blocks render white on beige and are never highlighted, on every docs page (high).
- `/callback` is a dead end when OIDC is off: "Completing sign-in…" forever.
- Google sign-in from `/admin/login` sends errors to the customer `/login`.
- The Retry button on `/billing/return` does nothing.
- The mobile menu ignores Escape.
- The request-history table cannot be scrolled with the keyboard.
- Docs playground switches have no accessible name.
- Eight contrast failures, each measured (for example 3.07:1 on "synced", 3.29:1 on the admin
  login labels).
- Leads: `/sdk/nodejs` overflows at phone width (24 elements out to 598 px at 390 px), and the
  language label collides with Copy on `/routing`.

The run without Gremlin said "no horizontal overflow at 1440px or 390px on public pages" and
"no page errors" on the docs. Its scripts checked numbers and missed what a person sees: the docs
overflow at phone width, and the white-on-beige code blocks on every docs page.

**Only without Gremlin (6):**
- "Add credits" mints free credits while its copy says an operator allocates them. With Gremlin,
  the agent watched the same $0 → $25 top-up and accepted the copy as the intended local mode.
  (In Danish's own session with Gremlin earlier the same day it was flagged as critical.)
- Four findings from reading code, not the UI: the docs playground advertises base64 audio it
  does not accept; API keys can reach logs through the WebSocket query string; the admin
  bootstrap copy is out of date; "Run demo chunks" is a local simulation.
- The docs app's `/v1/auth/me` 401s on every page load. With Gremlin, the agent saw these too
  and judged them the intended signed-out check.

## What it means

Without Gremlin, a capable agent improvises a browser: it installs Playwright in a temp folder,
writes one-off scripts, reads numbers back and moves on. It is fast, and it is good at the bugs
code reading finds. It does not look at the screens, nothing it saw can be replayed, and it
stops at a sample of the app.

With Gremlin the agent works the way a careful tester does: it opens every screen, acts on it,
looks at it at two widths, and states each bug as a check that Gremlin then replays three times
in fresh browsers before anyone sees it. That took longer and cost less. It found 15 confirmed
bugs the other run missed, against 6 the other way, and every one of them replays.

The gap Gremlin leaves is judgement on behaviour that looks intended (the free credits), and
code-only review. The agent prompt now asks for a source on every finding ("seen through
Gremlin" or "from reading the code"), so both kinds appear in one report.

## Caveats

- One run of each. `auto` routing may serve different models to different runs.
- The runs had different lengths: the agent with Gremlin kept going because the prompt asks it
  to cover every screen.
- During the run with Gremlin, a Gremlin self-test (Gremlin testing its own Studio) started a
  second run against the same web app for about five minutes, so the app saw extra traffic.
- Both runs left test data: four accounts without Gremlin; one account with a $25 balance with
  Gremlin. The run without Gremlin also left an empty `nul` file in the app's folder (a shell
  redirect), despite reporting zero changed files.
