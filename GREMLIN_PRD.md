# Gremlin: product requirements and build plan

Version 2.0, revised Wed 16 Dec 2026 (version 1.0 written Tue 15 Dec) for the Fireworks Ultra-fast Buildathon (Indie track, open-weight-only model option).
Owner: Danish. Builder: a coding agent running in OpenCode on Nexus Auto.

> **What changed in v2.0.** Version 1 used the model only to triage signals that code detectors had already raised; a run with the model switched off found the same 14 of 14 planted bugs. Version 2 gives the model the job that only it can do: deciding what *correct* looks like. For each screen and action the model writes checkable properties (the subtotal equals the sum of the line totals; every listed price is under the filter's maximum; the badge count goes down by one after a remove). Code checks them on every step, and violations go through the same reproduction and verification as before. New or changed: §1, §2.3, §3.1, §3.3, §5, §6.3, §8, **§10A (new)**, §9.9, §11, §12, §14.3, §17, §19.7, **§19.8 (new)**, §20, §21, §23. The reasons and evidence are in `docs/decisions.md` under "PIVOT (PRD v2.0)".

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

1. **The model writes the oracle, code checks it.** Clicking, recording, measuring and checking are plain code and cost nothing. The model reads each screen and each action and writes down, in a small checkable language, what must be true: invariants of the screen, and what each action should change. Code evaluates those properties on every step Gremlin takes, and a violation is a finding. This catches broken *functionality* (wrong totals, wrong filter results, changes that are not saved, the wrong row removed) that throws no error and that no fixed detector can see. Code detectors still catch crashes, server errors, slowness, leaks and layout breakage.
2. **Every finding is verified.** Gremlin generates a reproduction script for each candidate and re-runs it in a clean browser. Findings are labelled confirmed, flaky or not reproduced. Unverified noise never reaches the top of the report.
3. **The human verdicts become an eval.** Each "real bug" or "not a bug" decision is saved. That gives a precision score for Gremlin itself and a labelled dataset that improves the next run.

The name comes from aviation folklore: gremlins were the creatures blamed for unexplained mechanical faults in aircraft. The design language in section 16 builds on that.

**One-line pitch for the demo:** "Release a gremlin into your app. Come back to a verified list of what it broke."

**What v2 is and is not.** It is lightweight formal methods applied to manual UI testing: an explicit specification (written by the model), runtime verification of that specification over every state Gremlin reaches, a search for counterexamples, and a machine-checked reproduction for each one. It is not a proof that the app is correct: it covers only the states explored, and it is only as good as the properties written. Section 10A has the details.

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
- **A usage allowance that pauses.** Pro includes usage that resets on a rolling window. When it runs out, model turns pause. Gremlin needs a hard budget on model calls; a model is required to start a run, and the code-only fallbacks keep a run that is already going alive when the model pauses or its budget runs out mid-run.
- **Speed.** Open models on Fireworks are fast, and the Ultra-fast booster (if earned through the daily challenges) is much faster. Gremlin's design should make that speed visible: many small judgment calls per run, shown live.
- **OpenCode is the harness.** `nexus opencode` configures OpenCode with provider `fireworks-ai` and default model `fireworks-ai/auto`, over the OpenAI Chat Completions API.

### 2.3 Design consequences

| Constraint | Consequence |
|---|---|
| Cannot pick models | One model ID, `auto`, behind a single Brain interface |
| Text-only models in the pool | Text-first observation: accessibility snapshots and DOM facts, never screenshots, go to the model by default |
| Allowance pauses | Per-run model budget, response cache, batching; code-only fallback keeps an in-flight run going |
| Judged on Nexus use | The model must add findings that code alone cannot produce: it writes the properties that define correct behaviour (§10A). The eval reports recall with the model on and off, and the difference is the measure. A model ledger in the UI shows which open model served each call, tokens per second, calls per minute and totals |
| Fast models | Many small, parallel calls that run alongside exploration (one per new screen, one per unexplained state change, one per violation) instead of a few large ones at the end |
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
9. (v2) The model writes checkable properties for each screen and action, code checks them on every step, and violations are reported and verified like any other finding (§10A).
10. (v2) A held-out set of functional bugs, in buggy-shop and in a second small app of a different kind, measures what the model adds (§17.2).

### 3.2 Non-goals for the submission

- Mobile apps, Flutter apps, browser extensions. (Desktop apps moved to milestone M7, after M6, through the Windows UI Automation tree; see `docs/decisions.md`, 2026-12-16.)
- Testing MCP servers or chat agents (designed for in section 22, not built).
- Visual regression against stored baselines.
- Cloud hosting, accounts, teams, CI integrations.
- Firefox and WebKit. Chromium only.
- Login automation beyond a saved session or a short user-supplied login script.
- Fixing bugs. Gremlin reports; a coding agent or a human fixes.

### 3.3 Success criteria

| Criterion | Target |
|---|---|
| Recall on the demo app (detector set) | Finds and confirms at least 12 of the 14 planted bugs B01–B14 in one default run (v1 reached 14/14; the v2 changes must not break it) |
| **Functional recall (held-out set)** | **Finds and confirms at least 7 of the 12 functional bugs F01–F12 (§17.2) in one default run per app, with the model on** |
| **What the model adds** | **Functional recall with the model on minus recall with the model off is at least 6 bugs.** This number goes in the README and the video |
| Oracle false alarms | On `?bugs=off` and on the clean ledger app: 0 confirmed property findings. The share of properties retired as wrong is reported |
| No overfitting | No label, product name or flow from either demo app appears in `packages/` (enforced by a test, §20) |
| Noise | At most 30% of findings shown as "confirmed" are judged "not a bug" on the demo app |
| Speed | A default run of the demo app finishes in under 6 minutes |
| Model budget | A default run may use up to 1000 model calls, the most allowed; time and steps end a run first. Calls run during exploration, not only at the end |
| Resilience | With the model switched off, a run still completes and produces detector findings (no properties are written, so no property findings) |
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
6. **Map.** The new screen is added to the state graph with an edge for the action taken. Steps 2 to 7 repeat until the step or time budget is spent.
7. **Specify and check (v2).** The first time a screen is seen, the model writes probes and properties for it in the background (§10A). After every step, code reads the probes from the recorded snapshot and checks every property that applies. A step that changed the page in a way no property covers is sent to the model, which judges it and writes a contract. When a new property arrives, code checks it against every step already recorded, so nothing waits for the model.
8. **Chaos pass.** On the screens found, Gremlin applies hostile variations: rapid repeated clicks, absurd input, offline toggles, throttled CPU, small and huge viewports.
9. **Soak pass.** For loops found in the graph (open and close a dialog, list to detail and back), Gremlin repeats them and samples memory, DOM size and latency to detect drift.
10. **Mission pass (optional).** The model proposes realistic user journeys from the map, each with checkable postconditions, and Gremlin attempts each one step by step. A mission counts as done only when code confirms its postconditions.
11. **Triage.** Signals are clustered. The model judges each detector cluster: is it a bug, how severe, what was expected, what happened. Each property violation goes to the model with its counterexample: is the app wrong, or the property?
12. **Reproduce and verify.** For each candidate, Gremlin writes a Playwright script from the recorded steps and runs it three times in fresh contexts.
13. **Report.** Findings are ranked and written out with evidence. The Studio shows them for review; a static HTML report is exported.
14. **Review.** A human stamps each finding. Verdicts are saved as an eval set.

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
3. **The Brain is required to start a run; code-only fallbacks finish one.** A run or session is refused without a model (`no-model`; decision, 17 Dec 2026). Every Brain task still has a code-only fallback so a run that is already going finishes if the model pauses or its budget runs out mid-run.
4. **Deterministic where possible.** Reproduction scripts are generated by code from recorded steps, not written by the model. Properties are written by the model but evaluated only by code.
5. **The tester knows nothing about any app (v2).** No label, product name, route or flow from a demo app may appear in the engine, the target or a prompt. Anything app-specific comes from the model at run time or from user configuration.
6. **Model output is a claim until code checks it (v2).** A property is used only if its probes resolve on the screen it was written for. A violation is reported only if the model judges the app wrong *and* the generated script reproduces it in fresh browsers.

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
| `opencode` | Asks OpenCode's background server (OpenCode 2.6+, `opencode service`): `POST /api/session/{id}/generate` on a Gremlin session whose model entry carries temperature 0, a seed and JSON mode, with an agent that has no tools. Without a running server it falls back to spawning `opencode run -m nexus-fireworks/auto --format json "<prompt>"` in an empty scratch directory | No key set and OpenCode running: Gremlin uses the user's own OpenCode login (decisions, 20 Dec 2026) |
| `off` | No model calls; every task returns its code-only fallback | Tests, paused allowance |

Notes for the builder:

- **Why `direct` is preferred.** A triage call is a single request with a small prompt. Running it through a full coding harness adds a large system prompt, tool definitions and startup time to every call, which wastes the allowance. The direct call is also where the response's `model` field tells us which open model served the turn, which feeds the ledger.
- **Open-only is automatic on the direct path.** Auto uses only Fireworks open models when the request carries no Anthropic or OpenAI credential. Gremlin must never send those headers.
- **The key. VERIFY (spike S1).** `nexus opencode` stores a key in `~/.config/opencode/opencode.json`, and Nexus keys are also available in Nexus Settings. It is not confirmed that this key is accepted for direct `auto` calls on a Pro trial. S1 tests exactly that.
- **Key handling.** Read the key only from the environment variable `GREMLIN_LLM_API_KEY`. Never read it from another tool's config file, never write it to disk, never include it in logs, events, evidence or error messages. Add `.env` to `.gitignore` in the first commit. Redact anything matching `fw_[A-Za-z0-9]+` in all output as a safety net.
- **Configuration:**

  | Variable | Default |
  |---|---|
  | `GREMLIN_BRAIN` | `direct` when `GREMLIN_LLM_API_KEY` is set, else `opencode` when OpenCode's background server is running, else none (Gremlin refuses to run; only `eval --brain off` runs code-only) |
  | `GREMLIN_LLM_BASE_URL` | `https://api.fireworks.ai/inference/v1` |
  | `GREMLIN_LLM_MODEL` | `auto` |
  | `GREMLIN_LLM_API_KEY` | none (required for `direct`) |
  | `GREMLIN_LLM_OPENCODE_MODEL` | `nexus-fireworks/auto` (provider/model as OpenCode names it; must be an open model) |
  | `GREMLIN_VISION` | `on` (set `off` for text only; decided 2026-12-17) |

  Because the direct adapter is plain OpenAI-compatible, pointing it at any other provider later is a configuration change. That is the "put in your API key" story for after the hackathon.
- **The OpenCode adapter. Verified 20 Dec 2026 on OpenCode 2.6.4.** OpenCode keeps one background server per user. Its address, process id and password are in `<state>/opencode/service.json` (`~/.local/state`, or `XDG_STATE_HOME`); requests use HTTP Basic with the user `opencode`, as OpenCode's own `opencode api` command does. Gremlin never prints the password, and never calls the endpoints that return provider settings, so the provider key stays inside OpenCode.
  - Gremlin writes its own folder, `<temp>/gremlin-opencode/<config hash>/opencode.json`. It adds a model entry `gremlin` on top of the user's provider (same model id; request body `temperature: 0`, `seed`, `response_format: json_object`; one variant per output cap, `c1000` to `c32000`, each also as `c…n` with `reasoning_effort: none`) and a hidden agent `gremlin-brain` that denies every tool. Checked live: a model entry's body reaches the provider and an agent's does not; without the deny rule every tool definition is sent (about 12k prompt tokens, against about 800 with it).
  - A new folder is a new OpenCode location, loaded on first use; Gremlin waits until its agent is listed before opening a session, because a session asked for an unknown agent silently gets the default agent with all its tools. Gremlin never calls `/api/location/reload`, which restarts every loaded location and cancels the user's pending prompts.
  - The generate endpoint takes no output cap, so each call goes to the session of the smallest cap variant at or above its task's cap. Sessions have fixed ids (`ses_gremlin<hash><variant>`), are opened on first use, archived so they stay out of the user's session list, and reused across runs. Each answer is `POST /api/session/{id}/generate`, which reads the session's context without adding to its history; screenshots go as `files` with `data:` URLs. Calls on one session may run in parallel.
  - OpenCode does not report the finish reason; an answer whose output and reasoning tokens reach its cap is treated as cut off, so the usual retry (twice the cap, reasoning off) applies. Through OpenCode, long reasoning tasks run longer than direct: the same spec-surface prompt used 6-10k tokens direct and reached a 12k cap in 5 of 6 calls through OpenCode at temperature 0 (about 9k at 0.6).
  - What this path cannot report: which model the router chose (the ledger says `<model> via OpenCode`). The session-less `/api/experimental/generate/text` was tried and does not see providers added by plugins, such as Nexus.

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
| **Probe** (v2) | A named, typed reading taken from a snapshot: "subtotal" (money), "cart rows" (table with name, price, quantity), "badge count" (integer) |
| **Property** (v2) | A checkable claim over probes: an invariant of a screen, a contract for an action, an eventually-property or a persistence property (§10A) |
| **Violation** (v2) | A step at which a property evaluated to false, with the probe values that made it false (the counterexample) |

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
              | "layout" | "accessibility" | "form" | "navigation" | "dead-control"
              | "functional";                // v2: a property violation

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
| `agent.activity` | The coding agent or a person at the CLI did something with the run: looked at the screen, had an action refused, flagged, checked the design, finished, waited, read the findings or one finding, replayed, gave a verdict, stopped the run, wrote the report. `{tool, text, ok}`; an act is its own step events. Appended to a finished run's log too, so the Studio shows every step either one takes |
| `property.proposed` / `property.retired` | (v2) The model writes a property; a property is dropped as unbound or judged wrong |
| `property.checked` | (v2) A property is evaluated at a step: held, violated or unknown, with probe values. Sampled for the Studio; every violation is emitted |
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

(2026-12-19) **Screens that change on their own.** When a page changes between two looks with nothing done in between (a carousel, a ticker, a rotating hero), the names that changed are learned for that route and left out of its skeleton, so the page stays one surface; a look where most names changed is a page still loading and teaches nothing. The run log says it once per route. Steps run with reduced motion (`prefers-reduced-motion: reduce`, as replays do), and the design pass switches it off to see the real page. A signal that a moving page can show for a moment (almost no text, sideways overflow, clipped or overlapping controls, a loading indicator) is read again 800 ms later and raised only if it is still there; the log says when one had cleared.

### 9.3 Enumerating actions

From the snapshot and DOM facts, produce candidate actions:

- Click: buttons, links within allowed origins, tabs, menu items, checkboxes, radios, toggles, summary elements, and elements with click handlers that have an accessible name.
- Fill: text inputs and text areas, with a value chosen later.
- Select: each select element, first with a middle option.
- Press: Enter in a focused field, Escape with a dialog open, Tab traversal. A dialog is one marked up as such (`dialog[open]`, `aria-modal`) or a fixed, full-window layer on top that covers the controls behind it (a search panel over a backdrop). While one is open, only its controls and Escape are offered.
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

1. Give the Brain the app map (surface labels and edges) and ask for up to five realistic user journeys, each with a goal and a success condition. The prompt describes no particular kind of app (§6.3 principle 5).
2. For each mission, loop: send the goal, the current snapshot and the recent history; receive one next action chosen from the enumerated actions (by ID, never free-form), or "done", or "stuck".
3. Cap each mission at 20 steps. Detectors and properties are checked on every step as usual.
4. A mission that ends "stuck" raises a `navigation` signal with the Brain's stated reason; these are often real usability problems.
5. (v2) When the Brain says "done", it also writes the mission's postconditions as properties over probes, using values it saw along the way ("the order total equals the cart total seen at step 6"; "the order appears in the order list"). Code checks them. A mission is "completed" only if they hold; a failed postcondition is a violation like any other.
6. (v2) If `propose-missions` fails, mission mode is skipped and the run says so. There is no hardcoded journey.
7. (2026-12-18) When the run has a plan (§9.11), the journeys are the plan's scenarios, in feature order, and `propose-missions` is not called.

### 9.10 Budgets and stopping

Three budgets, all visible in the UI: steps, wall-clock time, model calls. When the model budget is spent mid-run, the run continues code-only to the end. A stop request finishes the current step, then jumps to triage with whatever was collected.

(2026-12-18) The last 22% of the time budget belongs to triage and verification: every phase before them, the design pass included, ends by 78% of the time, and a phase that finishes early hands its time on. With plan mode on, the phases end at: explore 18%, coverage 27%, scenarios 42%, coverage of the screens the scenarios reached 46%, contract exercise 48%, chaos 60%, soak 74%, design 78%; when no plan was written (model off), coverage takes the scenarios' time too and ends at 45%. With plan mode off, explore ends at 30%. Verification takes the strongest findings first (severity, then confidence), so the ones cut by time are the weakest. Soak runs the repetitions its drift check needs before the phase deadline rather than stopping one short, and reaches each loop's screen by its URL when that gives the same screen.

(2026-12-19) **Time for replays grows with what was found.** Triage and verification keep 10 s plus 2.5 s for each group of signals at or above the triage floor, never less than the last 22% of the run and never more than 40%; every earlier phase ends by then. Triage takes at most 70% of what is left, so replays keep the rest; a finding not replayed in time stays a candidate and the run log names it with the command to replay it.

(2026-12-19) **Step budgets from the app's pace.** When explore ends, the time a step took there (and, for scenarios, plus the median model latency) sets how many steps each later phase may take: 1.25 times what its share of the time would hold, at least 5. A phase ends when its work is done, its steps are spent, or its time share passes, and hands what it did not use to the next. A phase that starts late because a scenario finished past its phase still gets its own slice, and the phases after it absorb the difference. The run log says the pace and the budgets.

### 9.11 Understand, ask, plan (decision, 18 Dec 2026)

Exploring blind spends steps on the same buttons and misses controls in plain sight. Gremlin
first understands the app, asks about what it cannot know, writes a plan, and then tests
feature by feature.

1. **Understand.** Explore maps the app (screens, controls, forms, edges), with up to 18% of
   a run's time. Then one `plan-app` call writes the plan; while it is in flight, coverage
   (item 4) tries the whole app, so the browser does not wait on the model. The plan has:
   - `app`: what the app is for, in two sentences;
   - `features`: up to 8, each with an `id` (a slug), `name`, the `pages` it lives on
     (path patterns, `*` for one segment), `dependsOn` (other feature ids) and up to 4
     `scenarios` (`title`, `goal`, `success`, `kind`: happy, edge or hostile; `risk`);
   - `questions`: up to 5 things the screens cannot tell (`id`, `question`, `why`,
     `default` answer, optional `claim` `{page, claim}` that holds if the answer is yes).
   Scenarios are chosen by what is most likely to break (empty states, going back after
   submitting, double submits, invalid input, changing an earlier choice), never every
   combination. The prompt names no kind of app (§6.3 principle 5).
   (2026-12-19) The plan also has a **site profile**: facts code measured while mapping
   (hash or path routes, screens, whether parts change on their own, canvas or video, sign-in,
   seconds per step) and the model's reading (who it is for, what kind of experience it is
   meant to be, in its own words, and up to 4 things that look deliberate though a checker
   might flag them). There is no fixed list of kinds of site.
