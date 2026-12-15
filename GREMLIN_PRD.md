# Gremlin: product requirements and build plan

Version 1.0, written Tue 15 Dec 2026 for the Fireworks Ultra-fast Buildathon (Indie track, open-weight-only model option).
Owner: Danish. Builder: a coding agent running in OpenCode on Nexus Auto.

---

## 0. How to use this document

This file is the single source of truth for the build. If you are the coding agent:

1. Read sections 1 to 7 before writing code. They explain what Gremlin is and how the pieces connect.
2. Build in the milestone order in section 19. Each milestone has acceptance checks; run them before moving on.
3. Do not add scope. Section 3.2 lists non-goals and section 19.7 lists what to cut first when time runs short.
4. Library and tool APIs change. This document names the capability you need; confirm the exact call against current docs or `--help` before using it. Section 26 lists the docs.
5. Anything marked **VERIFY** is an assumption that has not been tested. Section 19.1 turns the important ones into spikes that run first.
6. Never print, log or commit an API key. See section 7.2.
7. When something in this document turns out to be wrong or impossible, stop and tell Danish what you found and what you propose. Do not silently substitute a different design.

---

## 1. Summary

**Gremlin is an exploratory tester for web apps.** You point it at a URL. It explores the app like a hostile, tireless user: it maps every screen, presses every control, fills every form with good and bad input, and repeats actions to see what degrades. It records everything it does. At the end you get a list of findings, each with evidence and a script that reproduces it, in a review interface where a human marks each one as a real bug or not.

Three things make it more than a button-masher:

1. **Code does the work, the model does the judging.** Clicking, recording and measuring are plain Playwright code and cost nothing. Model calls are reserved for judgment: realistic form input, deciding whether a pile of signals is a real bug, naming screens, and pursuing goal-directed journeys.
2. **Every finding is verified.** Gremlin generates a reproduction script for each candidate and re-runs it in a clean browser. Findings are labelled confirmed, flaky or not reproduced. Unverified noise never reaches the top of the report.
3. **The human verdicts become an eval.** Each "real bug" or "not a bug" decision is saved. That gives a precision score for Gremlin itself and a labelled dataset that improves the next run.

The name comes from aviation folklore: gremlins were the creatures blamed for unexplained mechanical faults in aircraft. The design language in section 16 builds on that.

**One-line pitch for the demo:** "Release a gremlin into your app. Come back to a verified list of what it broke."

---

## 2. Context and constraints

### 2.1 The event

| Item | Value |
|---|---|
| Event | Fireworks Ultra-fast Buildathon, online |
| Build week | Mon 14 Dec to Sun 20 Dec 2026 |
| Submission deadline | Mon 21 Dec, 07:59 UTC (13:29 IST) |
| Track | Indie (solo) |
| Model option | Nexus Auto, open-weight models only |
| Judged on | How well the project uses Nexus (required), originality, ambition, working end to end |
| Deliverables | A working project, a demo video, a redacted Nexus usage screenshot |
| Rule | The project must be new, started during the build week, and built with Nexus. Prior work and material generated components must be disclosed. |

The video has four required parts, in order: the problem, the walkthrough (including how Nexus was used), a working demo on a real input, and a line beginning "My favorite feature about Fireworks Nexus is…" with an example from the build.

### 2.2 What Nexus gives us and where it limits us

- **Only `auto` is available.** On the Pro plan a request naming a specific open model is rejected. Gremlin must never depend on choosing a model.
- **Open-only routing.** The machine is configured with `nexus auto --providers fireworks`. Auto's open pool includes text-only models. Gremlin must work without sending images to the model.
- **A usage allowance that pauses.** Pro includes usage that resets on a rolling window. When it runs out, model turns pause. Gremlin needs a hard budget on model calls and must keep working, in a degraded code-only mode, when the model is unavailable.
- **Speed.** Open models on Fireworks are fast, and the Ultra-fast booster (if earned through the daily challenges) is much faster. Gremlin's design should make that speed visible: many small judgment calls per run, shown live.
- **OpenCode is the harness.** `nexus opencode` configures OpenCode with provider `fireworks-ai` and default model `fireworks-ai/auto`, over the OpenAI Chat Completions API.

### 2.3 Design consequences

| Constraint | Consequence |
|---|---|
| Cannot pick models | One model ID, `auto`, behind a single Brain interface |
| Text-only models in the pool | Text-first observation: accessibility snapshots and DOM facts, never screenshots, go to the model by default |
| Allowance pauses | Per-run model budget, response cache, batching, code-only fallback |
| Judged on Nexus use | A model ledger in the UI showing which open model served each call, tokens per second and totals |
| Five build days, solo | Web apps only, one browser engine, files instead of a database |

---

## 3. Goals, non-goals and success criteria

### 3.1 Goals for the submission

1. `gremlin run <url>` explores a web app unattended and produces findings with evidence.
2. Four modes exist: explore, chaos, soak and mission (mission may be cut, see 19.7).
3. Each finding has a generated Playwright reproduction script and a verification result.
4. A local Studio UI shows a run live and supports human review with verdicts.
5. A static HTML report can be exported and opened without a server.
6. A deliberately buggy demo app with a manifest of planted bugs ships in the repo, and `gremlin eval` reports how many Gremlin found.
7. An MCP server lets a coding agent start a run and read findings (may be cut, see 19.7).
8. The architecture has a target abstraction so non-web targets can be added later without rewriting the core.

### 3.2 Non-goals for the submission

- Desktop apps, mobile apps, Flutter apps, browser extensions.
- Testing MCP servers or chat agents (designed for in section 22, not built).
- Visual regression against stored baselines.
- Cloud hosting, accounts, teams, CI integrations.
- Firefox and WebKit. Chromium only.
- Login automation beyond a saved session or a short user-supplied login script.
- Fixing bugs. Gremlin reports; a coding agent or a human fixes.

### 3.3 Success criteria

| Criterion | Target |
|---|---|
| Recall on the demo app | Finds and confirms at least 10 of the 14 planted bugs in one default run |
| Noise | At most 30% of findings shown as "confirmed" are judged "not a bug" on the demo app |
| Speed | A default run of the demo app finishes in under 6 minutes |
| Model budget | A default run uses at most 150 model calls |
| Resilience | With the model switched off, a run still completes and produces raw findings |
| Real-world check | Runs to completion against two apps that are not the demo app, without crashing |
| Demo | The live run view is watchable: something visibly happens every second |

---

## 4. Users and scenarios

**Primary user: a solo developer or small team that ships without a QA person.** They built something, often with a coding agent, and want to know what is broken before users find out.

Scenarios the product must serve:

1. **Before a launch.** "I have a staging URL. Tell me what breaks." Run explore plus chaos, read the report over coffee.
2. **After an agent built a feature.** The coding agent calls Gremlin through MCP, reads the confirmed findings, fixes them, and runs again.
3. **Hunting a slowdown.** "The app gets sluggish after a while." Run soak mode on a suspect loop and look at the degradation curves.
4. **Triage session.** A human goes through findings with keyboard shortcuts, stamping each one. Ten findings should take about two minutes.

---

## 5. What happens in a run

A default run, end to end:

1. **Launch.** The user gives a URL and optional settings. Gremlin opens a Chromium context with video, trace and network recording switched on.
2. **Observe.** Gremlin reads the page into a compact text snapshot (roles, names, states of interactive elements) and computes a fingerprint that identifies the screen.
3. **Enumerate.** It lists the actions available on that screen: click this, type into that, select, toggle, navigate.
4. **Rank.** Actions are ordered by novelty and risk. Destructive-looking actions (delete, pay, log out) are skipped unless allowed. Ambiguous labels go to the model in one batched call.
5. **Act and record.** Gremlin performs one action, waits for the page to settle, and records what changed: before and after screenshots, console output, network activity, timings, and any signals raised by the detectors.
6. **Map.** The new screen is added to the state graph with an edge for the action taken. Steps 2 to 6 repeat until the step or time budget is spent.
7. **Chaos pass.** On the screens found, Gremlin applies hostile variations: rapid repeated clicks, absurd input, offline toggles, throttled CPU, small and huge viewports.
8. **Soak pass.** For loops found in the graph (open and close a dialog, list to detail and back), Gremlin repeats them and samples memory, DOM size and latency to detect drift.
9. **Mission pass (optional).** The model proposes realistic user journeys from the map, and Gremlin attempts each one step by step.
10. **Triage.** Signals are clustered. The model judges each cluster: is it a bug, how severe, what was expected, what happened.
11. **Reproduce and verify.** For each candidate, Gremlin writes a Playwright script from the recorded steps and runs it three times in fresh contexts.
12. **Report.** Findings are ranked and written out with evidence. The Studio shows them for review; a static HTML report is exported.
13. **Review.** A human stamps each finding. Verdicts are saved as an eval set.

