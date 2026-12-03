import { describe, expect, it } from "vitest";
import { attempt, FRESH_GUARD, isLocked, PIN_LOCK_MS, pinLengthOk } from "./pin";

describe("pin guard", () => {
  it("accepts the right PIN and clears the failures", () => {
    const r = attempt({ failures: 2, lockedUntil: 0 }, "1234", "1234", 1000);
    expect(r).toEqual({ kind: "ok", guard: FRESH_GUARD });
  });

  it("counts wrong tries and says how many are left", () => {
    const one = attempt(FRESH_GUARD, "0000", "1234", 0);
    expect(one).toMatchObject({ kind: "wrong", triesLeft: 2 });
    const two = attempt(one.guard, "0000", "1234", 1);
    expect(two).toMatchObject({ kind: "wrong", triesLeft: 1 });
  });

  it("locks after the third wrong try and ignores attempts, even a right one, until it expires", () => {
    let g = FRESH_GUARD;
    for (let i = 0; i < 2; i++) g = attempt(g, "0000", "1234", 0).guard;
    const locked = attempt(g, "0000", "1234", 100);
    expect(locked.kind).toBe("locked");
    expect(isLocked(locked.guard, 200)).toBe(true);
    expect(attempt(locked.guard, "1234", "1234", 200).kind).toBe("locked");
    expect(isLocked(locked.guard, 100 + PIN_LOCK_MS)).toBe(false);
  });

  it("starts counting again once the lock has expired", () => {
    const g = { failures: 0, lockedUntil: 500 };
    expect(attempt(g, "0000", "1234", 1000)).toMatchObject({ kind: "wrong", triesLeft: 2 });
    expect(attempt(g, "1234", "1234", 1000).kind).toBe("ok");
  });

  it("PINs are 4 to 8 digits", () => {
    expect([pinLengthOk("123"), pinLengthOk("1234"), pinLengthOk("12345678"), pinLengthOk("123456789")]).toEqual([false, true, true, false]);
  });
});