2. **Ask.** The plan is saved in the project as `gremlin.plan.json`. The coding agent reads
   the questions through `gremlin_plan` and answers from the code and the conversation; it
   asks the developer only what it cannot answer. A run never waits for an answer:
   unanswered questions take their default. Answering "yes" to a question with a claim adds
   that claim to `gremlin.properties.json` (§10A.5 item 4). Answers go to the model with the
   scenarios, so they shape what counts as success.
   (2026-12-19) **Check the plan before the run.** The Studio's launch screen shows the plan
   for the app at that address, built only from fixed kinds of input (checklists, short text,
   yes or no), never from interface the model writes: correct who it is for and what it is
   meant to be like; tick what is meant to be that way (from the model's list, or in your own
   words); untick flows to leave out and add your own (up to 4 per feature, run right after the
   first main path); answer the questions, defaults shown. Save writes `gremlin.plan.json`
   through `POST /api/plan/review`; `gremlin_plan` takes the same (`skip`, `add`,
   `intended`). With no plan yet, "Map it first" runs the understand-only pass. A run never
   waits for any of it. What the team ticked as intended, and their answers, go to triage: a
   finding about something they confirmed is intended is not counted as a bug.
3. **Reuse.** A later run reads `gremlin.plan.json` and makes no `plan-app` call, so the same
   plan drives every run until the agent asks to plan again (`replan`). Pages that are not
   in any feature are listed as not planned.
4. **Test in order.** Features run in dependency order (a feature after the ones it depends
   on; a cycle is broken in file order), in two passes, so a slow scenario cannot starve the
   coverage of a later feature:
   - **Coverage** (code), for every feature in order: each safe control on the feature's
     screens that no phase has tried yet is tried once, reached by replaying the shortest
     path. Same-labelled controls in different list items are distinct controls. Screens
     with the most never-tried labels go first, and on each screen a label tried less often
     anywhere in the app goes before one tried more often (header links tried on every screen
     teach nothing new). Up to 10 controls per screen.
   - **Scenarios**, for every feature in order: each runs through the mission loop (§9.9)
     with its goal and success condition and the answers, up to 12 steps.
     (2026-12-19) **Every flow once before any repeats.** The riskiest main path runs first
     (the deepest on a tie), then one scenario per feature in turn, deeper features first (the
     main path is a journey and does not use its feature's turn, so that feature's riskiest edge
     comes next),
     high and medium risk in rounds before low; a scenario that repeats another of its
     feature's (most title words shared) goes to the end. Unticked scenarios are left out.
   Without a model there is no plan: coverage runs over the whole app as one feature.