---

## 6. System architecture

### 6.1 Overview

```
                         ┌────────────────────────────┐
   Coding agent  ───────▶│  MCP server (stdio)        │
   (OpenCode on Nexus)   └─────────────┬──────────────┘
                                       │
   Terminal  ───────────▶  CLI  ───────┤
                                       ▼
                         ┌────────────────────────────┐        ┌──────────────────────┐
   Studio UI  ◀── SSE ───│  Engine                    │───────▶│  Brain               │
   (browser)  ─── HTTP ─▶│  orchestrator, modes,      │  tasks │  adapters:           │
                         │  frontier, budgets,        │◀───────│  direct (Fireworks   │
                         │  findings pipeline         │ answers│  `auto`), opencode,  │
                         └──────┬──────────────┬──────┘        │  off                 │
                                │              │               └──────────────────────┘
                     Target API │              │ append-only
                                ▼              ▼
                  ┌────────────────────┐   ┌──────────────────────────┐
                  │  Web target        │   │  Run store               │
                  │  Playwright,       │   │  .gremlin/runs/<id>/     │
                  │  detectors,        │   │  events.jsonl, findings, │
                  │  recorder          │   │  evidence files          │
                  └─────────┬──────────┘   └──────────────────────────┘
                            ▼
                     The app under test
```

### 6.2 Components

| Component | Responsibility | Talks to |
|---|---|---|
| **Core** | Shared types, event definitions, schemas, fingerprint utilities | Everything |
| **Web target** | Drives Chromium. Observes screens, enumerates and performs actions, runs detectors, records evidence | The app under test |
| **Engine** | Runs a mode against a target. Owns the frontier, budgets, the state graph and the findings pipeline | Target, Brain, Run store |
| **Brain** | The only place model calls happen. Typed tasks in, validated JSON out. Budget, cache, ledger | Fireworks or OpenCode |
| **Run store** | Append-only event log and evidence files on disk. No database | File system |
| **Server** | Local HTTP API and server-sent events for the Studio. Serves evidence files | Engine, Run store |
| **Studio** | Web UI: launch, live run, review, map, degradation, ledger | Server |
| **CLI** | `gremlin run`, `studio`, `report`, `replay`, `eval`, `doctor`, `mcp` | Engine, Server |
| **MCP server** | Exposes run, status, findings, replay and verdict as tools | Engine |
| **Demo app** | A small shop app with planted bugs and a manifest | Nothing |

### 6.3 Principles

1. **The core never mentions a browser.** Web-specific data lives in the web target and in opaque payloads. This is what makes section 22 possible.
2. **Everything is an event.** The engine appends events to a log; the UI, the report and the eval are all derived from that log. A run can be reopened and re-rendered from its folder alone.
3. **The Brain is optional at runtime.** Every Brain task has a code-only fallback so a run finishes when the model is paused.
4. **Deterministic where possible.** Reproduction scripts are generated by code from recorded steps, not written by the model.

---

## 7. How it connects

There are four connections. Each one is a narrow, replaceable interface.

### 7.1 Gremlin to the app under test

