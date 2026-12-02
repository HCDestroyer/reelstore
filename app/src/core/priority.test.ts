import { describe, expect, it } from "vitest";
import { ManifestError, parseManifest } from "./manifest";
import { manifestQuery } from "./playlists";
import { activePriority, effectivePlaylist, PRIORITY_CAROUSEL, priorityPlayItem, takeoverChange } from "./priority";
import { socketUrl } from "./socket";
import type { Manifest, PriorityStream } from "./types";

const fade = { type: "fade", durationMs: 500 };
const prio = (over: Partial<PriorityStream> = {}): PriorityStream => ({ id: "p1", type: "stream", name: "Evento", protocol: "rtmp", via: "server", url: "/live/p1/index.m3u8", interrupt: "now", rank: 5, ...over });
const base = { version: "v", orientation: "landscape", carousels: [{ id: "c", name: "C", transition: fade, items: [] }] };

describe("priority in the manifest", () => {
  it("is only asked for when the screen accepts it", () => {
    expect(manifestQuery("landscape", [], true).toString()).toBe("orientation=landscape&caps=stream%2Cpriority");
    expect(manifestQuery("landscape", [], false).toString()).toBe("orientation=landscape&caps=stream");
    expect(socketUrl("http://h:1", "t", "landscape", [], true)).toContain("caps=stream%2Cpriority");
  });
  it("is read when present, and absent from older servers", () => {
    expect(parseManifest(base).priority).toBeUndefined();
    expect(parseManifest({ ...base, priority: null }).priority).toBeNull();
    const parsed = parseManifest({ ...base, priority: prio({ interrupt: "after-item", rank: 7 }) });
    expect(parsed.priority).toMatchObject({ id: "p1", interrupt: "after-item", rank: 7, via: "server" });
  });
  it.each([
    ["an unknown way to interrupt", { interrupt: "whenever" }],
    ["a rank that is not a whole number", { rank: 1.5 }],
    ["an address that does not fit how it is delivered", { via: "server", url: "https://evil.example/x.m3u8" }],
  ])("rejects %s", (_name, over) => {
    expect(() => parseManifest({ ...base, priority: { ...prio(), ...over } })).toThrow(ManifestError);
  });
});

describe("obeying a priority", () => {
  const manifest = (priority: PriorityStream | null): Manifest => ({ ...(base as Manifest), priority });
  it("applies unless it failed recently", () => {
    expect(activePriority(manifest(prio()), 0, 1000)?.id).toBe("p1");
    expect(activePriority(manifest(prio()), 5000, 1000)).toBeNull();
    expect(activePriority(manifest(prio()), 5000, 5000)?.id).toBe("p1");
    expect(activePriority(manifest(null), 0, 1000)).toBeNull();
    expect(activePriority(null, 0, 1000)).toBeNull();
  });
  it("replaces the playlist alone, and gives it back when it ends", () => {
    const item = priorityPlayItem(prio(), "server", 600);
    expect(item.carouselId).toBe(PRIORITY_CAROUSEL);
    expect(effectivePlaylist([], item)).toEqual([item]);
    const normal = [{ ...item, key: "n" }];
    expect(effectivePlaylist(normal, null)).toBe(normal);
  });
  it("follows the screen's own transition choice", () => {
    expect(priorityPlayItem(prio(), "server", 600).transition.type).toBe("fade");
    expect(priorityPlayItem(prio(), "none", 600).transition).toEqual({ type: "none", durationMs: 0 });
    expect(priorityPlayItem(prio(), "zoom", 900).transition).toEqual({ type: "zoom", durationMs: 900 });
  });
  it("changes over at once when it ends or says 'now', and waits when it says 'after-item'", () => {
    expect(takeoverChange(null, prio())).toBe(true);
    expect(takeoverChange(null, prio({ interrupt: "after-item" }))).toBe(false);
    expect(takeoverChange(prio(), null)).toBe(true);
    expect(takeoverChange(prio(), prio())).toBe(false);
    expect(takeoverChange(prio({ id: "a" }), prio({ id: "b" }))).toBe(true);
    expect(takeoverChange(null, null)).toBe(false);
  });
});