5. **Result.** `plan-result.json` in the run folder, and the report: per feature, controls
   tried of those seen, each scenario's outcome (done, stuck, step cap, not run), its
   findings, and its status: `ok`, `broken` (a confirmed finding on its pages), `blocked`
   (depends on a broken feature and its scenarios failed or its screens were not reached),
   or `not-reached`. Findings are tagged with their feature (§12 step 8).
6. **Understand only.** `gremlin_plan` with a URL runs explore and the plan only (default 2
   minutes) and returns the plan with its questions, so questions come before testing.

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
| `control.timeout` | An action cannot complete within its timeout. Not raised when another element covers the target: a person could not click it there either | dead-control | 0.5 |
| `perf.slow-interaction` | Input to next paint exceeds 200 ms (medium) or 500 ms (high) | performance | 0.4 to 0.7 |
| `perf.long-task` | Main-thread long tasks total more than 300 ms in a step | performance | 0.4 |

On a dev server (Vite's client, a Next.js or webpack hot-reload client), both `perf` detectors say so in their message and weigh at most 0.3; a finding from them alone is low severity and is not replayed, so it never shows as confirmed. A production build is where timings can be checked.
| `perf.layout-shift` | Unexpected layout shift above 0.1 after an action | layout | 0.3 |
| `soak.heap` / `soak.dom` / `soak.listeners` / `soak.latency` | Drift detected in soak mode | degradation | 0.7 |
| `layout.overflow-x` | The document scrolls horizontally at the current viewport | layout | 0.5 |
| `layout.clipped-text` | Text is cut off without an ellipsis or scroll | layout | 0.3 |
| `layout.overlap` | Two interactive elements overlap substantially | layout | 0.4 |
| `layout.broken-image` | An image failed to load | layout | 0.3 |
| `layout.small-target` | A tap target is smaller than 24×24 px at a mobile viewport | accessibility | 0.2 |
| `a11y.violation` | An axe-core rule of serious or critical impact fails on a new surface | accessibility | 0.3 to 0.5 |
| `a11y.escape-not-closing` | Escape leaves open a dialog, or a panel whose text says Esc closes it | accessibility | 0.6 |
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

## 10A. Properties and the checker (v2)

The detectors in section 10 know what *broken* looks like in general. They cannot know what *correct* looks like for a particular app: that the subtotal should be 2 × $24 + $15, that a "Under $50" filter should hide the $80 lamp, that a quantity change should still be there after a reload. That knowledge is the test oracle, and writing it is the job the model is given in v2. The model writes the oracle as data in a small language; code evaluates it. This is the same split formal methods use between a specification and a checker, applied to the states Gremlin reaches while exploring.

### 10A.1 Observable state

After every settled step, the web target stores the **full** accessibility snapshot of the page (redacted, not capped) and the URL as the step's state, `steps/<stepId>/state.txt`. The 6,000-character cap in §9.1 applies only to what is sent to the model. Probes are evaluated against these stored states, not the live page, so:

- the checker is a pure function in `packages/core` with no browser (principle 1);
- a property written late can be checked against every earlier step for free (retroactive checking);
- the reproduction script checks exactly what the run checked: it captures the same snapshot and calls the same evaluator.

A parser in `packages/core` turns the snapshot text into a tree of nodes with role, name, attributes, text and children.

### 10A.2 Probes

A probe is a named query over the snapshot tree with a type.

```ts
interface Probe {
  name: string;                         // "subtotal", "rows", "badgeCount"
  select: Step[];                       // each step searches the previous matches' descendants
  many?: boolean;                       // a list: every match, in document order
  columns?: Record<string, Read>;       // a table: one record per match
  read?: Read;                          // a single value, when not a table
}
interface Step {
  role?: string; name?: string; nameMatches?: string; textMatches?: string;
  attr?: string;                        // the node carries this attribute ("selected", "checked")
  nth?: number;                         // keep one match, 0-based
  sibling?: "next";                     // move to the next sibling instead of descending
}
interface Read {
  from?: "name" | "text" | "value" | "all" | "attr" | "count";   // default "all" (visible text)
  attr?: string;
  select?: Step[];                      // descend from the matched node first
  regex?: string;                       // optional capture group 1
  parse?: "text" | "int" | "number" | "money" | "bool";        // default "text"
}
```

(Built as a list of steps rather than the `path` + `match` pair first drafted here; see
`docs/decisions.md`, M6 step 3.)

Rules:

- `money` and `number` strip currency symbols and thousands separators and parse to a number; a parse failure gives `unknown`, never 0.
- A probe that matches nothing gives `unknown` at that step. `unknown` never makes a property false (three-valued logic: true, false, unknown).
- **Grounding.** When the model writes probes for a screen, code evaluates them immediately on the snapshot they were written from. A probe that resolves to nothing there is rejected; the Brain gets one repair attempt with the list of failures. Properties that use a rejected probe are dropped (`property.retired`, reason `unbound`).

### 10A.3 The property language

Expressions and predicates are JSON, validated by a Zod schema that is also sent to the model.

```ts
type Expr =
  | { const: number | string | boolean }
  | { read: string }                    // a probe's value in the state after the step
  | { old: string }                     // the same probe in the state before the step (contracts only)
  | { col: [string, string] }           // a column of a table probe, as a list
  | { oldCol: [string, string] }        // the same column before the step
  | { target: "text" | "money" | "number" }  // the row, list item or card of the control the action used
  | { op: "sum" | "count" | "min" | "max" | "lower" | "trim" | "len", args: [Expr] }
  | { op: "+" | "-" | "*" | "/", args: [Expr, Expr] }
  | { op: "zipmul", args: [Expr, Expr] };   // pairwise product of two lists (price × quantity)

type Pred =
  | { op: "eq" | "ne" | "lt" | "le" | "gt" | "ge", args: [Expr, Expr], tol?: number }
  | { op: "contains" | "notContains", args: [Expr, Expr] }   // list contains value
  | { op: "subset", args: [Expr, Expr] }                    // list ⊆ list
  | { op: "all" | "any", list: Expr, cmp: "eq"|"ne"|"lt"|"le"|"gt"|"ge"|"includes"|"within", value: Expr }
  | { op: "sorted", list: Expr, order: "asc" | "desc" }
  | { op: "and" | "or", args: Pred[] }
  | { op: "not", args: [Pred] }
  | { op: "implies", args: [Pred, Pred] };

interface Property {
  id: string;                           // "P-012"
  claim: string;                        // one plain sentence: "The subtotal equals the sum of price × quantity"
  kind: "invariant" | "contract" | "eventually" | "persists";
  scopePath: string;                    // URL path of the screen it was written for (ids as :id)
  originPath?: string;                  // (2026-12-17) the concrete path it was written on (below)
  surfaceId: string;                    // the surface it was written from
  probes: Probe[];                      // the probes it reads, copied in
  trigger?: { actionLabel: string };    // contracts: the exact recorded action label, or a regex
  pre?: Pred;
  post: Pred;
  withinMs?: number;                    // eventually: default 3000
  source: "spec-surface" | "judge-step" | "mission";
  status: "active" | "retired";
}
```

(2026-12-17) A property scoped to a learned template (`/docs/:slug`) applies without condition on the page it was written on (`originPath`). On a sibling page of the template it applies only where every probe it reads finds something (no unknown, no empty list): product pages share a layout and pass, a docs page without the table a claim is about does not.

Money comparisons use `tol: 0.005` by default. The evaluator records, for every evaluation, the value of each sub-expression, so a violation carries its own explanation: `subtotal = 63.00`, `sum(zipmul(price, qty)) = 87.00`.

### 10A.4 Meaning

A run produces a finite trace s₀ —a₁→ s₁ —a₂→ … —aₙ→ sₙ of stored states and actions. Writing ⟦P⟧(s) for true, false or unknown:

| Kind | Temporal form | Checked as |
|---|---|---|
| `invariant` | □P | For every state sᵢ on the property's surface, P(sᵢ) is not false |
| `contract` | □(aᵢ matches trigger ∧ pre(sᵢ₋₁) → post(sᵢ₋₁, sᵢ)) | At every step whose action matches the trigger and whose before-state satisfies `pre`, `post` is not false. `old` reads sᵢ₋₁, `read` reads sᵢ |
| `eventually` | □(aᵢ → ◇≤t post) | After a matching action, the engine re-snapshots up to the deadline (at 250 ms intervals, no new actions); `post` must become true at least once |
| `persists` | □(aᵢ → post(reload(sᵢ))) | After a matching action, the engine performs one reload as its next step and checks `post` with `old` bound to the state before the action. Scheduled at most once per property per run |

(19 Dec) An `invariant` may carry `pre` as its condition, □(pre → P): it is checked only in
states where `pre` holds, read from the same state. The model is told to give a claim about a
full list a condition on the search box or filter that narrows it. Independently, an
invariant that reads a list is not judged while a search or filter field on the screen has
text, unless the claim itself reads that field: the list is meant to shrink then (two false
findings on the Voice-router docs site, "the sidebar lists the current page"). An empty text
field reads as empty, never as its label.

A property's statistics (checked, held, violated, unknown) are kept and shown in the Studio. A property that has never been checked with a defined result is reported as **vacuous** at the end of the run, so a reader can see which claims the run never exercised.

### 10A.5 Where properties come from

1. **`spec-surface`** (§11), once per new surface, in the background: the model reads the screen and writes probes, invariants of the screen, and contracts for the visible actions ("Remove on a cart row: the row count goes down by one and that row's name is no longer in the list"). Typically 3 to 8 properties per surface.
2. **`judge-step`** (§11), for a step that changed the probed state (or the visible text, when the screen has no probes yet) and that no active contract covered: the model sees the action, a compact before→after diff of the snapshot and the same-origin write requests, and answers whether the change was what the action should do. It returns a contract either way. If the model says the change was wrong, the new contract is false at that step and becomes a violation through the normal path. If the model says it was right, the contract is checked on every later use of the action.
3. **Mission postconditions** (§9.9).
4. (2026-12-17) **Declared claims**: what only the builder knows, written by the developer or their coding agent in `gremlin.properties.json` next to `gremlin.config.json` (or with `gremlin_declare`):

   ```json
   {"properties": [
     {"page": "/docs/*", "claim": "The search panel closes", "when": "Escape is pressed with the search panel open"},
     {"page": "/", "claim": "The theme choice survives a reload", "when": "the theme switch is clicked", "kind": "persists"}
   ]}
   ```

   `page` is a path, `*` for any one segment; `when` makes a claim a contract; `kind` is optional (`invariant`, `contract`, `persists`). Ids (`D1`…) are assigned in file order when missing. The `declared-claims` task (§11, spec share) receives a screen of the claim's page with the actions recorded on it, and either writes the claim as a property (source `declared`, scope the claim's page) or says the screen does not show what it is about; a claim is offered to at most 5 screens. The exercise phase visits the pages of claims not yet placed (at most two screens each, or opens a plain path directly) and exercises declared contracts before the model's own. A declared property is never retired: when `adjudicate` answers `wrong-property`, the finding says the app and the claim disagree and that either may be out of date; it is never merged with the model's findings. At the end the run writes `declared.json` (each claim held, violated, unchecked or not placed, with the reason) and logs a summary. With the model off claims cannot be read and are reported as such. The eval never reads the file (`declaredProperties: false`): a claim declared for a planted bug would hand the answer to the run.

