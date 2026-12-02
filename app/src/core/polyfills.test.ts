import { describe, expect, it } from "vitest";
import { installPolyfills } from "./polyfills";

describe("polyfills for old WebViews", () => {
  it("can be installed over a modern engine without changing it", () => {
    const hasOwn = Object.hasOwn;
    installPolyfills();
    expect(Object.hasOwn).toBe(hasOwn);
    expect("a-b-c".replaceAll("-", "+")).toBe("a+b+c");
  });
  it("fills in what is missing", () => {
    const original = { hasOwn: Object.hasOwn, replaceAll: String.prototype.replaceAll, at: Array.prototype.at, allSettled: Promise.allSettled, timeout: AbortSignal.timeout };
    // @ts-expect-error simulating an old engine
    delete Object.hasOwn;
    // @ts-expect-error simulating an old engine
    delete String.prototype.replaceAll;
    // @ts-expect-error simulating an old engine
    delete Array.prototype.at;
    // @ts-expect-error simulating an old engine
    delete Promise.allSettled;
    // @ts-expect-error simulating an old engine
    delete AbortSignal.timeout;
    try {
      installPolyfills();
      expect(Object.hasOwn({ a: 1 }, "a")).toBe(true);
      expect(Object.hasOwn(Object.create({ a: 1 }), "a")).toBe(false);
      expect('say "hi" "there"'.replaceAll('"', "")).toBe("say hi there");
      expect("a.b.c".replaceAll(".", "$&")).toBe("a$&b$&c");
      expect(() => "x".replaceAll(/x/, "y")).toThrow(TypeError);
      expect([1, 2, 3].at(-1)).toBe(3);
      expect([1, 2, 3].at(0)).toBe(1);
      expect(AbortSignal.timeout(10)).toBeInstanceOf(AbortSignal);
      return Promise.allSettled([Promise.resolve(1), Promise.reject(new Error("no"))]).then((r) => {
        expect(r.map((x) => x.status)).toEqual(["fulfilled", "rejected"]);
      });
    } finally {
      Object.defineProperty(Object, "hasOwn", { value: original.hasOwn, configurable: true, writable: true });
      Object.defineProperty(String.prototype, "replaceAll", { value: original.replaceAll, configurable: true, writable: true });
      Object.defineProperty(Array.prototype, "at", { value: original.at, configurable: true, writable: true });
      Promise.allSettled = original.allSettled;
      AbortSignal.timeout = original.timeout;
    }
  });
});
