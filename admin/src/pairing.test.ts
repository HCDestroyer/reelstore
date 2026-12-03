import { describe, expect, it } from "vitest";
import { digitsOf, formatCode, isCompleteCode } from "./pairing";

describe("screen link code", () => {
  it("keeps only the first six digits", () => {
    expect(digitsOf("48a3 9-20 77")).toBe("483920");
  });
  it("groups as 3 + 3 while typing", () => {
    expect(formatCode("4")).toBe("4");
    expect(formatCode("483")).toBe("483");
    expect(formatCode("4839")).toBe("483 9");
    expect(formatCode("483920")).toBe("483 920");
  });
  it("is complete only with six digits", () => {
    expect(isCompleteCode("483 92")).toBe(false);
    expect(isCompleteCode("483 920")).toBe(true);
  });
});