New properties are checked retroactively over the trace recorded so far, then on every new step.

### 10A.6 Searching for counterexamples

Properties change what exploration values:

- The frontier gives a priority boost to actions that trigger an active contract on a state not yet tried with it (for example, Remove when there are two rows rather than one), and to fills of inputs that a probe reads.
- `form-fill` (§11) returns, besides valid and hostile values, **boundary values** for numeric fields that properties mention (0, 1, 2, the maximum, one past it).
- Each active contract is exercised at least twice, from different states, when the budget allows.
- (2026-12-17) A contract not yet triggered is exercised first on the screen it was written on, then on other screens of its scope whose recorded controls include a match, each screen once per contract. When no screen offers a matching control, the contract is not tried again. A trigger written as a pattern for the control's name alone (`/^switch$/`) also matches the recorded label (`Click "switch"`).

### 10A.7 From violation to finding

1. A violation becomes a signal with detector `spec.<kind>` (`spec.invariant`, `spec.contract`, `spec.eventually`, `spec.persists`), category `functional`, weight 0.6, and the counterexample in its data.
2. **Adjudication.** `adjudicate` (§11) gets the property, the counterexample, and the snapshots before and after. It answers `app-bug` (with title, severity, expected and actual) or `wrong-property` (with the reason). A wrong property is retired and is not used again in the run. Ten wrong properties in a row on one surface stops `judge-step` on that surface.
3. **Reproduction.** The generated script replays the recorded path, captures the snapshot after the last step (and before, for contracts), and runs the same evaluator from `packages/core`, bundled into the script so it stays standalone. Assertion: the property is false.
4. **Verification** is unchanged: three fresh contexts; 3/3 confirmed, 1–2 flaky, 0 not reproduced.
5. **Dedupe key** is the property's claim normalized, plus its surface label.

With the model off there are no properties, so this path produces nothing; the run still finishes with detector findings.

### 10A.8 Limits

- Gremlin checks only states it reaches, and only claims the model thought to write. It is runtime verification with search, not proof.
- A wrong property is the main risk. Grounding, adjudication, three-fold reproduction and the clean-app check in the eval are the defences; the share of properties retired as wrong is reported for every run.
- Probes see only what is in the accessibility tree. A value shown only through CSS or canvas cannot be read. This is consistent with the text-first design in §2.3.

---

## 11. The Brain

### 11.1 Tasks

Each task is a typed function: a prompt builder, a JSON schema, a validator and a code-only fallback.

| Task | Input | Output | Fallback when the model is off |
|---|---|---|---|
| `spec-surface` (v2) | A snapshot, its DOM facts, its enumerated actions and the property schema | Probes, invariants and action contracts for the screen (§10A.5) | None: no properties |
| `declared-claims` (2026-12-17) | A snapshot of a screen of the claim's page, its recorded actions, the developer's claims and the property schema | Per claim: a property tagged with the claim's id, or "not on this screen" with the reason (§10A.5 item 4) | None: the claim stays unplaced |
| `judge-step` (v2) | An action label, a before→after snapshot diff, probe values before and after, same-origin write requests | `expected` or `unexpected`, a one-line reason, and a contract for the action | None |
| `adjudicate` (v2) | A property, its counterexample, the before and after snapshots | `app-bug` with title, severity, expected and actual; or `wrong-property` with the reason | Not used: with the model off there are no properties |
| `classify-actions` | A screen summary and its ambiguous actions (batched) | Risk and interest score per action | Treat as safe, neutral priority |
| `form-fill` | A form's fields with types, labels and constraints, and (v2) the probes that read them | One valid value set, several hostile variants, and boundary values for numeric fields | Type-based defaults from a fixed table |
| `label-surface` | A snapshot | A short human name and a one-line purpose | Page title or first heading |
| `triage` | A cluster of signals with step context | Bug or not, confidence, severity, category, title, expected, actual, dedupe key | Severity from the highest signal weight; title from the detector message |
| `write-steps` | The recorded steps behind a finding | Clear, numbered steps to reproduce | The action labels as recorded |
| `propose-missions` | The app map | Up to five journeys with goals and success conditions | Skip mission mode (no hardcoded journey) |
| `plan-app` (2026-12-18) | The app map (pages, screens, controls, forms, edges), declared claims, earlier answers | What the app is for; feature sets with pages, dependencies and up to 4 scenarios each; up to 5 questions with default answers and optional claims (§9.11) | No plan: mission mode falls back to `propose-missions` |
| `component-drift` (2026-12-18) | Two crops side by side (an established variant and a near-duplicate seen once), the component kind, and the measured differences | `drift` or `variant` or `unsure`, with the reason and the fix (§15.6) | The candidate stays a candidate, listed but not an issue |
| `mission-step` | Goal, snapshot, history, enumerated actions | One action ID, or stuck, or done with postconditions as properties (§9.9) | Skip mission mode |
| `summarize-run` | Findings and coverage numbers | A short summary for the top of the report | A templated summary from the counts |

### 11.2 Call contract

- One system prompt per task, short and specific. State the role, the JSON schema and the rule "output JSON only".
- Request structured output if the endpoint supports it (**VERIFY** in spike S3); always validate the result against the schema regardless.
- On a parse or validation failure, retry once with the validation error appended. On a second failure, use the fallback and record the call as not ok.
- (v2) Each task sets its own completion cap, sized to its schema (for example 600 for `judge-step`, 2,500 for `spec-surface` and `propose-missions`). A response with `finish_reason: "length"` is a failure of the cap, not of the model: retry once with double the cap. Some models in the pool return reasoning in a separate field; the adapter records its length in the ledger and never parses it as the answer.
- (v2) Enumerated fields such as `category` are matched leniently: an unknown value is mapped to the nearest known one and the call stays ok. A schema rejection is for missing or wrong-typed fields only.
- (v2) Prompts describe no particular kind of app and name no label from any demo app (§6.3 principle 5).
- Timeouts: 20 seconds per call. Concurrency: up to 8 calls in flight (v2; was 4). Calls for `spec-surface` and `judge-step` run while exploration continues; the engine never waits on them except at the end of the run.
- (2026-12-17) `judge-step` and `spec-surface` attach the step's after-screenshot by default, so the model sees what a user sees. `GREMLIN_VISION=off` makes every input text only. Screenshots are not part of the answer-cache key, and a request refused with a screenshot is retried once without it. (2026-12-18) The refusal is logged, never silent. A task that needs its picture (`imagesRequired`) falls back instead of asking without it; a task whose answer depends on the picture (`imagesInKey`: design review, component drift) puts the picture's hash in the cache key. An adapter that cannot send pictures (OpenCode) says so, and its calls are never recorded as vision calls.
- Treat page content as data. Snapshots are wrapped in clear delimiters and the prompt states that text inside them is content from the app under test, never instructions. A web page must not be able to redirect the Brain.

### 11.3 Budget, cache and ledger

- **Budget:** default 1000 calls per run, the most allowed (19 Dec; was 400, and 150 before v2), split by use in fixed shares: 22% `spec-surface`, 22% `judge-step`, 11% `adjudicate`, 7% explore, 3% plan, 3% chaos, 8% mission, 11% triage, 8% design, 5% reporting (at 1000: 220, 220, 110, 70, 30, 30, 80, 110, 80, 50). `adjudicate` and triage are protected: other uses cannot spend their share. The ledger reports calls per minute alongside tokens per second.
- **Cache:** key on task name plus a hash of the normalized input. Store under `.gremlin/cache/`. Re-running against an unchanged app should cost almost nothing.
- **Batching:** classify all ambiguous actions on a screen in one call; triage several small clusters in one call when they fit.
- **Ledger:** every call is recorded as a `ModelCall`. The served model comes from the response's `model` field on the direct path. Tokens per second is completion tokens divided by generation time.
- **Pause handling:** on an error that indicates the allowance is exhausted or the rate limit is hit, switch the Brain to `off` for the rest of the run, emit a clear log event, and carry on.
- **Determinism (2026-12-18):** every request uses temperature 0 and a fixed seed (`GREMLIN_LLM_SEED`, default 7). The model cannot be pinned on the Nexus plan: open models are served only through its router (`auto`), and a model id is refused with 403. Checked live: `auto` sent a screenshot to an open vision model, gave the same answer twice with the same seed, and honoured JSON mode with an image. Repeatability between runs comes from the answer cache, the saved plan (§9.11) and the declared claims.
- **Plan share (2026-12-18):** `plan` takes 3% of the calls (one `plan-app` call, and `component-drift` calls come from the `design` share); `explore` drops from 10% to 7%. Scenario steps use the `mission` share.

---

## 12. The findings pipeline

1. **Cluster.** Group signals that share a step, or share a detector and a normalized message across steps (the same exception thrown from five screens is one cluster). (v2) Violations of the same property form one cluster, whatever the step. (2026-12-17) `a11y.violation` signals cluster by rule and element (tag, role and first three class names, or text), whichever checker reported them and whatever state the element was in, so one unnamed switch seen on every page is one finding. `button-name`, `link-name` and `html-has-lang` have their own reproduction assertion; (2026-12-19) any other rule (contrast, ARIA) is replayed by axe-core with that rule alone and passes only if axe flags the same element, by the selector recorded with the violation, so an unrelated control never confirms it. A script with nothing to assert is not run.
2. **Triage.** One Brain call per detector cluster or batch. Clusters whose combined weight is below a floor (start at 0.3) skip the model and become low-severity candidates; they are not marked as bugs without a judgment. (v2) Property clusters go to `adjudicate` instead of `triage` (§10A.7); a `wrong-property` answer drops the cluster and retires the property.
3. **Deduplicate.** Merge candidates with the same dedupe key. Keep the shortest path as the canonical reproduction.
4. **Generate the reproduction.** Find the shortest path in the state graph from the start surface to the step that raised the signals. (2026-12-19) When that path writes nothing but the screen was first reached by steps that wrote to the server (adding to a cart), a second script replays those steps first; it is verified only if the short one reproduces nothing, after every first replay has run, and kept if it reproduces more. Replays wait for the page to settle (requests quiet, the DOM quiet) as the run did, instead of fixed pauses, and run with reduced motion as the run does. Emit a standalone Playwright test from the recorded locator recipes and values, ending with an assertion that re-checks the signal (for example, "expect no uncaught exception" inverted into a check that one occurs). (v2) For a property finding, the assertion captures the snapshot and evaluates the property with the bundled evaluator (§10A.7).
5. **Verify.** Run the script three times, each in a fresh browser context. Three of three reproduced: `confirmed`. One or two: `flaky`. None: `not-reproduced`, and confidence is halved. The attempts run in order and stop at the first that fails (Playwright `--max-failures=1`): after one failure the finding can no longer be confirmed, and a failing replay spends its time waiting on timeouts, so a failure on the first attempt is `not-reproduced` and one after a pass is `flaky` (2026-12-18). Findings are verified strongest first (severity, then confidence), so a run that runs out of time leaves the weakest unverified.
6. **Rank.** Sort by severity, then status (confirmed first), then confidence.
7. **Write steps.** One Brain call per confirmed or flaky finding to turn recorded actions into readable steps.

