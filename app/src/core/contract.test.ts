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
