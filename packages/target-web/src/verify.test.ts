import { describe, expect, it } from "vitest";
import { parseVerification } from "./verify.js";

const report = (stats: Record<string, number>, errors: string[] = []) =>
  JSON.stringify({ stats: { expected: 0, unexpected: 0, skipped: 0, flaky: 0, ...stats }, errors: errors.map((message) => ({ message })) });
const STOPPED = "\u001b[31mTesting stopped early after 1 maximum allowed failures.\u001b[39m";

describe("reading a replay's result", () => {
  it("counts every attempt when all ran", () => {
    expect(parseVerification(report({ expected: 3 }), 3)).toMatchObject({ attempts: 3, reproduced: 3 });
    expect(parseVerification(report({ expected: 2, unexpected: 1 }), 3)).toMatchObject({ attempts: 3, reproduced: 2 });
  });

  it("settles a replay stopped at its first failure: not reproduced, or flaky when an earlier attempt passed", () => {
    expect(parseVerification(report({ unexpected: 1, skipped: 2 }, [STOPPED]), 3)).toMatchObject({ attempts: 3, reproduced: 0 });
    expect(parseVerification(report({ expected: 1, unexpected: 1, skipped: 1 }, [STOPPED]), 3)).toMatchObject({ attempts: 3, reproduced: 1 });
  });

  it("calls anything else inconclusive: a deadline, a crash, or skipped attempts without a failure", () => {
    expect(parseVerification("", 3).attempts).toBe(0);
    expect(parseVerification(report({ skipped: 3 }), 3).attempts).toBe(0);
    expect(parseVerification(report({ unexpected: 1, skipped: 2 }, ["Timed out waiting 60s for the test suite to run"]), 3).attempts).toBe(0);
    expect(parseVerification(report({ unexpected: 1, skipped: 2 }, [STOPPED, "worker crashed"]), 3).attempts).toBe(0);
  });
});