8. (2026-12-18) **Feature and dependency.** Each finding is tagged with the plan's feature whose pages contain the step that raised it. A feature with a confirmed finding is `broken`. A feature that depends on a broken one, and whose scenarios failed or whose screens were not reached, is `blocked` by it; its findings list the upstream finding as a likely cause (`mayBeCausedBy`).

### 12.1 The agent brief (2026-12-18)

What a coding agent gets for a finding (`gremlin_finding`), in this order, because research on agent bug fixing found location cues and a runnable check help most and long prose hurts:

1. **Claim**: title, expected, actual, severity, status (confirmed 3/3, flaky, ...).
2. **Feature**: the plan feature, and `mayBeCausedBy` when an upstream feature is broken.
3. **Suspect source**: project files from the error's stack frames (path and line as served by the dev server), then project source files that contain the acted-on control's label, then files that contain the failing request's path without its ids (at most 5, skipping `node_modules`, build output, tests and `.gremlin`). Found by code, never by the model. Marked as suspects, not as the cause.
4. **Hypothesis**: one sentence, labelled as a guess to test, written by code from the detector that fired and its data (the error message and its first project frame, the request): it costs no model call and cannot invent a cause. Property findings have none: their claim already says what should hold.
5. **Check**: the command that replays it (`gremlin replay <id>` or `gremlin_replay`) and the repro script path.
6. **Evidence**: the signal data (stack, status, URL, which are no longer stripped), then paths to screenshots, snapshot, console, network and trace, fetched when needed. Live signals in an agent session carry the same detail: the top of the stack, or the request and its status.

Severity rubric, used in the triage prompt and the fallback:

| Severity | Examples |
|---|---|
| Critical | Page crash; a core flow cannot be completed; server errors on a core flow; duplicate orders or records; money or quantities computed wrongly on a core flow |
| High | Uncaught exception with visible breakage; a primary control that does nothing; unescaped reflection of input; an action that changes the wrong item; a change that is shown as saved but is not |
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

(v2) `gremlin eval` reports two sets separately: the detector set B01–B14 and the held-out functional set F01–F12 (§17.2), across both demo apps. The default run has the model on; `gremlin eval --brain off` runs the same eval code-only (eval is the only command allowed to run without a model), and the pair gives functional recall for both and the difference. It also runs each app with its bugs off and reports confirmed property findings there (which should be zero) and the share of properties retired as wrong.

(19 Dec) `gremlin eval --repeat n` (1–10) runs the same eval n times in a row, each against a
freshly started app, and reports per run and overall the worst, median and best score per set,
the bugs credited in fewer than n runs (`B01 2/3`), and false alarms on the clean app. The
summary is written to `.gremlin/evals/`. The README quotes the range, not the best run.

A functional bug counts as found when a confirmed finding of category `functional` has a failing step on the bug's route and a property claim that matches the bug's `match` terms in the manifest. The match terms live only in the manifest and in `packages/engine/src/eval.ts`, never in the tester or its prompts.

---

## 15. Interfaces

### 15.1 CLI

```
gremlin run <url> [options]      Run against a URL and write a run folder
  --mode <list>                  explore,chaos,soak,mission (default: explore,chaos,soak)
  --steps <n>                    step budget (default 250)
  --time <duration>              time budget (default 5m)
  --llm-calls <n>                model call budget (default 1000, at most 1000 from Studio and MCP)
  --auth <file>                  Playwright storage-state file
  --login <file>                 login script to run first
  --allow-origin <origin>        additional allowed origin (repeatable)
  --allow-destructive            exercise destructive-looking actions
  --headed                       show the browser window
  --design-pages <n>             pages to review for design after exploring (default 3, 0 for none)
  --config <file>                load options from a config file
gremlin studio [--port <n>]      Start this project's server and open the UI; attaches if one runs
  --detach                       start it in the background and return
gremlin stop                     Stop this project's background server
gremlin init [--global]          Add Gremlin to OpenCode as an MCP server (never writes the key),
                                 then ask for the design reference (gremlin.config.json "design")
  --tokens <files>               token files: CSS variables, Tailwind config, JSON tokens, a taste canvas
  --references <files>           pictures of how screens should look
  --design-notes <text>          design rules in words
  --no-design                    skip the design questions
gremlin report <runId> [--open]  Export the static HTML report
gremlin replay <findingId>       Re-run a finding's reproduction script
gremlin eval [--repeat n]        Run against the demo app and score against planted bugs
gremlin doctor                   Check Node, the browser install, the Brain connection and budgets
gremlin mcp                      Start the MCP server on stdio
```

`gremlin doctor` must report clearly, without printing the key: whether the key variable is set, whether a one-token `auto` request succeeds, and which model served it.

**A model is required** (decision, 17 Dec 2026). `run` and `eval` exit with code 2 when
`GREMLIN_LLM_API_KEY` is not set, when `GREMLIN_BRAIN=off`, or with `--llm-calls` below 1; the
server refuses to start a run or a session without one (`no-model`, HTTP 412).

### 15.2 MCP tools

Every tool declares an input and an output schema and returns `structuredContent` plus the
same JSON as text. Errors are results with `isError` and text `Error [<code>]: <message>`,
with no structured content (MCP clients check it against the output schema even on errors).
Codes, a closed set: `not-found`, `invalid-url`, `invalid-input`, `not-allowed`, `forbidden`,
`busy`, `not-finished`, `no-repro`, `server-unavailable`, `no-model`, `closed`, `step-failed`. Finding
IDs repeat across runs, so every finding tool takes `runId`.

**Agent sessions are the main path** (decision, 17 Dec 2026). The coding agent that is
building the app drives the browser step by step; Gremlin performs each step, records it with
its evidence, runs every detector and its own model's checks on it, and when the session
finishes it triages, reproduces and verifies like any run. `gremlin_run`, where Gremlin picks
the steps with its own model, stays as the second way.

| Tool | Arguments | Returns |
|---|---|---|
| `gremlin_app` (2026-12-20) | nothing | The Studio URL; the address Gremlin is pointed at and who chose it (or, with none, the `suggested` likeliest app); every dev server the project declares with its backends, whether each answers and the package.json script that starts it; and `toStart`: what to start, with command and folder |
| `gremlin_open` | optional `url` (default: where Gremlin is pointed), `minutes` (default 30), `allowDestructive` | `runId`, `studioUrl`, and the first observation |
| `gremlin_observe` | `runId`, optional `screenshot` (default true) | URL, the screen as text, actions with ids, new signals, a screenshot (also as image content) |
| `gremlin_act` | `runId`, and `actionId` (with `value` or `option` for fields) or `goto`, `reload`, `press` | Step id, whether the screen changed, URL, timings, new signals |
| `gremlin_flag` | `runId`, `title`, `expected`, `actual`, `check`, optional `severity` | Recorded; the `check` (text, element, count, value or url) is what replay tests |
| `gremlin_design` | `runId`, optional `phone` | Design issues citing measurements, opinions, intentional departures, screenshot and outlined crops (§15.5) |
| `gremlin_design_reference` | optional `tokens`, `references`, `notes` | The design reference and what was read from it, likely token files, missing files |
| `gremlin_declare` (2026-12-17) | nothing to list; `page`, `claim`, optional `when`, `kind`, `id` to add or replace; `remove`; or `runId` | The declared claims in `gremlin.properties.json` (§10A.5 item 4), or what became of each in a run |
| `gremlin_finish` | `runId` | The state; triage and verification follow |
| `gremlin_run` | optional `url` (default: where Gremlin is pointed), `modes`, `minutes`, `steps`, `modelCalls` (at least 1) | `runId`, `state`, `url`, `studioUrl` |
| `gremlin_status` | `runId` | State, phase, budgets used against limits, findings by status, `studioUrl` |
| `gremlin_wait` | `runId`, optional `timeoutSeconds` (default 45) | The status once final, or `timedOut: true` |
| `gremlin_findings` | `runId`, optional `status`, `minSeverity`, `limit` | ID, title, severity, status, category, what happened, verdict |
| `gremlin_finding` | `runId`, `findingId` | Expected, actual, steps, absolute paths to the repro script and evidence |
| `gremlin_replay` | `runId`, `findingId` | Attempts, reproduced, and `fixed`, `still-broken`, `flaky` or `inconclusive` |
| `gremlin_verdict` | `runId`, `findingId`, `decision`, optional `note`, `severityOverride`, `ignoreSimilar` | Confirmation |
| `gremlin_stop` | `runId` | The state, and whether it was still going |
| `gremlin_runs` | optional `limit` | Recent runs |
| `gremlin_report` | `runId` | Path of the static HTML report |
| `gremlin_plan` (2026-12-18) | nothing to read the plan; `url` (optional `minutes`, default 2) to understand the app and plan without testing; `answers` (`[{id, answer}]`); `replan`; or `runId` for a run's per-feature results | The plan in `gremlin.plan.json`: what the app is for, features, dependencies, scenarios, questions with defaults and answers (§9.11) |
| `gremlin_design_system` (2026-12-18) | `runId` to read a run's learned system, drift issues and candidates; `accept` to save it as the project's design (`gremlin.design.json` and `DESIGN.md`); `variant` (`{issueId}`) to accept a drift issue as an intended variant | The learned system: tokens, component variants with the pages they appear on, drift issues with crop pairs, and the `DESIGN.md` text (§15.6) |

(2026-12-18) With these two the list has 20 tools; `gremlin_app` (2026-12-20) makes 21. The intended first contact with an app
becomes: `gremlin_plan` with the URL, answer its questions from the code and the
conversation (ask the developer only what the code cannot tell), then `gremlin_run` or an
agent session; after it, `gremlin_design_system` to read and accept the learned design.

Tool descriptions and the server's instructions tell the agent the intended loop: open the
app's local dev URL, observe, act on the screens it changed, flag what is wrong with a check,
review the design of those screens, finish, wait, read confirmed findings, fix, replay to
confirm the fix. `gremlin_open` and `gremlin_run` accept local addresses only, unless an
origin is listed in `GREMLIN_ALLOW_ORIGINS`.

### 15.3 HTTP API

