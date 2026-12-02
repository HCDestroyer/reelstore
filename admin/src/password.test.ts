import { describe, expect, it } from "vitest";
import { passwordFormProblem } from "./password";

describe("password form", () => {
  it("needs at least 8 characters", () => {
    expect(passwordFormProblem("old password", "short", "short")).toBe("short");
    expect(passwordFormProblem("old password", "exactly8", "exactly8")).toBeNull();
  });
  it("the repetition must match", () => {
    expect(passwordFormProblem("old password", "new password 1", "new password 2")).toBe("mismatch");
  });
  it("the new password must differ from the current one", () => {
    expect(passwordFormProblem("same password", "same password", "same password")).toBe("same");
  });
  it("checks length before anything else, so the first message is the most useful one", () => {
    expect(passwordFormProblem("a", "b", "c")).toBe("short");
  });
});
