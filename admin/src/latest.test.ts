import { describe, expect, it } from "vitest";
import { createSequencer, shouldPoll } from "./latest";

describe("createSequencer", () => {
  it("only the newest request counts", () => {
    const s = createSequencer();
    const slow = s.next();
    const fast = s.next();
    expect(s.isLatest(slow)).toBe(false);
    expect(s.isLatest(fast)).toBe(true);
  });

  it("a request is current until another one starts", () => {
    const s = createSequencer();
    const a = s.next();
    expect(s.isLatest(a)).toBe(true);
    s.next();
    expect(s.isLatest(a)).toBe(false);
  });
});

describe("shouldPoll", () => {
  it("does not poll a hidden tab", () => {
    expect(shouldPoll(true)).toBe(false);
    expect(shouldPoll(false)).toBe(true);
  });
});
