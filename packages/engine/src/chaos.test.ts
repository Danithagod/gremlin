import { describe, expect, it } from "vitest";
import type { Surface } from "@gremlin/core";
import { judgeBack, nextReplayIndex } from "./chaos.js";

const screen = (id: string, url = "http://app.test/"): Surface => ({ id, payload: { url } }) as unknown as Surface;
const sequence = (...screens: Surface[]) => {
  let i = 0;
  return async () => screens[Math.min(i++, screens.length - 1)]!;
};

describe("replaying a trail to rebuild state", () => {
  it("skips ahead when a step lands on a screen the trail reaches later, such as a cart already filled", () => {
    const trail = [
      { surfaceId: "home", afterSurfaceId: "cart-empty" },
      { surfaceId: "cart-empty", afterSurfaceId: "home" },
      { surfaceId: "home", afterSurfaceId: "product" },
      { surfaceId: "product", afterSurfaceId: "home" },
      { surfaceId: "home", afterSurfaceId: "cart-filled" },
      { surfaceId: "cart-filled", afterSurfaceId: "checkout" },
    ];
    expect(nextReplayIndex(trail, 0, "cart-empty")).toBe(1);
    expect(nextReplayIndex(trail, 0, "cart-filled")).toBe(5);
    expect(nextReplayIndex(trail, 0, "somewhere-else")).toBe(1);
    // A click that did nothing: the steps that needed its screen would only time out.
    expect(nextReplayIndex(trail, 2, "home")).toBe(4);
  });
});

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
