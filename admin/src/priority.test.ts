import { describe, expect, it } from "vitest";
import { DEFAULT_PRIORITY, priorityBadge, priorityDraft, priorityProblem } from "./priority";

describe("stream priority", () => {
  it("starts off", () => {
    expect(DEFAULT_PRIORITY.enabled).toBe(false);
    expect(priorityBadge({ priority: DEFAULT_PRIORITY, priorityState: null })).toBe("off");
  });
  it("says how an enabled one stands", () => {
    const on = { ...DEFAULT_PRIORITY, enabled: true };
    expect(priorityBadge({ priority: { ...on, mode: "always" }, priorityState: null })).toBe("always");
    expect(priorityBadge({ priority: on, priorityState: null })).toBe("waiting");
    expect(priorityBadge({ priority: on, priorityState: { live: false } })).toBe("waiting");
    expect(priorityBadge({ priority: on, priorityState: { live: true } })).toBe("live");
  });
  it("does not send tokens it does not use, nor repeated ones", () => {
    expect(priorityDraft({ ...DEFAULT_PRIORITY, target: "all", tokenIds: ["a"] }).tokenIds).toEqual([]);
    expect(priorityDraft({ ...DEFAULT_PRIORITY, target: "tokens", tokenIds: ["a", "a", "b"] }).tokenIds).toEqual(["a", "b"]);
  });
  it("refuses an enabled priority aimed at no screen", () => {
    expect(priorityProblem({ ...DEFAULT_PRIORITY, enabled: true, target: "tokens", tokenIds: [] })).toBe("no-tokens");
    expect(priorityProblem({ ...DEFAULT_PRIORITY, enabled: false, target: "tokens", tokenIds: [] })).toBeNull();
    expect(priorityProblem({ ...DEFAULT_PRIORITY, enabled: true, target: "all" })).toBeNull();
  });
});
