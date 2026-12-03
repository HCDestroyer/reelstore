import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseManifest } from "./manifest";
import { buildPlaylist } from "./playlist";

// The same files are read by native/ (Kotlin): both fronts must agree with them.
const load = (name: string) => JSON.parse(readFileSync(new URL(`../../../contract/${name}`, import.meta.url), "utf8"));

describe("shared contract: playlist", () => {
  for (const c of load("playlist-cases.json").cases) {
    it(c.name, () => {
      const manifest = c.manifest ? parseManifest(c.manifest) : null;
      const o = c.options;
      const list = buildPlaylist(manifest, {
        transitionMode: o.transitionMode,
        forcedTransitionMs: o.forcedTransitionMs,
        imageMs: o.imageMs,
        ready: o.ready ? new Set<string>(o.ready) : undefined,
      });
      expect(list.map((i) => ({ key: i.key, durationMs: i.durationMs, transition: i.transition }))).toEqual(c.expected);
    });
  }
});

describe("shared contract: manifest validation", () => {
  const file = load("manifest-cases.json");
  it("accepts the valid example", () => expect(() => parseManifest(file.valid)).not.toThrow());
  for (const c of file.invalid) it(`rejects: ${c.name}`, () => expect(() => parseManifest(c.manifest)).toThrow());
});

describe("shared contract: transitions", () => {
  const spec = load("transitions.json");
  // Reads a CSS keyframe pair back into the contract's numbers (percentages become fractions of the screen).
  const num = (v: string, fn: string) => {
    const m = new RegExp(`${fn}\\((-?[\\d.]+)(%?)\\)`).exec(v);
    return m ? Number(m[1]) / (m[2] ? 100 : 1) : null;
  };
  const read = (frames: Keyframe[]) => {
    const out: Record<string, number[]> = {};
    for (const key of ["opacity", "translateX", "translateY", "scale"]) {
      const values = frames.map((f) => (key === "opacity" ? (f.opacity as number | undefined) : num(String(f.transform ?? ""), key)) ?? null);
      if (values.length > 0 && values.every((v) => v !== null)) out[key] = values as number[];
    }
    return out;
  };
  for (const type of Object.keys(spec.types)) {
    it(`${type} matches the spec`, async () => {
      const { transitionFrames } = await import("./transitions");
      const frames = transitionFrames(type as never);
      expect(read(frames.in)).toEqual(Array.isArray(spec.types[type].in) ? {} : spec.types[type].in);
      expect(read(frames.out)).toEqual(Array.isArray(spec.types[type].out) ? {} : spec.types[type].out);
    });
  }
});
