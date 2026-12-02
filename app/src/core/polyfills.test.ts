import { describe, expect, it } from "vitest";
import { installPolyfills } from "./polyfills";

describe("polyfills for old WebViews", () => {
  it("can be installed over a modern engine without changing it", () => {
    const hasOwn = Object.hasOwn;
    installPolyfills();
    expect(Object.hasOwn).toBe(hasOwn);
    expect("a-b-c".replaceAll("-", "+")).toBe("a+b+c");
  });
  it("reads a Blob when the engine has no Blob.arrayBuffer", async () => {
    const original = { arrayBuffer: Blob.prototype.arrayBuffer, text: Blob.prototype.text };
    // @ts-expect-error simulating an old engine
    delete Blob.prototype.arrayBuffer;
    // @ts-expect-error simulating an old engine
    delete Blob.prototype.text;
    const OriginalReader = globalThis.FileReader;
    // The test runs in Node, which has no FileReader: a minimal one stands in for the WebView's.
    globalThis.FileReader = class {
      result: unknown = null;
      error: unknown = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private read(blob: Blob, kind: "buffer" | "text") {
        void (async () => {
          this.result = kind === "buffer" ? await original.arrayBuffer.call(blob) : await original.text.call(blob);
          this.onload?.();
        })();
      }
      readAsArrayBuffer(blob: Blob) { this.read(blob, "buffer"); }
      readAsText(blob: Blob) { this.read(blob, "text"); }
    } as unknown as typeof FileReader;
    try {
      installPolyfills();
      const blob = new Blob(["hola"]);
      expect(new TextDecoder().decode(await blob.arrayBuffer())).toBe("hola");
      expect(await blob.text()).toBe("hola");
    } finally {
      globalThis.FileReader = OriginalReader;
      Object.defineProperty(Blob.prototype, "arrayBuffer", { value: original.arrayBuffer, configurable: true, writable: true });
      Object.defineProperty(Blob.prototype, "text", { value: original.text, configurable: true, writable: true });
    }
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
