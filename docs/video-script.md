# Demo video script: Gremlin UI Tester

Target length: about 3 minutes. No limit is published, but judges reward a short video with one
complete loop that runs end to end. Record in your own voice: an AI voice or AI video makes the
entry ineligible.

The submission guide asks for four parts, in this order: the problem, a walkthrough, a working
demo, and your favourite Nexus feature, using the exact line in part 4. The rubric weights are
user value 40%, technical execution 30%, demo 25% and docs 5%. So spend about 30% of the time on
the problem, show one real loop, and show how a failure is handled.

Words in **bold** are what you say. Lines starting with *Screen:* say what is on screen.
Replace anything in [brackets] with what you actually see; don't read numbers you haven't seen.

---

## Before you record

- Voice-router running, or let the agent start it (it starts SpacetimeDB, the backend and the
  web app itself). The Studio open at http://127.0.0.1:4318/ in a window about 1440x900, in the
  theme you like better (dark now has clearer contrast).
- A fresh OpenCode session in the Voice-router folder, with the prompt typed but not sent:
  "Use Gremlin to deeply review the UI: every page, signed out and signed in, desktop and phone."
- Turn off notifications. Close other tabs.
- The full run takes several minutes. Record it once, then speed up the waiting parts in the edit
  and put a small "4x" label on them, so the speed-up is honest.
- Keep yesterday's run with GR-001 (result cards overflowing) as a backup for part 3, in case the
  live run finds different bugs.
- Have the Model ledger of a run ready for part 4.

---

## Part 1: The problem (0:00 to 0:45)

*Screen: you, or the Voice-router dashboard, then a coding agent finishing a task with "Done".*

**"I'm Danish. I build with coding agents every day, and they're fast. They write the
whole screen, run the type checker, pass the tests, and tell me it's done."**

**"But they never look at what they built. The cards overflow on a laptop screen. A button does
nothing. The sign-up flow breaks on the second step. The spacing is a mess. I only find out
when I click around myself, and by then the agent has moved on."**

**"So I built Gremlin, an MCP server and Studio that lets your coding agent see the UI it
just built, try to break it, and prove every bug before it reaches you. It runs only on open
models through Fireworks Nexus."**

---

## Part 2: Walkthrough (0:45 to 1:25)

*Screen: the README feature table, or a simple diagram: coding agent → Gremlin MCP → real
browser → Studio.*

**"Here's how it works. Gremlin plugs into your coding agent over MCP. I use OpenCode with
Nexus, on the nexus-fireworks/auto model. The agent gets Gremlin's tools: open a page, look
at it, act on it, flag a bug, review the design, and replay what it found."**

**"Under the hood every step runs in a real browser that Gremlin watches: console errors,
failed requests, dead controls, layout breaks and accessibility. Nothing counts as a bug
until Gremlin replays it in fresh browsers and it happens again."**

**"The design review is measured, not guessed. Gremlin measures the page (type scale,
spacing grid, contrast against WCAG), then the model judges it by design principles:
proximity, similarity, alignment, rhythm, hierarchy. Every opinion has to name the principle
it breaks."**

**"Gremlin's own model calls go through the same OpenCode connection to Nexus, so there's no
separate API key."**

**"All of this was built during the buildathon, starting on the fifteenth."**
[Add one sentence on how you used your own coding agent and Nexus to build it.]

---

## Part 3: Working demo (1:25 to 2:35)

*Screen: OpenCode with the prompt. Press Enter.*

**"Let's run it on Voice-router, an app I'm building. I just ask my agent to review the
UI."**

*Screen: the Studio's Agent panel fills: the agent starts the services, Gremlin call cards
appear.*

**"The Studio shows what the agent is actually doing. It found the project's servers and
started them itself, including the database the sign-up needs. Now Gremlin maps the app to
plan the tests."**

*Screen: the stage header reads "Mapping the app for the plan · [N] screens found". Speed up.*

**"It plans first: which screens exist, what each feature depends on, and what's most likely
to break."**

*Screen: the agent fills the sign-up form; the password shows as [private]; it lands on the
dashboard.*

**"Then the agent tests like a careful user. It creates a test account and signs in. Gremlin
types the password but only ever stores a token, so it never shows up in evidence or
logs."**

*Screen: Findings tab. Open a confirmed bug, for example GR-001, result cards overflowing.*

**"Here's a real bug: on a laptop-width screen the result cards overflow their panel and
cover the summary. It's not a guess. Gremlin replayed it in fresh browsers, and it has the
screenshot, the steps and the console."**

*Screen: Design tab. Open a design issue; the page glows around the problem area.*

**"And here's a design issue, framed right on the page. [Read its principle and what it
says, for example: 'Proximity: the label sits closer to the field above than to its own.']"**

*Screen: press "Fix with your agent". The Agent panel shows the agent working, folded into one
line per step. The Studio stays on the run.*

**"One click hands it back to my agent, in the same session, with the evidence. The agent
reads the code, makes the smallest fix, and Gremlin replays the bug."**

*Screen: the fix box turns to "Fixed", or the design focus shows "Before · Now". If the replay
still reproduces it, show "did not hold" and "Fix again".*

**"Fixed, and confirmed by replay, not by the agent saying so."** [Or, if it failed: **"It
didn't hold, and Gremlin says so. One more click and the agent tries again with that
result."** Showing a failure handled is worth points; keep it if it happens.]

---

## Part 4: Favourite Nexus feature (2:35 to 3:05)

*Screen: the Model ledger: which model served each call, tokens per second, cached prompts.*

**"My favorite feature about Fireworks Nexus is…"** Pick the one you believe and finish it in
your own words. Options that are true for this build:

- **The auto router.** "…one model id, nexus-fireworks/auto, that routes every call to a fast
  open model. Gremlin makes dozens of small calls per run (planning, judging steps, design
  review) and I never had to pick or tune a model for each one. The ledger shows which model
  served every call, at about [median tokens per second from the ledger] tokens per second."
- **Working through OpenCode with no key.** "…it works through OpenCode's login, so Gremlin
  uses the same connection as my agent: no API key in my project, nothing to leak."
- **Speed.** "…speed. A design review of a whole screen, with the model reasoning through the
  principles first, comes back in about six seconds."

**"That's Gremlin: your coding agent finally sees what it built. It's on npm as
gremlin-tester, and the repo is public."**

*Screen: `npm i -D gremlin-tester` and the GitHub URL.*

---

## Limits to say honestly (in part 2 or at the end, one sentence)

- It's for apps you own, running locally. It won't run against sites you don't own.
- It can't sign in through Google or GitHub; it signs up with a test account or uses one you
  give it.
- Design opinions without a measurement stay opinions and never become bugs.

## After recording

- Submission also needs: the 180-character overview, the public repo link, and two redacted
  Nexus screenshots (Analytics → Usage, then Savings) with a short note on how you used Nexus.
- A 180-character overview you could use (177 characters):
  "Gremlin lets your coding agent see the UI it built: it tests your app in a real browser over
  MCP, replays every bug before reporting it, and reviews design by principle."