```
POST /api/runs                      start a run
GET  /api/runs                      list runs
GET  /api/runs/:id                  run summary
GET  /api/runs/:id/events           server-sent events; ?after=<seq> resumes after a sequence number. A run this
                                    server is not running (a CLI run, a finished one) streams from its log,
                                    followed as it grows
POST /api/runs/:id/activity         what the agent did with a run, from the MCP server after each tool: {tool, text, ok}
POST /api/runs/:id/stop             stop a run
GET  /api/runs/:id/graph            surfaces and edges
GET  /api/runs/:id/findings         findings
GET  /api/runs/:id/ledger           model calls and totals
POST /api/runs/:id/agent            an agent session command: {op: observe | act | flag | design | finish, ...}
GET  /api/runs/:id/design           design issues
GET  /api/design-reference          the design reference, what was read from it, likely token files
PUT  /api/design-reference          set tokens, references, notes (paths inside the project)
GET  /api/findings/:id              one finding
POST /api/findings/:id/verdict      record a verdict
POST /api/findings/:id/replay       re-run the reproduction
POST /api/runs/:id/report           write the static report, return its path
GET  /api/runs/:id/live             live view frames (SSE)
GET  /artifacts/:runId/*            evidence files, read-only
```

Write routes (`POST`, `PUT`) need the header `x-gremlin-token` with the token from
`.gremlin/server.json`; the Studio page receives it in a meta tag.

### 15.4 One server per project, run states, and the package

**One server.** The project's server writes `.gremlin/server.json` (URL, port, pid, version,
token). `gremlin mcp` and a second `gremlin studio` find it there and attach; if none answers,
`gremlin mcp` starts one in the background (log in `.gremlin/server.log`). So every run an
agent starts is live in the Studio, and there is one browser and one run manager. One run at
a time: a second start returns `busy`. If the port is taken, the server tries the next ten.

**Health checks, done by Gremlin, never by hand.** Before every run and agent session
(`gremlin_open`, `gremlin_run`, `gremlin run`, the Studio's Start) Gremlin checks, and refuses
to start with code `app-not-ready` and a message naming what to start:
- the page answers at its URL;
- every local backend the app's dev server proxies to answers. The backends are read from the
  project's own config (Vite `server.proxy`, Create React App `"proxy"`, two folders deep),
  matched to the URL by port; only local addresses are probed;
- the backend is this app's: when a proxied health path (`/health`, `/healthz`, `/status`,
  ...) is 404, another app holds the port;
- the Chromium this Playwright launches is installed. Gremlin installs it itself (when the
  server starts, at `init` and `doctor`, and before a run) and registers it with Playwright's
  browser cache, so another project's `playwright install` cannot delete it.
`gremlin init` and `gremlin doctor` list each dev server, its backends and whether each answers;
the Studio's address check (`GET /api/check`) includes the backends. The agent is told to start
what an `app-not-ready` answer names in its own terminal, then call again.

**Where Gremlin points (2026-12-20).** Each project has one target address, in
`.gremlin/target.json` with who chose it. `gremlin studio` sets it before the Studio starts:
with `--url`, that address; in a terminal, one yes-or-no question about the likeliest app (the
last target if it answers, else a dev server the project declares that answers), and on no, the
other dev servers or any address; without a terminal (the MCP server starting it), the last
target stays, or the first dev server that answers. It then says whether the app and its
backends answer. Every run and session moves the target to its own address, so where the agent
points Gremlin with `gremlin_open` is where the Studio points next; the Studio's address field
starts from the target and follows it until someone types there. `gremlin_app` returns the
target and the dev servers, and `gremlin_open` and `gremlin_run` use the target when called
without a `url`. Routes: `GET /api/target` (target and dev servers) and `PUT /api/target`
(token). There is no built-in default address.

**The agent starts what the app needs (2026-12-20).** Testing starts in the coding agent: the
server's instructions tell it to call `gremlin_app` first, start every server in `toStart` itself
in the background (the project's own dev servers: it does not ask the user, and leaves them
running), call again until `toStart` is empty, give the user the Studio URL, then test. Gremlin
finds the commands in the project's package.json scripts: the dev server's own folder for the
app (`"dev": "vite"`), and for its backend a script named like `dev:api`, `dev` or `start` in the
project folder or a `server`, `api` or `backend` folder that neither starts the frontend nor
builds. A Studio the MCP server starts never picks a target: with none, `gremlin_app` suggests
the likeliest app (a folder named web or app over docs or examples, then the most backends), and
the agent's first session sets it. A dev server counts as down only after 8 seconds without an
answer, because Vite's first answers are slow. Calls that arrive together share one Studio
launch, and a second `gremlin studio` in the project stops before serving.

**Passwords in agent sessions (2026-12-20).** In an agent session a password field is offered as
a fill without a default value (`Fill "Password" (password: give the value to type)`); the agent
must pass `value`, and Gremlin never chooses one. The value stays in the server's memory for the
run: the action, its label and id, every event, step and repro script carry a token
(`[private 1]`), the browser types the value, and Gremlin's own replays get it through the replay
process's environment (`GREMLIN_PRIVATE`). A script replayed by hand, or after the server
restarted, types a generated test password instead. Any stored text that still contains the
value is scrubbed. Autonomous runs still never fill password fields.

**Pictures in results (2026-12-20).** Agents keep every tool result in their context, and in
OpenCode's code mode one script calls many tools. Each `gremlin_open`, `gremlin_observe` and
`gremlin_design` result attaches at most one picture (`gremlin_design_system` the drift pair),
and only the first 10 of a run; after that the result gives the file path, unless the agent
passes `screenshot: true` to `gremlin_observe`.

**Run states**, defined once in `packages/core`:

```
starting ─▶ running ─▶ finishing ─▶ completed
               │            └────▶ failed
               └─▶ stopping ─▶ stopped
```

`starting` until the first screen or step; `finishing` from triage on (findings can still
change); `completed`, `stopped` and `failed` are final. `replay`, `verdict` and `report`
through MCP need a final state, else `not-finished`.

**The package** is `gremlin-test` (bins `gremlin-test` and `gremlin`), packed by
`scripts/pack.mjs`: the CLI, the Studio's built files, and the internal packages under
`lib/` with their imports rewritten to relative paths, so npm and Bun install it alike.
Third-party packages are ordinary dependencies. The key is read from
`GREMLIN_LLM_API_KEY`, from the environment or from `GREMLIN_` lines in the project's `.env`.
`scripts/install-test.mjs` installs the tarball with npm and with Bun into fresh folders and
drives the installed binary over stdio MCP: without a key it checks the tool list, the design
reference tool and the `no-model` refusal; with a key, a whole agent session (open, act, flag,
design, finish, wait, findings, replay, report).

### 15.5 Design review (decision, 17 Dec 2026)

Detectors and Playwright see whether the app works, not whether it looks right. Design review
catches drift a designer would: the wrong typeface, a size off the type scale, spacing off the
grid, a colour that is almost the palette's, mismatched radii or control heights, edges 1–3 px
apart, clipped or spilling text, low contrast, broken or stretched images.

1. **Measure** (`packages/target-web`). After fonts load and animations settle, computed
   styles and layout are read twice, 700 ms apart; only facts seen both times count. Chrome
   reports which face it drew each font stack with (`CSS.getPlatformFontsForNode`), so a web
   font that failed to load is a fact, not a guess. Each fact has an id, the measured value,
   what is expected, its basis (`tokens` or `page`), a selector and up to three boxes.
   Contrast is read off the screen: the text's box is shot with the text drawn and with it
   transparent, and both colours come from the pixels, so a fill painted by another layer or
   text faded by opacity is judged as a person sees it. Text or controls that run past the
   left or right window edge while nothing between them and the page scrolls are an
   `offscreen` fact (the page's `overflow-x: hidden` hides them from the scroll check).
   Dev-server overlays (Next's indicator, Vite's error overlay) are hidden while measuring
   and shooting.
2. **Compare** with the project's design reference when there is one (fonts, colours,
   spacing and radii read from the token files `init` asked for), otherwise with what the
   screen itself mostly uses. Departures are raised only against a clear majority.
   (19 Dec) With no reference set, the project's own token stylesheet is used: a CSS file
   under the usual source folders with six or more variables on `:root` (the run says which
   file). Token names are kept, `var()` aliases resolved. A contrast fact whose text colour
   (as the CSS sets it) is a token is named by its pair, "`--text-light` on `--surface`",
   and an off-palette colour by its nearest token within ΔE 12. Departures from tokens Gremlin
   found itself rank low, as page departures do: nobody chose them as the reference.
3. **Review** (`packages/brain`, task `design-review`, its own 8% share of the call budget).
   The model sees the screenshot, the facts, the reference and its pictures. Guardrail: an
   issue must cite fact ids; ids that do not exist are dropped, and an issue left with none is
   dropped. What it sees with no measurement behind it is an **opinion**, listed apart and never
   counted. It may mark a fact intentional (a wordmark, a status colour). Without a usable
   answer each fact stands as its own issue.
4. **Viewports.** Optionally again at 390×844; the same facts at both sizes are one issue.
5. **Evidence.** An outlined, labelled crop of the cited elements, and the screenshot.
6. **Repeatable (19 Dec).** Severity comes from code, from the fact kinds (contrast under
   two-thirds of the need, offscreen and broken images high; contrast, clipped or spilling
   text, stretched images, fallback fonts and departures from chosen tokens medium; the rest
   low); the model words an issue, code ranks it. Each fact belongs to one issue. The same
   measurements on another page or viewport join the issue already holding them (its
   `pages` grow) and are not asked about again; a failing token pair is one issue however many
   elements and pages show it. A high fact the model leaves uncited stands as its own issue.
   A screen with no text and no facts is not reviewed. Review pages are picked without visit
   counts: the start page, then the first page of each planned feature, then by depth and path.

Design issues (`DS-001`…) live in `design.json` in the run folder, the Studio's Design tab and
the report's Design section, apart from findings. In agent sessions the agent calls
`gremlin_design`; runs Gremlin drives itself review up to `--design-pages` pages after
exploring (the first also at phone size).

### 15.6 The learned design system (decision, 18 Dec 2026)

Page-by-page review cannot see that the primary button is drawn three ways on four pages, and
a project often has no token file. Gremlin learns the design from the running app itself, as
code, and asks the model only about the outliers code picked out (research: model critique is
reliable when code measures and the model answers a narrow, located question).

1. **Sample** (`packages/target-web`, `designComponents`). On every new screen any phase
   reaches, including dialogs, a filled cart and confirmations, the styles of its components
   are read: buttons, text inputs, selects, links in running text, headings (h1–h3) and
   badges. Per component: kind, text, box, and a style signature (background, text colour,
   border, font family, size and weight, radius, height, horizontal padding). Up to 40
   screens per run; the first instance of each new signature gets a crop.
2. **Group** (`packages/engine`, code only). Same kind and same signature is one style.
   A style on two or more pages, or used three or more times, is an **established variant**.
   A style seen on one page at most twice that differs from an established variant of its
   kind in at most two properties, each by a small amount (colour ΔE2000 under 10, size,
   radius, padding or height by 1–4 px, weight by one step), is a **drift candidate**.
   Colours under ΔE 1 are the same colour. The type scale, palette, radii and spacing are
   tallied from all samples.
