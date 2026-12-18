# Demo video script (draft)

About 3 minutes. Four required parts, in this order (PRD §2.1): the problem, the walkthrough
with how Nexus was used, a working demo on a real input, and the line "My favorite feature
about Fireworks Nexus is…". Narrate it in your own voice; the words below are a guide, not a
reading. Every number on screen should come from a run you recorded, not from this page.

## Before recording

- Use a fresh terminal with nothing else on screen. Check that no key is visible anywhere: not
  in `.env`, the shell history, or the Studio header.
- Start `apps/buggy-shop` with `BUGS=b` and Studio (`gremlin studio`). Pick one finished run
  with a good Plan tab and one keyed `--bugs d` run for the Design tab.
- Take the Nexus Usage and Savings screenshots and redact the account details.
- Have an MCP agent session (OpenCode) open in the gremlin repo, with the `gremlin` MCP server
  added.

## 1. The problem (0:00–0:25)

Coding agents write UI fast, but they can't see what they broke. Unit tests pass while a
coupon button does nothing, a double click places two orders, or the back button lands on a
broken page. And a button on one page quietly stops matching the same button everywhere else.
Writing end-to-end tests for every flow is slow, and they only check what someone thought of.

> On screen: the shop. Click "Apply coupon": nothing. Double-click "Place order": two orders.

## 2. Walkthrough and how Nexus is used (0:25–1:30)

Gremlin is an exploratory tester the agent drives while it develops. One run:

1. **Explore.** Playwright clicks through the app and maps its screens.
2. **Plan.** The model reads the map and writes a plan: the app's features, which depend on
   which, the scenarios most likely to break, and questions for the team. The plan is saved
   to `gremlin.plan.json`; you can edit it, and answers become rules checked on every run.
   > Studio: the Plan tab, features in dependency order, scenario outcomes.
3. **Exercise and attack.** The model plays the scenarios. Code-only tactics hit the forms:
   double submit, back after submit, invalid input, hostile text, narrow screens, a soak loop
   that watches memory.
4. **Learn the design system.** Gremlin measures every component on every page, groups them
   into the app's own variants, and asks the model whether near-misses are intended or drift.
   > Studio: the Design tab, the drifted button beside the established one, with the numbers.
5. **Verify.** A finding is only "confirmed" when a generated Playwright script reproduces it
   in three fresh browsers. Each finding comes with a brief for the coding agent: the
   suspected source files, a hypothesis, and the replay command to prove the fix.

How Nexus is used: every model call goes through Nexus `auto`, open-weight models only. The
calls are planning, choosing steps, judging what a page shows, triage and design judgement.
JSON mode keeps the answers parseable, and screenshots go along when a model can read them.
`<model calls>` calls in a 5-minute run.
> On screen: the redacted Nexus Usage and Savings screenshots.

## 3. Working demo on a real input (1:30–2:40)

In the agent session, ask: "Run Gremlin on the shop and fix what it finds."

- The agent calls `gremlin_plan`, answers a question, then `gremlin_run` and `gremlin_wait`.
- Studio shows the live run (cursor, flight recorder, findings arriving).
- The agent reads `gremlin_finding` for a confirmed bug: suspects, hypothesis, replay command.
- It fixes the code and calls `gremlin_replay`: the finding no longer reproduces.

Close on the eval numbers from your recorded runs: `gremlin eval --bugs b` (planted bugs found
and replayed 3 of 3), and `--bugs d` (design drifts listed, with no false positives on the
clean shop).

## 4. "My favorite feature about Fireworks Nexus is…" (2:40–3:00)

Pick one you saw yourself. Suggestions from the build:

- `auto` with `response_format: json_object`. Before it, 7 of 16 step judgements came back
  without JSON. After it, all of them parsed, with and without a screenshot, without picking a
  model.
- The `auto` router served most calls from a fast model, so a 5-minute run fits 50–80 model
  calls alongside the browser work.

## Disclosure line (for the submission form, not the video)

Built in the build week with coding agents. List the third-party libraries from the
package.json files (Playwright, React, Vite, shadcn/ui, Zod, the MCP SDK and the rest) and
where the demo shops' images come from. Check each one before you submit.