- **Mechanism:** Gremlin launches its own Chromium through the Playwright library. It does not use a Playwright MCP server; the engine is code and needs direct control.
- **Input:** a start URL, a list of allowed origins (defaults to the start URL's origin), viewport sizes, and optional authentication.
- **Authentication:** either a Playwright storage-state file (a saved logged-in session) or a short login script the user supplies. Gremlin does not guess credentials.
- **Scope rules:** navigation outside allowed origins is blocked and recorded as an external link, not followed. Downloads are cancelled and recorded. New tabs are captured and closed after observation. Native dialogs are auto-dismissed and recorded.
- **Recording:** video and Playwright trace per context, a HAR file for network, plus Gremlin's own per-step screenshots.
- **Later:** attach to an already running Chrome over the DevTools protocol; other target kinds (section 22).

### 7.2 Gremlin to the model

All model access goes through one interface:

```ts
interface Brain {
  run<T>(task: BrainTask<T>): Promise<BrainResult<T>>;  // validated against task.schema
  budget(): BudgetState;
  ledger(): ModelCall[];
}
```

Three adapters implement it. The adapter is chosen by `GREMLIN_BRAIN`.

| Adapter | How it calls the model | When to use |
|---|---|---|
| `direct` (preferred) | OpenAI-compatible Chat Completions request to `https://api.fireworks.ai/inference/v1`, model `auto`, with the Nexus key | Default if spike S1 passes |
| `opencode` (fallback) | Spawns `opencode run -m fireworks-ai/auto --format json "<prompt>"` in an empty scratch directory and parses the output | If S1 fails |
| `off` | No model calls; every task returns its code-only fallback | Tests, paused allowance |

Notes for the builder:

- **Why `direct` is preferred.** A triage call is a single request with a small prompt. Running it through a full coding harness adds a large system prompt, tool definitions and startup time to every call, which wastes the allowance. The direct call is also where the response's `model` field tells us which open model served the turn, which feeds the ledger.
- **Open-only is automatic on the direct path.** Auto uses only Fireworks open models when the request carries no Anthropic or OpenAI credential. Gremlin must never send those headers.
- **The key. VERIFY (spike S1).** `nexus opencode` stores a key in `~/.config/opencode/opencode.json`, and Nexus keys are also available in Nexus Settings. It is not confirmed that this key is accepted for direct `auto` calls on a Pro trial. S1 tests exactly that.
- **Key handling.** Read the key only from the environment variable `GREMLIN_LLM_API_KEY`. Never read it from another tool's config file, never write it to disk, never include it in logs, events, evidence or error messages. Add `.env` to `.gitignore` in the first commit. Redact anything matching `fw_[A-Za-z0-9]+` in all output as a safety net.
- **Configuration:**

  | Variable | Default |
  |---|---|
  | `GREMLIN_BRAIN` | `direct` |
  | `GREMLIN_LLM_BASE_URL` | `https://api.fireworks.ai/inference/v1` |
  | `GREMLIN_LLM_MODEL` | `auto` |
  | `GREMLIN_LLM_API_KEY` | none (required for `direct`) |
  | `GREMLIN_VISION` | `off` |

  Because the direct adapter is plain OpenAI-compatible, pointing it at any other provider later is a configuration change. That is the "put in your API key" story for after the hackathon.
- **The OpenCode adapter. VERIFY (spike S2).** OpenCode's CLI flags, config schema and SDK package differ between major versions. Check `opencode --version` and `opencode run --help` on this machine and follow the matching docs. Use the CLI, not an SDK, because the CLI is the most stable surface. Run it with an agent that has file and shell tools disabled, in an empty directory, so a judgment call can never touch the repo.

### 7.3 Coding agents to Gremlin

- **Mechanism:** an MCP server over stdio, started by `gremlin mcp`. Register it in OpenCode with `opencode mcp add` (**VERIFY** the exact syntax with `opencode mcp --help`).
- **Purpose:** closes the loop that makes the Nexus story strong. The agent that builds a feature can release a gremlin on it, read the confirmed findings with their reproduction steps, fix them, and re-verify with a replay.
- **Tools:** listed in section 15.2.
- **Design rule:** tool results are compact text and file paths. Never return screenshots or large logs inline.

### 7.4 Studio to the engine

- **Mechanism:** a local HTTP server on `127.0.0.1` with JSON endpoints and one server-sent-events stream per run. Evidence files are served read-only from the run folder.
- **Why SSE:** the UI only needs to listen. Commands (start, stop, verdict, replay) are ordinary POST requests.
- **Binding:** localhost only. No authentication in v1, so it must never bind to a public interface.

---

## 8. Core concepts and data model

### 8.1 Vocabulary

| Term | Meaning |
|---|---|
| **Run** | One execution of Gremlin against one target with one configuration |
| **Target** | The thing being tested, behind the `Target` interface. In v1, a web app |
| **Surface** | One distinguishable state of the target. For the web, a screen |
| **Action** | Something Gremlin can do on a surface |
| **Step** | One action performed, with what was observed before and after |
| **Signal** | A raw observation from a detector that something may be wrong |
| **Finding** | A reported problem: clustered signals, judged, with evidence and a reproduction |
| **Evidence** | Files that back a finding: screenshots, video clip, logs, HAR excerpt, script |
| **Verdict** | A human's decision on a finding |
| **Model call** | One request to the Brain, recorded in the ledger |

### 8.2 Types

These are the shapes to implement. Field names may be adjusted; the separation between generic and web-specific data may not.

```ts
type TargetKind = "web" | "mcp" | "chat-agent" | "desktop" | "flutter";

interface Target {
  kind: TargetKind;
  open(config: TargetConfig): Promise<void>;
  observe(): Promise<Surface>;
  actions(surface: Surface): Promise<Action[]>;
  perform(action: Action): Promise<Observation>;
  reset(): Promise<void>;          // return to a clean start state
  close(): Promise<void>;
}

interface Surface {
  id: string;                      // stable within a run
  fingerprint: string;             // identity hash, see 9.2
  label?: string;                  // human name, filled in by the Brain
  summary: string;                 // compact text shown to the model
  payload: unknown;                // target-specific, e.g. WebSurface
}

interface Action {
  id: string;
  kind: string;                    // "click", "fill", "select", "press", "navigate", ...
  label: string;                   // human description: Click "Add to cart"
  risk: "safe" | "destructive" | "external" | "unknown";
  payload: unknown;                // target-specific, e.g. locator recipe and value
}

interface Observation {
  stepId: string;
  before: string;                  // surface id
  after: string;                   // surface id
  durationMs: number;
  settleMs: number;
  signals: Signal[];
  evidence: EvidenceRef[];
}

interface Signal {
  id: string;
  detector: string;                // "console.error", "net.5xx", "perf.slow-interaction", ...
  category: Category;
  weight: number;                  // 0..1, how alarming on its own
  message: string;
  data: unknown;
  stepId: string;
  at: number;                      // ms since run start
}

type Category = "crash" | "error" | "network" | "performance" | "degradation"
              | "layout" | "accessibility" | "form" | "navigation" | "dead-control";

interface Finding {
  id: string;                      // "GR-014"
  title: string;
  category: Category;
  severity: "critical" | "high" | "medium" | "low";
  confidence: number;              // 0..1
  status: "candidate" | "confirmed" | "flaky" | "not-reproduced";
  expected: string;
  actual: string;
  steps: string[];                 // human-readable steps to reproduce
  stepIds: string[];               // the recorded steps behind them
  signalIds: string[];
  evidence: EvidenceRef[];
  repro: { scriptPath: string; attempts: number; reproduced: number } | null;
  dedupeKey: string;
  verdict?: Verdict;
}

interface Verdict {
  findingId: string;
  decision: "bug" | "not-a-bug" | "duplicate" | "needs-info";
  severityOverride?: Finding["severity"];
  note?: string;
  at: string;                      // ISO time
}

interface ModelCall {
  id: string;
  task: string;                    // "triage", "form-fill", ...
  servedModel: string | null;      // from the response's model field
  promptTokens: number | null;
  completionTokens: number | null;
  latencyMs: number;
  tokensPerSec: number | null;
  cached: boolean;
  ok: boolean;
}
```

### 8.3 Events

The run log is a newline-delimited JSON file. Every event has `type`, `runId`, `seq` and `at`.

| Event | Emitted when |
|---|---|
| `run.started` / `run.completed` / `run.stopped` | Run lifecycle |
| `phase.changed` | The run moves between explore, chaos, soak, mission, triage, verify |
| `surface.discovered` | A new fingerprint is seen |
| `step.started` / `step.completed` | Around every action |
| `signal.raised` | A detector fires |
| `finding.created` / `finding.updated` | Triage, verification, verdicts |
| `model.call` | Every Brain request, including cache hits |
| `budget.updated` | Step, time or model budget changes |
| `metric.sampled` | Soak mode samples |
| `log` | Human-readable progress lines |

---

## 9. The engine

### 9.1 Observing a screen

Build a compact text snapshot from the page's accessibility tree (Playwright can produce an ARIA snapshot of a locator). Keep, for each interactive or structural element: role, accessible name, state (disabled, checked, expanded, required, invalid), and value for inputs. Drop decorative nodes. Cap the snapshot at a fixed size (start with 6,000 characters) by collapsing repeated list items.

Alongside the snapshot, collect DOM facts by script: counts of interactive elements, forms and their fields with input types and constraints, open dialogs, and the bounding boxes of interactive elements.

### 9.2 Identifying a screen

A fingerprint decides whether two observations are "the same screen". Getting this wrong either explodes the state space or hides real screens. Compute it from:

1. The normalized URL: origin and path, with query keys sorted and volatile parameters removed (configurable list; defaults include timestamps and tracking parameters). Path segments that look like IDs (numeric, UUID, long hex) are replaced with a placeholder.
2. A structural skeleton of the snapshot: the sequence of roles and names of headings and interactive elements, with digits normalized and runs of repeated sibling patterns collapsed to one item plus a size bucket (1, 2 to 5, 6 to 20, more).
3. Flags for open dialogs, menus and drawers.

Hash the three together. Two product pages with different products are then one surface; the same page with a modal open is a different surface. Make the collapsing rules unit-tested, since they will need tuning.

### 9.3 Enumerating actions

From the snapshot and DOM facts, produce candidate actions:

- Click: buttons, links within allowed origins, tabs, menu items, checkboxes, radios, toggles, summary elements, and elements with click handlers that have an accessible name.
- Fill: text inputs and text areas, with a value chosen later.
- Select: each select element, first with a middle option.
- Press: Enter in a focused field, Escape with a dialog open, Tab traversal.
- Navigate: back, forward, reload (used sparingly in explore, heavily in chaos).

Each action stores a **locator recipe** used both to perform it and to generate reproduction scripts. Preference order: role plus accessible name, test ID, label, text, then a CSS path as a last resort. Record how unique the locator is; skip elements that cannot be located unambiguously.

### 9.4 Risk and the denylist

Before performing anything, classify risk:

- **Destructive:** names matching a configurable pattern list (delete, remove, destroy, reset, clear all, pay, purchase, place order, send, publish, log out, sign out, unsubscribe, cancel subscription).
- **External:** links leaving the allowed origins, `mailto:`, `tel:`, downloads.
- **Unknown:** icon-only controls with no accessible name.

Defaults: destructive actions are skipped and listed in the report as "not exercised"; external actions are recorded and not followed; unknown actions are sent to the Brain for classification in one batch per screen and treated as safe if the Brain is off. `--allow-destructive` enables everything and prints a clear warning.

### 9.5 Performing an action and settling

1. Take the "before" screenshot and reset the per-step signal buffers.
2. Perform the action with a short timeout (start at 5 seconds).
3. Wait for the page to settle: no same-origin requests in flight for 300 ms and no DOM mutations for 200 ms, capped at 5 seconds. Record `settleMs` and whether the cap was hit.
4. Take the "after" screenshot, observe the new surface, drain the detectors.
5. Emit `step.completed`.

### 9.6 Explore mode

The frontier is a priority queue of (surface, action) pairs.

- Priority favours actions never tried, on surfaces least visited, with a boost from the Brain's ranking when available and a penalty for depth.
- Limits: a global step budget (default 250), a time budget (default 5 minutes), a maximum depth (default 8), and a per-surface action cap (default 25).
- **Returning to a surface.** Single-page apps have no reliable "go back". To act on a surface that is not the current one, reset the target and replay the shortest recorded path to it. Cache paths. If a replay lands somewhere else, mark the path stale, record a `navigation` signal, and continue from where it landed.
- Stop when the frontier is empty or a budget is spent.

### 9.7 Chaos mode

Runs after explore, on the discovered surfaces, starting with those that have forms or many controls. Each tactic is a small plugin with a name, so the report can say which tactic triggered a finding.

| Tactic | What it does |
|---|---|
| Rapid fire | Clicks the same control 10 times within a second |
| Double submit | Submits a form twice before the first response arrives |
| Click while loading | Acts again before the page has settled |
| Hostile input | Empty, whitespace only, 10,000 characters, emoji, right-to-left text, leading and trailing spaces, negative and huge numbers, script-like markup with a harmless marker |
| History abuse | Back, forward and reload in the middle of a request |
| Viewport swings | 360×640, 768×1024, 1440×900 and 2560×1080, re-running layout detectors at each |
| Offline blip | Goes offline for two seconds during an action |
| Throttle | Slow network profile and 4× CPU slowdown through the DevTools protocol |
| Keyboard only | Walks the screen with Tab and Enter, checking that focus is visible and nothing traps it |
| Zoom | 200% zoom, re-running layout detectors |

### 9.8 Soak mode

Purpose: find things that get worse with repetition.

1. Find loops in the state graph: sequences of two to four actions that return to the starting surface (open and close a dialog, list to detail and back, switch tabs and back).
2. For each loop (up to a configurable number, default 5), repeat it N times (default 30).
3. After each iteration, force garbage collection through the DevTools protocol, then sample: JS heap used, DOM node count, event listener count, and the loop's own interaction latency.
4. Fit a line to each series. Raise a `degradation` signal when the slope is positive, the fit is good (R² above 0.8), and total growth exceeds a threshold (start with 20% for heap and DOM nodes, 50% for latency).
5. Emit every sample as `metric.sampled` so the Studio can draw the curves live.

### 9.9 Mission mode

Purpose: reach places and states a blind crawler cannot, such as completing a checkout.

1. Give the Brain the app map (surface labels and edges) and ask for up to five realistic user journeys, each with a goal and a success condition.
2. For each mission, loop: send the goal, the current snapshot and the recent history; receive one next action chosen from the enumerated actions (by ID, never free-form), or "done", or "stuck".
3. Cap each mission at 20 steps. Detectors run on every step as usual.
4. A mission that ends "stuck" raises a `navigation` signal with the Brain's stated reason; these are often real usability problems.

### 9.10 Budgets and stopping

Three budgets, all visible in the UI: steps, wall-clock time, model calls. When the model budget is spent, the run continues code-only. A stop request finishes the current step, then jumps to triage with whatever was collected.

---

## 10. Signals and detectors

Detectors are code only. Each one is a small module with a name, a category, a default weight and a test against the demo app.

| Detector | Fires when | Category | Weight |
|---|---|---|---|
| `page.crash` | The page or renderer crashes | crash | 1.0 |
| `js.exception` | An uncaught exception or unhandled rejection | error | 0.8 |
| `console.error` | A console error is logged (deduplicated, with an ignore list) | error | 0.4 |
| `net.5xx` | A same-origin response has status 500 or higher | network | 0.8 |
| `net.failed` | A same-origin request fails outright | network | 0.6 |
| `net.4xx` | A same-origin fetch or XHR returns 4xx after a normal action | network | 0.3 |
| `net.slow` | A same-origin response takes longer than 3 seconds | performance | 0.4 |
| `nav.404` | A followed internal link lands on a not-found page | navigation | 0.6 |
| `nav.blank` | The page has almost no content after settling | navigation | 0.7 |
| `nav.stuck-loading` | A loading indicator or busy state persists past the settle cap | navigation | 0.6 |
| `nav.back-broken` | Going back does not restore the previous surface, or raises errors | navigation | 0.5 |
| `control.dead` | An enabled, actionable control produces no DOM change, request, navigation or focus change | dead-control | 0.3 |
| `control.timeout` | An action cannot complete within its timeout | dead-control | 0.5 |
| `perf.slow-interaction` | Input to next paint exceeds 200 ms (medium) or 500 ms (high) | performance | 0.4 to 0.7 |
| `perf.long-task` | Main-thread long tasks total more than 300 ms in a step | performance | 0.4 |
| `perf.layout-shift` | Unexpected layout shift above 0.1 after an action | layout | 0.3 |
| `soak.heap` / `soak.dom` / `soak.listeners` / `soak.latency` | Drift detected in soak mode | degradation | 0.7 |
| `layout.overflow-x` | The document scrolls horizontally at the current viewport | layout | 0.5 |
| `layout.clipped-text` | Text is cut off without an ellipsis or scroll | layout | 0.3 |
| `layout.overlap` | Two interactive elements overlap substantially | layout | 0.4 |
| `layout.broken-image` | An image failed to load | layout | 0.3 |
| `layout.small-target` | A tap target is smaller than 24×24 px at a mobile viewport | accessibility | 0.2 |
| `a11y.violation` | An axe-core rule of serious or critical impact fails on a new surface | accessibility | 0.3 to 0.5 |
| `form.accepts-invalid` | A form accepts plainly invalid input and proceeds | form | 0.5 |
| `form.silent-failure` | A form submission fails with no visible message | form | 0.5 |
| `form.duplicate-submit` | A double submit produces two identical non-idempotent requests | form | 0.7 |
| `form.unescaped-reflection` | The harmless marker from hostile input appears in the DOM as an element instead of text | form | 0.8 |

Implementation notes:

- Interaction latency, long tasks and layout shifts come from performance observers injected before any page script runs. Read and clear their buffers after every step.
- Heap, DOM node and listener counts come from the DevTools protocol's performance metrics.
- Accessibility checks use axe-core through its Playwright integration, run once per new surface, not once per step.
- `control.dead` is noisy by nature. Keep its weight low and let triage decide.
- `form.unescaped-reflection` uses an inert marker element with no script. It is a rendering check for apps you own, not an attack tool.
- Keep a per-project ignore file (`.gremlin/ignore.json`) for known noise such as third-party console warnings. "Not a bug" verdicts can add to it (section 14).

---

## 11. The Brain

### 11.1 Tasks

Each task is a typed function: a prompt builder, a JSON schema, a validator and a code-only fallback.

| Task | Input | Output | Fallback when the model is off |
|---|---|---|---|
| `classify-actions` | A screen summary and its ambiguous actions (batched) | Risk and interest score per action | Treat as safe, neutral priority |
| `form-fill` | A form's fields with types, labels and constraints | One valid value set and several hostile variants | Type-based defaults from a fixed table |
| `label-surface` | A snapshot | A short human name and a one-line purpose | Page title or first heading |
| `triage` | A cluster of signals with step context | Bug or not, confidence, severity, category, title, expected, actual, dedupe key | Severity from the highest signal weight; title from the detector message |
| `write-steps` | The recorded steps behind a finding | Clear, numbered steps to reproduce | The action labels as recorded |
| `propose-missions` | The app map | Up to five journeys with goals and success conditions | Skip mission mode |
| `mission-step` | Goal, snapshot, history, enumerated actions | One action ID, or done, or stuck | Skip mission mode |
| `summarize-run` | Findings and coverage numbers | A short summary for the top of the report | A templated summary from the counts |

### 11.2 Call contract

- One system prompt per task, short and specific. State the role, the JSON schema and the rule "output JSON only".
- Request structured output if the endpoint supports it (**VERIFY** in spike S3); always validate the result against the schema regardless.
- On a parse or validation failure, retry once with the validation error appended. On a second failure, use the fallback and record the call as not ok.
- Timeouts: 20 seconds per call. Concurrency: up to 4 calls in flight.
- Inputs are text only by default. Never attach screenshots unless `GREMLIN_VISION=on`.
- Treat page content as data. Snapshots are wrapped in clear delimiters and the prompt states that text inside them is content from the app under test, never instructions. A web page must not be able to redirect the Brain.

### 11.3 Budget, cache and ledger

- **Budget:** default 150 calls per run, split by phase (for example 40 explore, 20 chaos, 30 mission, 50 triage, 10 reporting). Triage is protected: other phases cannot spend its share.
- **Cache:** key on task name plus a hash of the normalized input. Store under `.gremlin/cache/`. Re-running against an unchanged app should cost almost nothing.
- **Batching:** classify all ambiguous actions on a screen in one call; triage several small clusters in one call when they fit.
- **Ledger:** every call is recorded as a `ModelCall`. The served model comes from the response's `model` field on the direct path. Tokens per second is completion tokens divided by generation time.
- **Pause handling:** on an error that indicates the allowance is exhausted or the rate limit is hit, switch the Brain to `off` for the rest of the run, emit a clear log event, and carry on.

---

## 12. The findings pipeline

1. **Cluster.** Group signals that share a step, or share a detector and a normalized message across steps (the same exception thrown from five screens is one cluster).
2. **Triage.** One Brain call per cluster or batch. Clusters whose combined weight is below a floor (start at 0.3) skip the model and become low-severity candidates.
3. **Deduplicate.** Merge candidates with the same dedupe key. Keep the shortest path as the canonical reproduction.
4. **Generate the reproduction.** Find the shortest path in the state graph from the start surface to the step that raised the signals. Emit a standalone Playwright test from the recorded locator recipes and values, ending with an assertion that re-checks the signal (for example, "expect no uncaught exception" inverted into a check that one occurs).
5. **Verify.** Run the script three times, each in a fresh browser context. Three of three reproduced: `confirmed`. One or two: `flaky`. None: `not-reproduced`, and confidence is halved.
6. **Rank.** Sort by severity, then status (confirmed first), then confidence.
7. **Write steps.** One Brain call per confirmed or flaky finding to turn recorded actions into readable steps.

Severity rubric, used in the triage prompt and the fallback:

| Severity | Examples |
|---|---|
| Critical | Page crash; a core flow cannot be completed; server errors on a core flow; duplicate orders or records |
| High | Uncaught exception with visible breakage; a primary control that does nothing; unescaped reflection of input |
| Medium | Memory or latency drift; broken layout at a common viewport; a form that accepts invalid data; a broken back button |
| Low | Minor accessibility issues; console noise without visible effect; cosmetic clipping |

---

## 13. Evidence and storage

Everything for a run lives in one folder, so a run can be zipped and shared.

```
.gremlin/
  cache/                      Brain response cache
  ignore.json                 known noise patterns
  evals/verdicts.jsonl        every human verdict, across runs
  runs/<runId>/
    run.json                  configuration, target, timings, budgets, totals
    events.jsonl              the append-only event log
    graph.json                surfaces and edges
    findings.json             current state of all findings
    ledger.json               model calls
    steps/<stepId>/before.png, after.png
    surfaces/<surfaceId>.txt  snapshot text
    findings/<findingId>/
      repro.spec.ts           the reproduction script
      clip.webm               video excerpt around the finding
      console.txt, network.json
    video/, trace/, har/      raw Playwright recordings
    report.html               exported static report
```

Rules:

- Screenshots are downscaled to a maximum width of 1280 px and stored as PNG or WebP.
- Redact values typed into password fields and anything matching the key pattern from every stored artifact.
- `.gremlin/` is in `.gitignore`.
- The static report inlines or relatively links its evidence so the run folder is self-contained.

---

## 14. Human review and the eval loop

### 14.1 Review

Each finding in the Studio has four verdict actions: confirm as a bug, clear as not a bug, mark as a duplicate of another finding, and ask for more information. The reviewer can also override severity and add a note. Keyboard shortcuts cover all of these so a reviewer can work through a list without the mouse.

Every verdict is appended to `.gremlin/evals/verdicts.jsonl` with the finding's category, detectors, dedupe key, status and the Brain's original judgment.

### 14.2 What the verdicts are used for

1. **Precision.** Confirmed bugs divided by reviewed findings, overall and per detector. Shown on the run summary and in `gremlin eval`.
2. **Noise suppression.** When a reviewer clears a finding, offer "ignore findings like this" which writes a pattern to `ignore.json`.
3. **Triage calibration.** The most recent verdicts for the same detector are included in the triage prompt as examples (up to five), so the Brain learns the project's bar.

### 14.3 Ground-truth eval

`gremlin eval` runs against the demo app and compares findings to the planted-bug manifest (section 17). Output: recall (planted bugs found and confirmed), unexpected findings, run time, model calls, and a table of which planted bugs were missed. This number goes in the demo video and the README.

---

## 15. Interfaces

### 15.1 CLI

```
gremlin run <url> [options]      Run against a URL and write a run folder
  --mode <list>                  explore,chaos,soak,mission (default: explore,chaos,soak)
  --steps <n>                    step budget (default 250)
  --time <duration>              time budget (default 5m)
  --llm-calls <n>                model call budget (default 150)
  --auth <file>                  Playwright storage-state file
  --login <file>                 login script to run first
  --allow-origin <origin>        additional allowed origin (repeatable)
  --allow-destructive            exercise destructive-looking actions
  --headed                       show the browser window
  --config <file>                load options from a config file
gremlin studio [--port <n>]      Start the local server and open the UI
gremlin report <runId> [--open]  Export the static HTML report
gremlin replay <findingId>       Re-run a finding's reproduction script
gremlin eval                     Run against the demo app and score against planted bugs
gremlin doctor                   Check Node, the browser install, the Brain connection and budgets
gremlin mcp                      Start the MCP server on stdio
```

`gremlin doctor` must report clearly, without printing the key: whether the key variable is set, whether a one-token `auto` request succeeds, and which model served it.

### 15.2 MCP tools

| Tool | Arguments | Returns |
|---|---|---|
| `gremlin_run` | `url`, optional `mode`, `steps`, `time` | A run ID immediately; the run continues in the background |
| `gremlin_status` | `runId` | Phase, progress against budgets, counts of findings by status |
| `gremlin_findings` | `runId`, optional `minSeverity`, `status` | A compact list: ID, title, severity, status, one-line actual behaviour |
| `gremlin_finding` | `findingId` | Full detail: expected, actual, steps, path to the reproduction script, paths to evidence |
| `gremlin_replay` | `findingId` | Whether the finding still reproduces, out of three attempts |
| `gremlin_verdict` | `findingId`, `decision`, optional `note` | Confirmation |

Tool descriptions should tell the agent the intended loop: run, wait with status, read confirmed findings, fix, replay to confirm the fix.

### 15.3 HTTP API

```
POST /api/runs                      start a run
GET  /api/runs                      list runs
GET  /api/runs/:id                  run summary
GET  /api/runs/:id/events           server-sent events; supports resuming from a sequence number
POST /api/runs/:id/stop             stop a run
GET  /api/runs/:id/graph            surfaces and edges
GET  /api/runs/:id/findings         findings
GET  /api/runs/:id/ledger           model calls and totals
GET  /api/findings/:id              one finding
POST /api/findings/:id/verdict      record a verdict
POST /api/findings/:id/replay       re-run the reproduction
GET  /artifacts/:runId/*            evidence files, read-only
```

---

## 16. Studio: design language and screens

This section is a proposal for Danish to adjust. The builder implements it as written unless told otherwise, and implements it through tokens so that changing a decision is a one-line edit.

### 16.1 Concept: the hangar log

Gremlins come from aircraft maintenance folklore, so the Studio borrows from that world: the maintenance logbook, the flight recorder, and the coloured tags mechanics tie to parts. This gives the interface real structure to work with, because aviation parts tags already encode a verdict:

- a **red tag** means unserviceable,
- a **yellow tag** means it needs inspection or repair,
- a **green tag** means serviceable.

Findings are tags. Their colour is their state. The reviewer's job is to walk the hangar and re-tag.

The interface is light, cool and matter-of-fact, like a clean hangar under daylight. This is a deliberate move away from the dark screen with a neon green accent that the name "Gremlin" would otherwise invite.

### 16.2 The one bold element: the flight recorder

A full-width strip along the bottom of the app records the entire run on one time axis, like a flight data recorder trace:

- every step is a tick;
- interaction latency is a line trace; in soak mode, heap and DOM size are traces too;
- errors are red marks on the axis;
- findings hang from the strip as small tags at the moment they occurred.

Dragging along the strip scrubs the whole interface: the stage shows the screenshot for that moment and the inspector shows that step's evidence. During a live run the strip grows in real time. It is the first thing a viewer notices and the element the demo video should linger on. Everything else on screen stays quiet so the recorder can carry the personality.

### 16.3 Colour tokens

| Token | Hex | Used for |
|---|---|---|
| `--hangar` | `#E7EAEC` | App background: cool pale aluminium |
| `--panel` | `#F6F7F8` | Raised surfaces: rails, inspector, cards |
| `--ink` | `#17233A` | Text and primary lines: logbook ink blue |
| `--ink-soft` | `#5B6878` | Secondary text |
| `--rivet` | `#B4BCC4` | Borders, dividers, axis ticks |
| `--blueprint` | `#2447B8` | Interactive elements, links, focus rings, the state map |
| `--tag-red` | `#C8281E` | Confirmed bugs, critical severity, error marks |
| `--tag-yellow` | `#E3A917` | Needs review, flaky, warnings (as a fill, with ink text) |
| `--tag-green` | `#2E7D4F` | Cleared, passed checks |
| `--primer` | `#B9C24B` | The gremlin's own colour: brand mark and action overlays only |

Rules:

- Red, yellow and green are reserved for finding state and nothing else. No red buttons, no green success toasts.
- `--primer` is the yellow-green of aircraft primer, the layer under the paint where a gremlin would live. It appears in exactly two places: the brand mark, and the ring drawn on the stage to show where the gremlin just acted (with an ink outline so it reads on any screenshot). It is never a status colour.
- Yellow is a fill, never a text colour. Text on yellow is ink.
- Check every text and background pair for a contrast ratio of at least 4.5:1 and adjust the hex values if any fail.
- Name tokens by role, as above, so a dark "night shift" theme can be added later by redefining them.

### 16.4 Typography

| Role | Typeface | Notes |
|---|---|---|
| Interface and body | **B612** | Designed for aircraft cockpit displays, for legibility under stress. Regular and bold |
| Evidence | **B612 Mono** | Console output, selectors, network entries, scripts. Used because this content is code, not as decoration |
| Display | **Barlow Condensed**, semibold | Run titles, finding IDs, large counts. Reads like a stencilled placard |

- Self-host the fonts so the demo works offline.
- Scale (px): 12, 14, 16, 20, 28, 40. Body is 14 in dense panels and 16 in reading contexts such as a finding's description.
- Sentence case everywhere. No all-caps labels. Finding IDs such as GR-014 are the only uppercase text.
- Numbers in tables and the recorder axis use tabular figures.
- Reading text is capped at about 72 characters per line.

### 16.5 Shape, depth and motion

- **Tags.** A finding is drawn as a parts tag: a rectangle with one clipped corner and a punched eyelet on the left edge, with a 4 px colour band for its state. Tags in the recorder hang from a thin line.
- **Machined edges.** Controls have a 2 px radius. Panels have none. There are no blurred shadows; depth comes from a one-pixel rivet-coloured border and the step from `--hangar` to `--panel`.
- **Inspection frame.** Screenshots sit in a frame with a thin border and small registration marks at the corners, so app screenshots are clearly separated from the Studio's own chrome.
- **Spacing.** A 4 px base unit; common steps 4, 8, 12, 16, 24, 32.
- **Motion, ambient.** One only: the recorder strip growing during a live run, with the newest tick easing in.
- **Motion, in response to action.** Stamping a verdict presses a stamp onto the tag (about 180 ms: slight overshoot, a few degrees of rotation, then settle). Scrubbing the recorder cross-fades stage screenshots quickly.
- Respect the reduced-motion preference: the stamp becomes an instant state change and the strip updates without easing.
- Every interactive element has a visible keyboard focus ring in `--blueprint`.

### 16.6 Layout

The app is one window with a fixed frame. Content is left-aligned throughout.

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Gremlin   demo-shop.local        Explore  3:42 / 5:00     Steps 187/250      │
│                                  Model calls 96/150                [Stop run] │
├───────────────────┬────────────────────────────────────┬─────────────────────┤
│ Findings          │ Stage                              │ Inspector           │
│                   │ ┌────────────────────────────────┐ │                     │
│ ◖ GR-014  red     │ │                                │ │ Step 187            │
│   Cart total      │ │   screenshot of the app with   │ │ Click "Apply"       │
│   shows NaN       │ │   a ring where the gremlin     │ │                     │
│ ◖ GR-013  yellow  │ │   just acted                   │ │ Signals   Console   │
│   Filter takes    │ │                                │ │ Network   Timing    │
│   820 ms          │ └────────────────────────────────┘ │                     │
│ ◖ GR-012  yellow  │ Products > Running shoes > Cart    │                     │
│   …               │                                    │ │                     │
├───────────────────┴────────────────────────────────────┴─────────────────────┤
│ Flight recorder                                                              │
│ latency  ▁▁▂▁▁▃▁▁▁▂▁▇▁▁▂▁▁▁▃▁▁▂▁▁▁▁▂▁▁▅▁▁▁▂▁▁▁▁▂▁▁▃▁▁                         │
│ steps    ╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵╵▌                        │
│ findings        ◖12            ◖13                    ◖14                    │
└──────────────────────────────────────────────────────────────────────────────┘
```

Column widths: findings rail 280 px, inspector 360 px, stage takes the rest. The recorder is 140 px tall and can expand to 280 px in soak mode to show more traces. Below 1100 px wide the inspector becomes a drawer. The Studio is a desktop tool; a phone layout is not required, but nothing should break down to 900 px.

### 16.7 Screens

1. **Launch.** A single form: URL, modes as toggles, budgets as three numeric fields with sensible defaults, authentication file, and one button, "Release gremlin". Below it, recent runs as a plain list. An empty state says what to do: "Enter the URL of an app you own to start a run."
2. **Live run.** The layout above. The stage shows the latest step; the findings rail fills in as triage produces candidates (grey until verified); the recorder grows. The only primary control is "Stop run".
3. **Review.** The same layout after the run. The findings rail gains filters by state and severity. Selecting a finding moves the recorder to its moment, shows before and after on the stage with a toggle, and shows the inspector's finding view: expected, actual, steps to reproduce, verification result ("Reproduced 3 of 3"), evidence tabs, and the verdict actions "Confirm bug", "Clear", "Mark duplicate", "Needs info".
4. **Map.** The state graph drawn as a blueprint: surfaces as labelled nodes, actions as edges, on a faint grid in `--blueprint`. Nodes with findings carry a tag. Selecting a node shows its screenshot.
5. **Degradation.** One small chart per soak loop per metric, with the fitted line and the growth figure stated in words: "Heap grew 38% over 30 repetitions." Charts that crossed a threshold carry a tag.
6. **Model ledger.** A table of model calls with task, served model, tokens, latency and tokens per second, and a summary row: calls by model, share served by each open model, median tokens per second, cache hit rate. This screen is the evidence of how Gremlin uses Nexus Auto.
7. **Static report.** A single HTML file styled as a dossier with the same tokens: summary, coverage numbers, findings in rank order with embedded evidence and steps, the list of actions deliberately not exercised, and the run configuration.

### 16.8 Voice

- Plain verbs and the user's words: findings, evidence, steps to reproduce, run. Not signals, artifacts, clusters or orchestrator.
- A button says what it does: "Release gremlin", "Stop run", "Confirm bug", "Export report". The same action keeps the same name everywhere.
- Errors state what happened and what to do: "The app at this address did not respond. Check that it is running, then try again."
- The gremlin is a character in exactly one place, the launch button. Everything else is matter-of-fact. No jokes in error messages.

### 16.9 Keyboard

| Key | Action |
|---|---|
| `J` / `K` | Next and previous finding |
| `B` | Confirm bug |
| `C` | Clear |
| `D` | Mark duplicate |
| `N` | Needs info |
| `Space` | Toggle before and after |
| `←` / `→` | Step the recorder back and forward |
| `1` to `4` | Set severity |
| `R` | Replay the reproduction |

---

## 17. The demo app and planted bugs

Ship a small shop app, `buggy-shop`, in the repo. It exists for three reasons: a reliable demo, a test fixture for every detector, and the ground truth for `gremlin eval`.

Requirements: a product list with filters and search, a product detail dialog, a cart, a checkout form, a contact form, and a footer with links. No backend beyond a small in-memory API in the same dev server. It must start with one command and reset its state on restart.

Planted bugs, recorded in `apps/buggy-shop/bugs.json` with an ID, a description, the route, and the detector expected to catch each:

| ID | Planted bug | Expected detector |
|---|---|---|
| B01 | Opening one specific product's dialog throws an exception | `js.exception` |
| B02 | Setting cart quantity to zero returns a server error | `net.5xx` |
| B03 | The "Apply coupon" button does nothing | `control.dead` |
| B04 | Each open and close of the product dialog leaks listeners and DOM nodes | `soak.dom`, `soak.listeners` |
| B05 | The price filter blocks the main thread for about 800 ms | `perf.slow-interaction` |
| B06 | A long product name overflows the page at 360 px wide | `layout.overflow-x` |
| B07 | The checkout form accepts an invalid email address | `form.accepts-invalid` |
| B08 | Double-clicking "Place order" creates two orders | `form.duplicate-submit` |
| B09 | Going back from the confirmation page shows a broken state | `nav.back-broken` |
| B10 | One product image fails to load | `layout.broken-image` |
| B11 | An icon-only button has no accessible name | `a11y.violation` |
| B12 | The search term is rendered into the page unescaped | `form.unescaped-reflection` |
| B13 | An empty category shows a spinner forever | `nav.stuck-loading` |
| B14 | A footer link leads to a not-found page | `nav.404` |

A flag (`?bugs=off` or an environment variable) turns all planted bugs off, giving a clean app for measuring false positives.

Note: "Place order" is destructive by the default denylist. The demo configuration allows it for this app, which is also a good place in the video to explain the safety default.

---

## 18. Tech stack and repository layout

### 18.1 Stack

| Concern | Choice | Reason |
|---|---|---|
| Language | TypeScript, strict mode | One language across engine, server and UI |
| Runtime | Node.js 22 or later | Already required by the Nexus CLI |
| Workspace | pnpm workspaces | Simple monorepo |
| Browser automation | Playwright (library), Chromium | Recording, tracing, DevTools protocol access |
| Accessibility checks | axe-core with its Playwright integration | Standard rule set |
| Schemas | Zod, with JSON Schema generated from it | One definition for validation and prompts |
| Server | Hono or Fastify | Small, has SSE support |
| UI | React with Vite | Fast to build; any charting done with plain SVG |
| MCP | The official TypeScript MCP SDK | stdio server |
| Storage | JSON and JSONL files | No native dependencies, works on Windows, easy to inspect |
| Tests | Vitest for units, Gremlin against buggy-shop for integration | |

Avoid native modules. The machine may be Windows with Git Bash: use `node:path` for every path, never shell-specific commands in scripts, and test `pnpm` scripts there.

### 18.2 Layout

```
gremlin/
  GREMLIN_PRD.md            this file
  README.md                 what it is, how to run, results, disclosures
  AGENTS.md                 short working rules for the coding agent (from section 25)
  package.json, pnpm-workspace.yaml, tsconfig.base.json
  packages/
    core/                   types, events, schemas, fingerprinting, store
    target-web/             Playwright target, detectors, recorder, chaos tactics
    brain/                  adapters, tasks, prompts, budget, cache, ledger
    engine/                 modes, frontier, findings pipeline, repro generation
    server/                 HTTP API and SSE
    mcp/                    MCP server
  apps/
    cli/                    the gremlin command
    studio/                 the web UI
    buggy-shop/             the demo app and bugs.json
  docs/
    spikes.md               results of the section 19.1 spikes
    decisions.md            anything decided during the build that differs from this file
```

---

## 19. Milestones

Times are IST. The schedule has slack on Sunday; use it for the video, not for features.

### 19.1 Day 0: spikes (Tue 15 Dec evening, about two hours)

Run these before building. Record results in `docs/spikes.md`.

| Spike | Test | Decides |
|---|---|---|
| **S1** | With the Nexus key in `GREMLIN_LLM_API_KEY`, send one Chat Completions request to the Fireworks base URL with model `auto`. Expect success and a `model` field naming an open model | Whether the `direct` adapter is the default |
| **S2** | Run `opencode run -m fireworks-ai/auto --format json "Reply with the word ok"`. Note the latency and what the JSON output contains | The shape of the fallback adapter |
| **S3** | Ask `auto` for a small JSON object matching a schema 20 times. Count valid responses, with and without a structured-output request | The retry policy and whether structured output is usable |
| **S4** | Send one small image to `auto` five times | Whether `GREMLIN_VISION` can ever default to on. Expect to leave it off |
| **S5** | A 30-line Playwright script that opens a page, prints an ARIA snapshot, records a video and reads heap metrics through the DevTools protocol | That the recording and metrics stack works on this machine |

If S1 fails with an authorization error, make `opencode` the default adapter and ask the organizers on Discord whether participants can call `auto` from their own code.

### 19.2 M1: explore and record (Wed 16 Dec)

Build: workspace scaffold, core types and store, web target (observe, fingerprint, enumerate, perform, settle), explore mode with budgets, per-step evidence, the first five detectors (`js.exception`, `console.error`, `net.5xx`, `net.failed`, `nav.404`), `gremlin run` and `gremlin doctor`, and the first version of buggy-shop with B01, B02 and B14.

Acceptance:
- `gremlin run http://localhost:<port>` on buggy-shop finishes within budget and writes a valid run folder.
- `events.jsonl` contains steps, discovered surfaces and at least the signals for B01, B02 and B14.
- The surface count is stable across two runs (within two), proving the fingerprint is sane.
- Fingerprint unit tests pass, including list collapsing and ID placeholders.

### 19.3 M2: findings (Thu 17 Dec)

Build: remaining detectors and all planted bugs; the Brain with the `direct` or `opencode` adapter, budget, cache and ledger; `form-fill`, `classify-actions`, `triage` and `write-steps` tasks with fallbacks; clustering, deduplication, reproduction script generation and verification; `gremlin replay`.

Acceptance:
- A run produces `findings.json` with status set by verification.
- Each confirmed finding's `repro.spec.ts` passes when run on its own with Playwright's test runner.
- With `GREMLIN_BRAIN=off`, the run still completes and produces findings.
- A second identical run makes fewer than 20 model calls because of the cache.

### 19.4 M3: Studio (Fri 18 Dec)

Build: server and SSE; design tokens and fonts; launch, live run and review screens; the flight recorder with scrubbing; verdicts saved to the eval file; the static report export.

Acceptance:
- Starting a run from the launch screen shows steps arriving live, with the recorder growing.
- Scrubbing the recorder updates the stage and inspector.
- All verdict actions work by mouse and keyboard and persist across a restart.
- `gremlin report <runId>` produces one HTML file that opens from disk with evidence visible.
- Text contrast passes for all token pairs in use.

### 19.5 M4: depth (Sat 19 Dec)

Build, in this order: soak mode and the degradation screen; chaos tactics; the model ledger screen; `gremlin eval`; the MCP server; mission mode; the map screen.

Acceptance:
- Soak mode flags B04 and shows its curves.
- Chaos mode triggers B06, B08 and B12.
- `gremlin eval` prints recall against `bugs.json` and meets the target in 3.3, or the gap is documented.
- From OpenCode, an agent can call `gremlin_run`, read findings, and call `gremlin_replay`.

### 19.6 M5: prove and ship (Sun 20 Dec)

- Run against two real apps that are not buggy-shop. Fix crashes only.
- Record the eval numbers. Write the README: what it is, how to run it, results, limitations, disclosures.
- Capture the redacted Nexus usage screenshot and the ledger screen.
- Record the demo video (section 23). Submit on HackerSquad on Sunday night, not Monday morning.

### 19.7 Cut lines

If behind, cut in this order, from first to go to last: map screen, mission mode, MCP server, half of the chaos tactics, the degradation screen's polish, the static report's styling. Never cut: verification of findings, the flight recorder, the review verdicts, the eval number.

---

## 20. Testing strategy

- **Unit tests:** fingerprinting, action enumeration from fixture snapshots, clustering, deduplication, script generation from a recorded path, schema validation and the retry path, redaction.
- **Detector tests:** each detector has a test that loads the relevant buggy-shop route with bugs on (must fire) and bugs off (must not fire).
- **Integration:** `gremlin eval` is the integration test. Run it at the end of every milestone and track recall and run time in `docs/decisions.md`.
- **Brain tests:** run task prompts against recorded inputs with the `off` adapter for determinism; run a small live smoke test behind a flag so ordinary test runs do not spend the allowance.
- **Manual:** before recording the video, do a full review session in the Studio using only the keyboard.

---

## 21. Risks and mitigations

| Risk | Likelihood | Mitigation |
|---|---|---|
| The Nexus key is not accepted for direct `auto` calls | Medium | Spike S1 on day 0; OpenCode adapter as fallback; ask organizers |
| The Pro allowance pauses mid-demo | Medium | Budget, cache, code-only fallback; record the video from a cached run if needed; show the ledger from an earlier full run |
| Auto routes an image to a text-only model | High if images are sent | Text-first design; vision off by default |
| State explosion on real apps | High | Fingerprint collapsing, depth and per-surface caps, tests on two real apps on Sunday |
| Replay paths go stale in stateful apps | Medium | Reset the target between replays; mark stale paths; prefer short paths |
| Too many false positives | High | Verification step, low weights for noisy detectors, ignore file, verdict examples in triage |
| OpenCode behaviour differs from these notes | Medium | Use only the CLI; check `--help`; keep the adapter under 150 lines |
| Model returns malformed JSON | Medium | Schema validation, one repair retry, fallback |
| Scope creep on the UI | High | Three screens first (launch, live, review); everything else after M3 acceptance |
| Running against an app the user does not own | Low | Launch screen wording, README notice, localhost-first defaults, destructive actions off |

---

## 22. Future: Agent Gremlin and other targets

Not built for the submission. The core is shaped so these are additions, not rewrites.

### 22.1 How the abstraction carries over

| Concept | Web (v1) | MCP server | Chat agent |
|---|---|---|---|
| Target | A web app in Chromium | An MCP server over stdio or HTTP | An agent behind a chat endpoint |
| Surface | A screen | The tool list plus server state | The conversation so far |
| Action | Click, fill, select | Call a tool with generated arguments | Send a user message as a persona |
| Signals | Exceptions, failed requests, slow interactions | Errors, timeouts, schema violations, slow tools | Refusals, loops, wrong tool use, contradictions |
| Reproduction | A Playwright script | A script of tool calls | A conversation transcript to replay |
| Degradation | Heap and latency drift | Latency and error-rate drift over repeated calls | Quality drift over long conversations |

### 22.2 Agent Gremlin for MCP servers

- **Explore:** list tools; call each with valid arguments generated from its input schema.
- **Chaos:** boundary and malformed arguments: missing required fields, wrong types, empty strings, huge values, unexpected extra fields.
- **Detectors:** crashes and disconnects; error results on valid input; results that violate the declared output schema; slow tools; different results for identical calls where the tool claims to be read-only; descriptions that do not match observed behaviour (judged by the Brain).
- **Mission:** the Brain acts as an agent using the tools to complete a task, and the detectors watch for tools it misuses because their descriptions are unclear.
- **Report:** per-tool tags, with the same review flow.

### 22.3 Agent Gremlin for chat agents

- **Personas** replace chaos tactics: impatient, vague, contradictory, off-topic, adversarial, non-native speaker.
- **Detectors** are mostly rubric-based Brain judgments: did the agent answer the question, stay in scope, call the right tools, avoid inventing capabilities, recover after a correction.
- **Verification** means replaying the conversation several times and reporting how often the failure recurs.
- Human verdicts matter more here, because judgments are softer; the eval loop in section 14 carries over unchanged.

### 22.4 Other directions

- Attach to a running Chrome instead of launching one.
- Flutter and desktop targets through their accessibility trees.
- Optional vision checks when a vision-capable model can be guaranteed.
- A CI mode that fails a build on new confirmed findings and ignores previously reviewed ones.
- A bug-report reproducer mode: give Gremlin a written bug report and have it search for a path that reproduces it.
- Bring-your-own provider through the OpenAI-compatible adapter.

### 22.5 What to keep clean now so this stays possible

1. No Playwright imports outside `target-web`.
2. `Surface.payload` and `Action.payload` are the only places web-specific data lives.
3. Detectors register with the target, not the engine.
4. The Studio renders findings and the recorder from generic events; the stage component is the only web-specific view.

---

## 23. Submission checklist

- [ ] The repository was created during the build week; the first commit is dated on or after 14 Dec.
- [ ] README lists every library used and discloses prior work and generated components.
- [ ] No keys, `.env` files or `.gremlin/` folders are committed.
- [ ] A redacted Nexus usage screenshot is saved for the submission.
- [ ] The eval result (planted bugs found, run time, model calls) is in the README.
- [ ] Demo video, four parts in order:
  1. **The problem.** Solo developers ship without QA; agent-written code makes this worse.
  2. **The walkthrough.** What Gremlin is, the architecture in one diagram, and how it was built with OpenCode on Nexus Auto with open models only.
  3. **A working demo.** Release a gremlin on buggy-shop live; watch the recorder; open two findings; stamp verdicts; show the degradation curve for the leaking dialog; show an agent fixing a finding through MCP if that milestone landed.
  4. **The favourite feature line.** "My favorite feature about Fireworks Nexus is…", with the model ledger on screen as the example.
- [ ] Submitted on HackerSquad before Mon 21 Dec, 13:29 IST. Aim for Sunday night.

---

## 24. Open questions for Danish

These do not block the first two milestones. Defaults are stated so the builder can proceed.

1. **Design direction.** Section 16 proposes the light "hangar log" language. Default: build it as written.
2. **Operating system.** Default: assume Windows with Git Bash is possible and avoid anything that breaks there.
3. **Real apps for Sunday's check.** Which two apps that you own should Gremlin be run against? Default: two open-source demo apps run locally.
4. **Electron wrapper.** Default: not built; the Studio runs as a local web app.
5. **Ultra-fast.** If the booster is enabled, raise the default model budget and concurrency and re-record the ledger for the video.

---

## 25. Kickoff prompt for the coding agent

Paste this into OpenCode in an empty repository that contains this file.

```
You are building Gremlin, an exploratory tester for web apps. The full specification is in
GREMLIN_PRD.md in this repository. Read sections 0 to 7 completely before doing anything else,
then sections 8 to 21 as you reach each milestone.

Working rules:
1. Build in the milestone order in section 19. Start with the day 0 spikes in 19.1 and write
   the results to docs/spikes.md. Stop and show me the spike results before starting M1.
2. At the end of each milestone, run its acceptance checks, report the results, and commit.
3. Do not add features that are not in the PRD. If you think something is missing, ask.
4. Confirm library APIs and CLI flags against current documentation or --help before using
   them. Items marked VERIFY are untested assumptions.
5. Never print, log or commit an API key. Read it only from GREMLIN_LLM_API_KEY.
6. Keep all model calls inside packages/brain. Keep all Playwright code inside
   packages/target-web.
7. If something in the PRD is wrong or cannot work, stop, explain what you found, and propose
   a change. Record agreed changes in docs/decisions.md.
8. Create AGENTS.md containing these rules so later sessions follow them.

Begin with spike S1.
```

---

## 26. References

Check these for current behaviour; do not rely on memory of older versions.

- Buildathon: https://ultra-fast-buildathon.fireworks.ai/ (rules, submission guide, prize page)
- Nexus overview: https://docs.fireworks.ai/nexus
- Nexus Auto, model IDs and API access: https://docs.fireworks.ai/nexus/auto
- Nexus APIs and SDKs: https://docs.fireworks.ai/nexus/apis-and-sdks.md
- Nexus open models and plan limits: https://docs.fireworks.ai/nexus/open-models.md
- Nexus plans: https://docs.fireworks.ai/nexus/plans.md
- Nexus with OpenCode: https://docs.fireworks.ai/nexus/harnesses/opencode.md
- OpenCode CLI commands: https://opencode.ai/docs/cli/commands/
- OpenCode server API: https://opencode.ai/docs/server/
- OpenCode MCP servers: https://opencode.ai/docs/mcp-servers/
- Playwright: https://playwright.dev/docs/intro
- Model Context Protocol: https://modelcontextprotocol.io
- axe-core: https://github.com/dequelabs/axe-core
