import { describe, expect, it } from "vitest";
import { expiryMinutes, shareStatus, shareUrl } from "./shares";

describe("shares", () => {
  it("builds the address on the public base, without doubling slashes", () => {
    expect(shareUrl("https://ads.kns.gt/", { key: "sh_abc" })).toBe("https://ads.kns.gt/s/sh_abc");
    expect(shareUrl(" https://x.test ", { key: "sh_a-b_c" })).toBe("https://x.test/s/sh_a-b_c");
  });
  it("turns the choice into minutes the server accepts (1 to 43200) or null", () => {
    expect(expiryMinutes("never")).toBeNull();
    expect(expiryMinutes("day")).toBe(1440);
    expect(expiryMinutes("week")).toBe(10_080);
    expect(expiryMinutes("month")).toBe(43_200);
    expect(expiryMinutes("whatever")).toBeNull();
  });
  it("says whether a link has no end, will end, or has ended", () => {
    const now = Date.parse("2026-01-01T00:00:00Z");
    expect(shareStatus({ expiresAt: null }, now)).toEqual({ kind: "never" });
    expect(shareStatus({ expiresAt: "2026-01-02T00:00:00Z" }, now)).toEqual({ kind: "until", at: "2026-01-02T00:00:00Z" });
    expect(shareStatus({ expiresAt: "2025-12-31T00:00:00Z" }, now)).toEqual({ kind: "expired" });
    expect(shareStatus({ expiresAt: "not a date" }, now)).toEqual({ kind: "never" });
  });
});