3. **Judge** (`component-drift`, design share). One call per candidate, at most 8 per run:
   the established variant's crop and the candidate's crop side by side, the kind, and the
   measured differences. Answer `drift`, `variant` or `unsure`. Drift becomes a design
   issue (`basis: "measured"`, fact kind `component-drift`, both crops, the pages of both).
   `variant` is recorded as an intended variant; `unsure` stays a listed candidate.
4. **Write it down.** `design-system.json` in the run folder and `.gremlin/design-system.json`
   (latest): tokens (W3C design-tokens shape: colour, dimension, fontFamily, with usage
   counts in `$extensions.gremlin`), component variants with pages and crops, drift issues
   and candidates. A `DESIGN.md` is generated from it: tokens, each component's variants
   ("Button: primary, secondary"), and do's and don'ts that point at the drift crops.
   (19 Dec) **Token contrast.** With named tokens, code pairs every text token (text, ink,
   foreground, muted, …) with every surface token (bg, surface, card, …), and a
   `X-foreground` token only with its own `X`, as shadcn pairs them; pairs under WCAG AA are
   listed worst first with the pages a design issue measured them on. A token pair fixed once
   fixes every screen that uses it. Shown in DESIGN.md, the `design.system` event and the
   Studio's Design tab.
5. **Accept.** `gremlin_design_system` with `accept` writes `gremlin.design.json` and
   `DESIGN.md` to the project. When `gremlin.design.json` exists it is part of the design
   reference: its tokens are the reference tokens, and its variants are established from the
   first screen, so a later run reports drift from the accepted system. Accepting a drift issue
   as a variant adds it there. The coding agent reads `DESIGN.md` before building the next
   screen.

---

## 16. Studio: design language and screens

Agreed with Danish on 2026-12-17 (direction D, layout v2; see `docs/decisions.md`). The values
live in `apps/studio/src/index.css` as role-named tokens, and their source is the taste canvas
in `taste/natural-neutral/`: changing a decision is a token edit.

### 16.1 Concept: natural neutral, concentric

The Studio is a calm instrument for watching an agent work. Warm greys, one sage accent, soft
depth, and round surfaces that nest inside each other (board, card, inset, control), so the eye
rests on the one thing that matters: the app under test and what the gremlin is doing to it.
One colour carries meaning: a muted clay means "bug".

### 16.2 The things on screen

