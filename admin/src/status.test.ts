import { describe, expect, it } from "vitest";
import { nextStep, setupComplete, setupSteps } from "./status";

const status = (media: number, carousels: number, tokens: number, players: number) => ({
  media: { count: media, bytes: 0 },
  carousels: { total: carousels, active: carousels },
  tokens,
  players: Array.from({ length: players }, () => ({ orientation: "landscape" as const, address: "a", since: 0, tokenId: null, tokenName: null })),
});

describe("setupSteps", () => {
  it("an empty server has everything to do, starting with the media", () => {
    const steps = setupSteps(status(0, 0, 0, 0));
    expect(steps.map((s) => s.done)).toEqual([false, false, false]);
    expect(nextStep(steps)?.id).toBe("media");
    expect(setupComplete(steps)).toBe(false);
  });

  it("each step is done by what exists", () => {
    expect(setupSteps(status(3, 0, 0, 0)).map((s) => s.done)).toEqual([true, false, false]);
    expect(setupSteps(status(3, 1, 0, 0)).map((s) => s.done)).toEqual([true, true, false]);
  });

  it("a screen counts when it is connected or when a token was made for it", () => {
    expect(setupSteps(status(1, 1, 1, 0))[2]?.done).toBe(true);
    expect(setupSteps(status(1, 1, 0, 1))[2]?.done).toBe(true);
  });

  it("is complete only with all three", () => {
    expect(setupComplete(setupSteps(status(1, 1, 1, 0)))).toBe(true);
    expect(nextStep(setupSteps(status(1, 1, 1, 0)))).toBeUndefined();
  });
});
