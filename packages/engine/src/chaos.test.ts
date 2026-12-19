import { describe, expect, it } from "vitest";
import type { Surface } from "@gremlin/core";
import { judgeBack } from "./chaos.js";

const screen = (id: string, url = "http://app.test/"): Surface => ({ id, payload: { url } }) as unknown as Surface;
const sequence = (...screens: Surface[]) => {
  let i = 0;
  return async () => screens[Math.min(i++, screens.length - 1)]!;
};

describe("judging what Back restored", () => {
  it("accepts the screen we left, at once or once the page settles back into it", async () => {
    expect(await judgeBack(sequence(screen("s1")), "s1", "http://app.test/")).toMatchObject({ drifts: false, landed: { id: "s1" } });
    expect(await judgeBack(sequence(screen("s9"), screen("s9"), screen("s1")), "s1", "http://app.test/", { waitMs: 0 }))
      .toMatchObject({ drifts: false, landed: { id: "s1" } });
  });

  it("judges only the address on a page that changes on its own, such as a rotating hero", async () => {
    // Port (19 Dec): home was eight screens at "/", one per hero slide.
    expect(await judgeBack(sequence(screen("s16"), screen("s16"), screen("s17")), "s1", "http://app.test/", { waitMs: 0 }))
      .toMatchObject({ drifts: true });
  });

  it("still blames Back for a screen that stays wrong, or for the wrong address", async () => {
    const stuck = await judgeBack(sequence(screen("s16")), "s1", "http://app.test/", { waitMs: 0 });
    expect(stuck).toMatchObject({ drifts: false, landed: { id: "s16" } });
    let calls = 0;
    const elsewhere = await judgeBack(async () => { calls++; return screen("s5", "http://app.test/cart"); }, "s1", "http://app.test/", { waitMs: 0 });
    expect(elsewhere).toMatchObject({ drifts: false, landed: { id: "s5" } });
    expect(calls).toBe(1);
  });
});
