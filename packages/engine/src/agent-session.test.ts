/**
 * AgentSession.abort: a session that never starts (or is stopped) must reject its queued
 * commands instead of leaving callers waiting forever (audit P1).
 */

import { describe, expect, it } from "vitest";
import { AgentCommandError, AgentSession } from "./agent-session.js";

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
