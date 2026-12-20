import { describe, expect, it } from "vitest";
import type { Action } from "@gremlin/core";
import { StepLog } from "./steps.js";

const click = (id: string): Action => ({ id, kind: "click", label: `Click "${id}"`, risk: "safe", payload: {} });
const step = (log: StepLog, id: string, failed = false, action = click(id)) =>
  log.add({ stepId: id, surfaceId: "s1", afterSurfaceId: "s1", action, durationMs: 1, settleMs: 1, interactionMs: null, signals: [], failed });

describe("StepLog trails", () => {
  it("leaves a failed action out of later trails, but keeps it as the end of its own", () => {
    // Seen on Voice-router: a click that timed out in the session stopped every later replay.
    const log = new StepLog();
    log.beginTrail();
    step(log, "a");
    step(log, "b", true);
    step(log, "c");
    expect(log.trailTo("b").map((s) => s.stepId)).toEqual(["a", "b"]);
    expect(log.trailTo("c").map((s) => s.stepId)).toEqual(["a", "c"]);
    expect(log.get("b")).toBeDefined();
  });

  it("keeps a failed navigation in the trail: the page may have moved anyway", () => {
    const log = new StepLog();
    log.beginTrail();
    step(log, "a", true, { id: "go", kind: "navigate", label: "Open /x", risk: "safe", payload: { key: "goto", url: "/x" } });
    step(log, "b");
    expect(log.trailTo("b").map((s) => s.stepId)).toEqual(["a", "b"]);
  });
});