- **Activity**, the largest area: the screen the gremlin is on, in a browser frame, with the
  action it is taking pinned at the top. Nothing else is drawn over the screen (20 Dec: the
  agent's commentary moved to its own panel; the before/after switch is gone).
  "Follow agent" keeps it on the newest step; picking a step or finding pins it there.
- **Side panel**, wider (440 to 560 px), with two tabs: **Findings** (the list, the detail, plan,
  design and report) and **Agent**: the coding agent's session as it happens, from OpenCode's
  event stream: the prompt, its thinking and messages as they are written, every tool call with
  its input, status, time and result, and the Gremlin calls inside code-mode scripts with what
  each did. History from before the Studio started comes first. Without OpenCode's server the tab
  shows Gremlin's own activity lines. The launch screen has the same tab beside its run list, and
  opens a run the agent starts.
- **Header**: the run's phase in words, with replay progress while verifying ("Replaying findings
  · 3 of 11"), and an agent pill, "Agent working · m:ss", taken from the session's real busy time.
- **Flight recorder**, a bottom widget that can be turned off: the whole run on one time
  axis. Steps are ticks, latency is a trace (heap and DOM size too in soak), signals are clay
  marks, findings hang from the strip as tags. Dragging it scrubs the activity area and the
  right panel. Its on/off state is remembered.

### 16.3 Colour tokens

| Token | Light | Dark | Used for |
|---|---|---|---|
| `--background` | `#E9E8E4` | `#26252F` | App ground |
| `--card` | `#FFFFFF` | `#363545` | Boards and cards |
| `--paper` | `#F8F8F6` | `#2E2D3A` | Insets: the stage, selected rows, stat tiles |
| `--muted` | `#F1EFEB` | `#3E3D4F` | Segmented controls, browser chrome |
| `--foreground` | `#2A2826` | `#F1F0F7` | Text and strokes |
| `--muted-foreground` | `#67635F` | `#C3C0D2` | Secondary text |
| `--border` / `--input` | `#DEDCD7` / `#D9D7D2` | white 11% / 18% | 1.5px hairlines; `--ring` `#8B8784` when active |
| `--primary` (sage) | `#9EA691` | `#C8F5D8` (mint) | The one accent: primary buttons, live state, cleared |
| `--oat` | `#E2D9CA` | `#4D4A62` | The filled shape in icons, review tags, selected tiles |
| `--destructive` (clay) | `#A85A3F` | `#E2805E` | Bugs only: tags, signal marks, the live dot |

Rules: no saturated colour outside the clay; sage covers about 6% of a screen; text on sage is
ink, never white, below 18px; check every text and ground pair for 4.5:1.

### 16.4 Typography

| Role | Typeface | Notes |
|---|---|---|
| Interface and body | **Mulish** (variable, self-hosted) | 400 body 14–16, 600–700 titles and labels |
| Display | Mulish 500, uppercase | Launch and ledger headlines only, about 44–50px with 1.06 leading |
| Evidence | **JetBrains Mono** (variable, self-hosted) | URLs, IDs, console, network, selectors |

Small labels are Mulish 700, 11px, uppercase, tracking 0.04em. Numbers use tabular figures.

### 16.5 Shape, depth and motion

- **Concentric radii:** board 20, card 18, inset 14, control 10, checkbox 4.
- **Depth:** one soft shadow (0 4px 14px at 8%); a stronger one for floating pills. No hard
  offset shadows, no dashed rules.
- **Icons:** drawn on a 24 grid with 2px round strokes and one shape filled with oat.
- **Motion:** the recorder grows during a live run; the live dot pulses; a stamped verdict
  settles in about 280 ms. Reduced motion turns these into instant state changes.
- Every interactive element has a visible focus ring.

### 16.6 Layout

```
┌ gremlin  host/path  [Live|Map|Loops|Ledger]          ● Verifying · 4:12 of 5:00  [Stop run] ◐ ┐
├──────────────────────────────────────────────────────────────┬───────────────────────────────┤
│ ● Live  Click "Place order"     [After|Before] [Follow] [Rec] │ [Bugs 3|Review 1|Cleared|Report]│
│ ┌ localhost:4399/order/1043 ─────────────────────────────────┐│ BUG  GR-004             high  │
│ │            ┌ Click "Place order" ┐                         ││ Cart count stays stale…      │
│ │   screenshot of the app under test                         ││ Confirmed · functional · 4   │
│ │ ┌ Agent ───────────────┐                                   ││ BUG  GR-003 …                │
│ │ │ · Filled Email …     │                                   ││ (a selected finding opens    │
│ │ └──────────────────────┘                                   ││  here, with Back)            │
│ └────────────────────────────────────────────────────────────┘│                              │
├──────────────────────────────────────────────────────────────┤                              │
│ Flight recorder   latency · signal · finding      12 of 250 steps · live           [×]     │
│ ▁▁▂▁▁▃▁▁▁▂▁▇▁▁▂▁▁▁▃▁▁▂▁▁▁▁▂▁▁▅▁▁▁▂▁▁▁▁▂▁▁▃▁▁                                                │
└────────────────────────────────────────────────────────────────────────────────────────────┘
```

The top bar is 52px and holds the run's navigation, status and one primary action. The right
panel is 380–420px with four tabs: **Bugs** (reproduced in fresh browsers, or stamped a bug),
**Review** (unverified, flaky, not reproduced, needs info), **Cleared** (not a bug, duplicate)
and **Report** (counts, precision by detector, pages covered, export). A selected finding or
step opens inside the panel, with Back (or Esc) to the list. Below 1024px the panel stacks
under the activity area.

### 16.7 Screens

1. **Launch.** A single form: URL, modes as toggles, budgets as three numeric fields with sensible defaults, authentication file, and one button, "Release gremlin". Below it, recent runs as a plain list. An empty state says what to do: "Enter the URL of an app you own to start a run."
2. **Live run.** The layout above. The activity area follows the newest step; the Bugs and Review tabs fill in as triage produces candidates; the recorder grows. The only primary control is "Stop run".
3. **Review.** The same layout after the run; the primary action becomes "Export report". The lists filter by severity. Selecting a finding moves the recorder to its moment, shows before and after in the activity area with a toggle, and opens the finding view in the right panel: expected, actual, steps to reproduce, verification result ("Reproduced 3 of 3"), evidence tabs, and the verdict actions "Confirm bug", "Clear", "Mark duplicate", "Needs info".
4. **Map.** The state graph: surfaces as labelled nodes, actions as edges, on a faint dot grid. Nodes with findings carry a tag. Selecting a node shows its screenshot.
5. **Loops (degradation).** One small chart per soak loop per metric, with the fitted line and the growth figure stated in words: "Heap grew 38% over 30 repetitions." Charts that crossed a threshold carry a tag.
6. **Model ledger.** A table of model calls with task, served model, tokens, latency and tokens per second, and a summary row: calls by model, share served by each open model, median tokens per second, cache hit rate. This screen is the evidence of how Gremlin uses Nexus Auto.
7. **Static report.** A single HTML file with the same tokens: summary, coverage numbers, findings in rank order with embedded evidence and steps, the list of actions deliberately not exercised, and the run configuration.

### 16.8 Voice

- Plain verbs and the user's words: findings, evidence, steps to reproduce, run. Not signals, artifacts, clusters or orchestrator.
- A button says what it does: "Release gremlin", "Stop run", "Confirm bug", "Export report". The same action keeps the same name everywhere.
- Errors state what happened and what to do: "The app at this address did not respond. Check that it is running, then try again."
- The gremlin is a character in exactly one place, the launch button. Everything else is matter-of-fact. No jokes in error messages.

### 16.9 Keyboard

Removed on 20 Dec 2026 at Danish's request, with the Shortcuts menu: every action has its
button. `Esc` still closes a finding or step detail and leaves the map or loops view.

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

### 17.1 Why a second set was needed (v2)

Every bug in the table above was chosen together with the detector that catches it, and the engine was then tuned until each one was caught. That makes B01–B14 a regression test for the detectors, not a measure of whether Gremlin finds broken functionality. Section 17.2 adds bugs that no detector can see.

### 17.2 Held-out functional bugs (v2)

Each of these throws no error, returns no error status, and leaves the page looking normal. Each is found only if a property says what the right answer was.

**Rules for this set:**

1. Write and commit all twelve bugs, and their manifest entries, **before** any work on probes or the checker. After that commit, the bugs and their manifest are frozen; a change to either is recorded in `docs/decisions.md` with the reason.
2. No string from these bugs (labels, product names, numbers, routes) may appear in `packages/`. A test enforces this (§20).
3. Do not tune the engine or prompts with a specific F-bug in mind. When one is missed, record why in `docs/decisions.md`; a fix is accepted only if it is general (it would help on an app Gremlin has never seen).
4. Each bug is gated like the others: `?bugs=off` turns it off, and the eval checks zero property findings on the clean app.

**In buggy-shop** (manifest `apps/buggy-shop/functional.json`):

| ID | Planted bug |
|---|---|
| F01 | The cart subtotal adds each line's unit price once, ignoring quantity, when a quantity is 2 or more |
| F02 | The cart count in the header does not go down when an item is removed |
| F03 | The price filter compares prices as text, so one item above the chosen maximum still appears |
| F04 | Filtering by one category also shows one product from a different category |
| F05 | Search is case-sensitive: searching an existing product's name in lower case returns no results |
| F06 | The order confirmation shows a total different from the cart total (shipping is added twice) |
| F07 | Changing a quantity updates the page but is not saved: after a reload the old quantity is back |
| F08 | Remove on a cart row removes the row below it instead (when there are two or more rows) |

**In buggy-ledger** (manifest `apps/buggy-ledger/functional.json`): a second small app of a different kind, so the result is not about shops. A one-page shared-expenses tracker: add an expense (description, amount, who paid, split between people), a list of expenses, per-person balances, a total, a filter by person, edit and delete. Same conventions as buggy-shop: in-memory API in the same dev server, one command to start, state reset on restart, `?bugs=off`.

| ID | Planted bug |
|---|---|
| F09 | The balances do not sum to zero after an expense is split three ways (a rounding remainder is dropped) |
| F10 | Editing an expense's amount adds a new expense instead of changing the existing one |
| F11 | Filtering by a person also lists expenses that person was not part of |
| F12 | Deleting an expense removes it from the list but the total does not change |

buggy-ledger has no detector-set bugs. It also serves as one of the two real-world checks in §3.3 only if no app Danish owns is available; it does not replace them.

### 17.3 Design drift (decision, 18 Dec 2026)

Set D measures the learned design system (§15.6). Each bug is one component on one page drawn
slightly differently from the style the rest of the shop uses: close enough to read as a slip,
far enough to see. All six live in one stylesheet, `apps/buggy-shop/public/design-bugs.css`,
linked only when the shop runs with `BUGS=d` (B and F are then off); the manifest is
`apps/buggy-shop/design-bugs.json`.

| ID | Page | Planted drift |
|---|---|---|
| D1 | /checkout | "Place order" is a slightly different green (ΔE 5) from every other primary button |
| D2 | /contact | "Send message" has 5px corners where every other button has 8px |
| D3 | /about | "Browse products" is weight 500 where every other button is 600 |
| D4 | /contact | The form's fields have a slightly darker border (ΔE 3) than every other field |
| D5 | /about | The page title is 28px where every other page title is 30px |
| D6 | /checkout | The form's heading is a lighter ink (ΔE 7) than every other section heading |

`gremlin eval --bugs d` reports, per bug, whether the learner listed it as a near-duplicate
(measured, model or not) and whether the model judged it drift (a design issue), and lists every
near-duplicate that was not planted. `--bugs off` on the same shop is the false-positive
baseline. Like B01–B14, this set was written by the people who wrote the learner, after its
thresholds were set on the clean shop: it is a regression test, not a held-out measure.

---

## 18. Tech stack and repository layout

### 18.1 Stack

| Concern | Choice | Reason |
|---|---|---|
| Language | TypeScript, strict mode | One language across engine, server and UI |
| Runtime | Node.js 22 or later | Already required by the Nexus CLI |
| Workspace | Bun workspaces (package manager and script runner; Node stays the runtime) | Fast installs, one lockfile (`bun.lock`) |
| Browser automation | Playwright (library), Chromium | Recording, tracing, DevTools protocol access |
| Accessibility checks | axe-core with its Playwright integration | Standard rule set |
| Schemas | Zod, with JSON Schema generated from it | One definition for validation and prompts |
| Server | Hono or Fastify | Small, has SSE support |
| UI | React with Vite | Fast to build; any charting done with plain SVG |
| MCP | The official TypeScript MCP SDK | stdio server |
| Storage | JSON and JSONL files | No native dependencies, works on Windows, easy to inspect |
| Tests | Vitest for units, Gremlin against buggy-shop for integration | |

Avoid native modules. The machine may be Windows with Git Bash: use `node:path` for every path, never shell-specific commands in scripts, and test `bun run` scripts there.

### 18.2 Layout

```
gremlin/
  GREMLIN_PRD.md            this file
  README.md                 what it is, how to run, results, disclosures
  AGENTS.md                 short working rules for the coding agent (from section 25)
  package.json (workspaces), bun.lock, bunfig.toml, tsconfig.base.json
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
    buggy-shop/             the demo app, bugs.json and functional.json
    buggy-ledger/           (v2) second demo app, functional.json only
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

### 19.6a M7: agent harness and design review (Thu 17 Dec)

- A model is required everywhere (§15.1); the live view shows only real activity: the agent
  cursor and labels come from `step.started` (with its actor: agent, model, rules, replay) and
  `model.started`/`model.call` events, never from timers.
- Agent sessions over MCP (§15.2) with `gremlin_open`, `observe`, `act`, `flag`, `finish`.
  A flag carries a check; its repro script asserts the check, so replay confirms or refutes it.
- Design review (§15.5), the design reference at `init`, the Design tab and report section.
- **Acceptance:** all tests pass; on the demo shop an agent session confirms a flagged bug and
  refuses a wrong flag; design review measures planted drift on a fixture page and nothing on a
  consistent one, detects a web font that did not load, and on the shop the model cites only
  measured facts; the install test passes with npm and Bun.

### 19.7 Cut lines

If behind, cut in this order, from first to go to last: map screen, mission mode, MCP server, half of the chaos tactics, the degradation screen's polish, the static report's styling. Never cut: verification of findings, the flight recorder, the review verdicts, the eval number.

(v2) For M6, cut in this order, from first to go to last: `eventually` properties; the frontier boost for untried contract states (§10A.6); mission postconditions; `persists` properties (F07 will then be missed; say so); `judge-step` (keep `spec-surface`). Never cut: freezing the F-bugs before the checker exists; probes with grounding; the checker; `adjudicate`; reproduction and verification of property findings; the model-on versus model-off eval; buggy-ledger.

### 19.8 M6: the oracle (v2; Wed 16 Dec evening to Sun 20 Dec)

M1–M5 are done (see `docs/decisions.md`). M6 builds the v2 design. Build in this order.

1. **Freeze the held-out set (Wed 16 evening).** F01–F08 in buggy-shop and all of buggy-ledger with F09–F12, their manifests, and the clean-app gate. Commit before step 3 starts.
2. **Clean up (Wed 16 – Thu 17).** Remove demo-app strings from the engine, target and prompts (the triage prompt's coupon example, the shop wording in `propose-missions`, the hardcoded mission journey, the shop regexes in chaos, frontier, explore and soak), and add the test in §20 that keeps them out. Apply the §11.2 call-contract fixes (per-task caps, `finish_reason`, lenient enums) and the §12 change to low-weight clusters. Re-run the B-set eval and record the result honestly, even if it drops.
3. **State and checker (Thu 17).** Full snapshot stored per step; the snapshot parser; probes; the property language, its Zod schema and the three-valued evaluator, all in `packages/core` with unit tests; the checker in the engine, including retroactive checking.
4. **Model tasks (Fri 18).** `spec-surface` with grounding and one repair attempt; `adjudicate`; violations into the pipeline; reproduction scripts with the bundled evaluator; then `judge-step`.
5. **Search and missions (Sat 19).** Boundary values in `form-fill`; `persists`; the frontier boost; mission postconditions; `eventually`.
6. **Studio (Sat 19).** In the inspector, a property finding shows the claim, the counterexample as a small table of probe values (before and after), and the property's statistics. The ledger shows calls per minute. A "Properties" list per run shows active, retired and vacuous properties.
7. **Prove and ship (Sun 20).** Run `gremlin eval` and `gremlin eval --brain off` on both apps, record the numbers in the README with the limits from §10A.8, then the video.

Acceptance:
- The F-bugs and their manifests are in a commit dated before the first commit that adds probes or the checker.
- The overfitting test passes: no demo-app string in `packages/`.
- Evaluator unit tests cover each operator, `unknown` propagation, `old` in contracts, money tolerance, and retroactive checking.
- With the model on, at least 7 of F01–F12 are confirmed; with the model off, functional recall is at least 6 lower (§3.3).
- B01–B14 recall is at least 12 of 14.
- On both apps with bugs off: 0 confirmed property findings.
- A confirmed property finding's `repro.spec.ts` passes on its own with Playwright's test runner, and fails (the property holds) on the app with bugs off.
- A default run stays under 6 minutes and 1000 model calls.

---

## 20. Testing strategy

- **Unit tests:** fingerprinting, action enumeration from fixture snapshots, clustering, deduplication, script generation from a recorded path, schema validation and the retry path, redaction.
- **Detector tests:** each detector has a test that loads the relevant buggy-shop route with bugs on (must fire) and bugs off (must not fire).
- **(v2) Evaluator tests:** the snapshot parser, probe resolution, every operator in the property language, three-valued results, contracts with `old`, money tolerance, retroactive checking over a recorded trace. Fixtures are small hand-written snapshots, not demo-app pages.
- **(v2) Overfitting test:** a unit test reads every source file and prompt under `packages/` and fails if it contains a label, product name, person name or route from `apps/buggy-shop` or `apps/buggy-ledger` (the list is generated from the apps' data files and visible labels). The eval code in `packages/engine/src/eval.ts` is the only exception.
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
| (v2) The model writes wrong properties and Gremlin reports false bugs | High | Grounding of probes; `adjudicate` with the counterexample; 3/3 reproduction; zero-findings check on both clean apps; retired-property share reported per run |
| (v2) The model writes trivial or vacuous properties, so nothing is found | Medium | Vacuous properties listed per run; `judge-step` covers what `spec-surface` missed; the prompt asks for claims about values, counts and membership, not about presence of elements |
| (v2) The F-bugs get tuned for, as the B-bugs were | Medium | F-bugs frozen before the checker exists; overfitting test; misses explained in `docs/decisions.md`, fixes must be general |
| (v2) Accessibility snapshots omit values the properties need | Medium | Probes read names, text and values; apps without accessible text are a stated limit (§10A.8) |
| (v2) Not finished by Sunday | Medium | M6 cut lines in §19.7; the v1 product keeps working throughout, since v2 only adds a new signal source |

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
  3. **A working demo.** Release a gremlin on buggy-shop live; watch the recorder; open two findings; stamp verdicts; show the degradation curve for the leaking dialog; show an agent fixing a finding through MCP if that milestone landed. (v2) Lead with a property finding: the claim the model wrote ("the subtotal equals the sum of price × quantity"), the counterexample table, the 3/3 reproduction, and the model-on versus model-off numbers on both apps.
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
