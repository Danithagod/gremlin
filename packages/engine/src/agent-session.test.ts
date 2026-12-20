/**
 * AgentSession.abort: a session that never starts (or is stopped) must reject its queued
 * commands instead of leaving callers waiting forever (audit P1).
 */

import { describe, expect, it } from "vitest";
import type { Action, Signal, Surface, Target } from "@gremlin/core";
import { AgentCommandError, AgentSession, resolveAction, type AgentSessionContext } from "./agent-session.js";
import { privateValueOf } from "@gremlin/core";
import { StateGraph } from "./graph.js";

describe("a password the agent types", () => {
  const field: Action = {
    id: "fill:pw:private", kind: "fill", label: 'Fill "Password" (password: give the value to type)', risk: "safe",
    payload: { locator: { strategy: "css", css: "#pw" }, value: "", private: true, field: { name: "Password" } },
  };

  it("needs a value: Gremlin never chooses one", async () => {
    const err = await resolveAction({ op: "act", actionId: field.id }, [field], "run-pw").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AgentCommandError);
    expect((err as AgentCommandError).code).toBe("invalid-input");
  });

  it("is carried as a token in the action; only the browser gets the value", async () => {
    const secret = "Tr0ub4dor-and-3";
    const action = await resolveAction({ op: "act", actionId: field.id, value: secret }, [field], "run-pw");
    expect(JSON.stringify(action)).not.toContain(secret);
    expect(action.label).toBe('Fill "Password" with [private 1]');
    expect(privateValueOf("run-pw", String((action.payload as { value: string }).value))).toBe(secret);
  });
});

describe("AgentSession.abort", () => {
  it("rejects queued commands with the reason and closes the session", async () => {
    const session = new AgentSession();
    const first = session.send({ op: "observe" });
    const second = session.send({ op: "finish" });
    session.abort("The app did not load at http://localhost:3000 (net::ERR_CONNECTION_REFUSED). Is the dev server running?");
    expect(session.isClosed()).toBe(true);
    for (const p of [first, second]) {
      const err = await p.then(() => null, (e: unknown) => e);
      expect(err).toBeInstanceOf(AgentCommandError);
      expect((err as AgentCommandError).code).toBe("closed");
      expect((err as AgentCommandError).message).toContain("did not load");
    }
  });

  it("rejects new commands after abort and ignores a second abort", async () => {
    const session = new AgentSession();
    session.abort("stop requested");
    session.abort("again");
    await expect(session.send({ op: "observe" })).rejects.toMatchObject({ code: "closed" });
  });
});

describe("AgentSession activity (every agent command shows in the Studio)", () => {
  const surface: Surface = { id: "s1", fingerprint: "f1", summary: "Home", payload: { url: "http://127.0.0.1:3100/" } };
  const actions: Action[] = [
    { id: "a1", kind: "click", label: 'Click "Save"', risk: "safe", payload: {} },
    { id: "a2", kind: "click", label: 'Click "Docs"', risk: "external", payload: {} },
  ];
  const target = {
    kind: "web",
    observe: async () => surface,
    actions: async () => actions,
    perform: async () => ({ after: "s1", durationMs: 5, settleMs: 1, signals: [] as Signal[], writes: [] }),
  } as unknown as Target;

  function context(events: Record<string, unknown>[]): AgentSessionContext {
    const signals: Signal[] = [];
    return {
      target,
      graph: new StateGraph(),
      storeRoot: "unused",
      emit: (e) => events.push(e),
      log: () => {},
      elapsed: () => 0,
      shouldStop: () => false,
      signals: () => signals,
      addSignal: (sig) => signals.push(sig),
      beginTrail: () => {},
      recordStep: (step) => step as never,
      idleMs: 60_000,
      reviewDesign: async () => ({ issues: [] }),
      allowedOrigins: ["http://127.0.0.1:3100"],
    };
  }

  it("records looking, flagging, design checks, refusals and finishing; an act shows as its step", async () => {
    const events: Record<string, unknown>[] = [];
    const session = new AgentSession();
    const done = session.run(context(events));
    await session.send({ op: "observe", screenshot: false });
    await session.send({ op: "act", actionId: "a1" });
    await expect(session.send({ op: "act", goto: "https://example.com/" })).rejects.toMatchObject({ code: "not-allowed" });
    await session.send({ op: "flag", title: "Save does nothing", expected: "Saved", actual: "Nothing", check: { kind: "text-present", text: "Saved" } as never });
    await session.send({ op: "design", phone: true });
    await session.send({ op: "finish" });
    await done;

    const activity = events.filter((e) => e.type === "agent.activity").map((e) => [e.tool, e.text, e.ok]);
    expect(activity).toEqual([
      ["gremlin_observe", "Looked at the screen: 1 action", true],
      ["gremlin_act", expect.stringMatching(/^Could not act: https:\/\/example\.com is outside this session/), false],
      ["gremlin_flag", "Flagged: Save does nothing", true],
      ["gremlin_design", "Checked the design at phone width", true],
      ["gremlin_finish", "Finished the session: Gremlin now triages and replays what was found", true],
    ]);
    // The act itself is the step's own events, not a second activity line.
    expect(events.filter((e) => e.type === "step.completed").map((e) => e.actionLabel)).toEqual(['Click "Save"']);
  });

  it("looks at the page again on every observe, so what changed on its own shows", async () => {
    // Seen on Voice-router: a streaming demo's transcript stayed invisible until the next act.
    let text = "Transcript: waiting";
    const live = { ...target, observe: async () => ({ ...surface, summary: text }) } as unknown as Target;
    const session = new AgentSession();
    const done = session.run({ ...context([]), target: live });
    expect(((await session.send({ op: "observe", screenshot: false })) as { text: string }).text).toBe("Transcript: waiting");
    text = "Transcript: Welcome to the streaming demo";
    expect(((await session.send({ op: "observe", screenshot: false })) as { text: string }).text).toBe("Transcript: Welcome to the streaming demo");
    await session.send({ op: "finish" });
    await done;
  });
});
