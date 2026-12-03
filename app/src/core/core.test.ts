import { describe, expect, it } from "vitest";
import { planSync } from "./cache";
import { isValidServerUrl, normalizeServerUrl, resolveUrl, withToken } from "./http";
import { ManifestError, parseManifest } from "./manifest";
import { buildPlaylist, indexAfter, nextIndex, prevIndex, relocate, wantedItems } from "./playlist";
import { manifestQuery, parsePlaylists } from "./playlists";
import { reconnectDelay, socketUrl } from "./socket";
import { transitionFrames } from "./transitions";
import { TRANSITION_TYPES, type Manifest } from "./types";

const sha = (c: string) => c.repeat(64);
const item = (id: string, c: string, extra = {}) => ({ id, type: "video" as const, url: `/media/${id}.mp4`, sha256: sha(c), size: 10, ...extra });
const fade = { type: "fade" as const, durationMs: 600 };

const manifest: Manifest = {
  version: "v1",
  orientation: "landscape",
  carousels: [
    { id: "A", name: "A", transition: fade, items: [item("a1", "1"), item("a2", "2", { durationMs: 3000, transition: { type: "zoom", durationMs: 300 } })] },
    { id: "B", name: "B", transition: { type: "slide-left", durationMs: 400 }, items: [item("b1", "3"), item("a1", "1")] },
  ],
};
const options = { transitionMode: "server" as const, forcedTransitionMs: 700, imageMs: 10_000 };

describe("buildPlaylist", () => {
  it("plays carousels one after another and gives each slot a unique key", () => {
    const list = buildPlaylist(manifest, options);
    expect(list.map((i) => i.id)).toEqual(["a1", "a2", "b1", "a1"]);
    expect(new Set(list.map((i) => i.key)).size).toBe(4);
  });

  it("applies server transitions: item overrides carousel", () => {
    const list = buildPlaylist(manifest, options);
    expect(list[0]?.transition).toEqual(fade);
    expect(list[1]?.transition).toEqual({ type: "zoom", durationMs: 300 });
    expect(list[2]?.transition).toEqual({ type: "slide-left", durationMs: 400 });
  });

  it("a forced transition overrides all of them; none has no duration", () => {
    const forced = buildPlaylist(manifest, { ...options, transitionMode: "zoom" });
    expect(forced.every((i) => i.transition.type === "zoom" && i.transition.durationMs === 700)).toBe(true);
    const none = buildPlaylist(manifest, { ...options, transitionMode: "none" });
    expect(none.every((i) => i.transition.durationMs === 0)).toBe(true);
  });

  it("fills in the image duration default", () => {
    const list = buildPlaylist(manifest, options);
    expect(list[0]?.durationMs).toBe(10_000);
    expect(list[1]?.durationMs).toBe(3000);
  });

  it("skips media that is not on the device yet", () => {
    const list = buildPlaylist(manifest, { ...options, ready: new Set([sha("1"), sha("3")]) });
    expect(list.map((i) => i.id)).toEqual(["a1", "b1", "a1"]);
  });

  it("is empty without a manifest", () => {
    expect(buildPlaylist(null, options)).toEqual([]);
  });
});

describe("navigation", () => {
  it("wraps around in both directions", () => {
    expect(nextIndex(2, 3)).toBe(0);
    expect(prevIndex(0, 3)).toBe(2);
    expect(nextIndex(0, 0)).toBe(0);
  });

  it("relocates by slot, then by media, then by position", () => {
    const before = buildPlaylist(manifest, options);
    const current = before[2]; // b1
    const trimmed = buildPlaylist(manifest, { ...options, ready: new Set([sha("1"), sha("3")]) });
    expect(relocate(trimmed, current, 2)).toBe(1); // same key still exists at a different position
    const other = buildPlaylist({ ...manifest, carousels: [{ ...manifest.carousels[0]!, id: "Z" }] }, options);
    expect(relocate(other, current, 2)).toBe(1); // b1 gone; position kept (clamped to the new length)
    expect(relocate([], current, 2)).toBe(0);
  });

  it("continues after the current item, or with whatever replaced it", () => {
    const list = buildPlaylist(manifest, options);
    expect(indexAfter(list, list[1]!, 1)).toBe(2);
    expect(indexAfter(list, list[3]!, 3)).toBe(0);
    const trimmed = list.slice(0, 2);
    expect(indexAfter(trimmed, list[3]!, 3)).toBe(1); // removed: clamped to the last position
    expect(indexAfter([], list[0]!, 0)).toBe(0);
  });

  it("after an insertion before the item on screen it continues after the SAME media, not with it again", () => {
    const before = buildPlaylist(manifest, options);
    const current = before[1]!; // a2
    const inserted = buildPlaylist(
      { ...manifest, carousels: [{ ...manifest.carousels[0]!, items: [item("z", "9"), ...manifest.carousels[0]!.items] }, ...manifest.carousels.slice(1)] },
      options,
    );
    const at = inserted.findIndex((i) => i.id === "a2");
    expect(inserted[at]!.key).not.toBe(current.key); // its slot key changed with the insertion
    expect(indexAfter(inserted, current, 1)).toBe((at + 1) % inserted.length);
  });

  it("a media shared by two carousels is wanted once", () => {
    expect(wantedItems(manifest).map((i) => i.id)).toEqual(["a1", "a2", "b1"]);
  });
});

describe("planSync", () => {
  it("downloads what is missing and removes what nobody uses", () => {
    const wanted = wantedItems(manifest);
    const plan = planSync(wanted, new Set([sha("1"), sha("9")]));
    expect(plan.download.map((i) => i.id)).toEqual(["a2", "b1"]);
    expect(plan.remove).toEqual([sha("9")]);
  });
});

describe("parseManifest", () => {
  const raw = JSON.parse(JSON.stringify(manifest));
  it("accepts what the server sends", () => {
    expect(parseManifest(raw)).toEqual(manifest);
  });
  it.each([
    ["not an object", null],
    ["bad orientation", { ...raw, orientation: "square" }],
    ["no version", { ...raw, version: "" }],
    ["bad sha", { ...raw, carousels: [{ ...raw.carousels[0], items: [{ ...raw.carousels[0].items[0], sha256: "xyz" }] }] }],
    ["absolute url", { ...raw, carousels: [{ ...raw.carousels[0], items: [{ ...raw.carousels[0].items[0], url: "http://evil/x" }] }] }],
    ["bad transition", { ...raw, carousels: [{ ...raw.carousels[0], transition: { type: "spin", durationMs: 1 } }] }],
  ])("rejects %s", (_name, value) => {
    expect(() => parseManifest(value)).toThrow(ManifestError);
  });
});

describe("server address", () => {
  it("normalises what people type", () => {
    expect(normalizeServerUrl("192.168.1.10:8080")).toBe("http://192.168.1.10:8080");
    expect(normalizeServerUrl(" https://ads.example.com/ ")).toBe("https://ads.example.com");
    expect(normalizeServerUrl("http://host:8080/base//")).toBe("http://host:8080/base");
  });
  it("rejects what is not an address", () => {
    expect(isValidServerUrl("")).toBe(false);
    expect(isValidServerUrl("ftp://host")).toBe(false);
    expect(isValidServerUrl("http://")).toBe(false);
  });
  it("builds URLs", () => {
    expect(resolveUrl("http://h:1/", "/media/a.mp4")).toBe("http://h:1/media/a.mp4");
    expect(withToken("http://h/m.mp4", "a b")).toBe("http://h/m.mp4?token=a%20b");
    expect(withToken("http://h/m.mp4?x=1", "t")).toBe("http://h/m.mp4?x=1&token=t");
    expect(withToken("http://h/m.mp4", "")).toBe("http://h/m.mp4");
  });
});

describe("socket", () => {
  it("backs off exponentially up to 30 s, with bounded spread", () => {
    expect(reconnectDelay(0, 0)).toBe(1000);
    expect(reconnectDelay(3, 0)).toBe(8000);
    expect(reconnectDelay(20, 0)).toBe(30_000);
    expect(reconnectDelay(20, 1)).toBe(37_500);
  });
  it("uses ws/wss and passes orientation and token", () => {
    expect(socketUrl("http://h:8080", "t k", "portrait")).toBe("ws://h:8080/ws?orientation=portrait&caps=stream&token=t+k");
    expect(socketUrl("https://h", "", "landscape")).toBe("wss://h/ws?orientation=landscape&caps=stream");
  });
});

describe("transitions", () => {
  it("has frames for every type, and none for 'none'", () => {
    for (const type of TRANSITION_TYPES) {
      const frames = transitionFrames(type);
      expect(frames.in.length === 0).toBe(type === "none");
      expect(frames.out.length === 0).toBe(type === "none");
    }
  });
});

describe("playlist selection", () => {
  it("asks for the chosen playlists only when there is a choice", () => {
    expect(manifestQuery("landscape", []).toString()).toBe("orientation=landscape&caps=stream");
    expect(manifestQuery("portrait", ["a", "b"]).toString()).toBe("orientation=portrait&caps=stream&carousels=a%2Cb");
  });
  it("puts the choice in the WebSocket address too", () => {
    expect(socketUrl("http://h:1", "t", "landscape", ["a", "b"])).toBe("ws://h:1/ws?orientation=landscape&caps=stream&carousels=a%2Cb&token=t");
    expect(socketUrl("http://h:1", "", "landscape")).toBe("ws://h:1/ws?orientation=landscape&caps=stream");
  });
  it("accepts the server's list and drops malformed entries", () => {
    expect(
      parsePlaylists([
        { id: "a", name: "Tienda", orientation: "landscape", items: 3 },
        { id: "b", name: "Todas", orientation: "any", items: 1 },
        { id: 5, name: "bad" },
        null,
        { id: "c", name: "Sin formato", orientation: "weird" },
      ]),
    ).toEqual([
      { id: "a", name: "Tienda", orientation: "landscape", items: 3 },
      { id: "b", name: "Todas", orientation: "any", items: 1 },
      { id: "c", name: "Sin formato", orientation: "any", items: 0 },
    ]);
    expect(() => parsePlaylists({})).toThrow();
  });
});

describe("live streams", () => {
  const stream = (over = {}) => ({ id: "s1", type: "stream" as const, name: "Entrada", protocol: "rtmp" as const, via: "server" as const, url: "/live/s1/index.m3u8", ...over });
  const withStream: Manifest = {
    version: "v2",
    orientation: "landscape",
    carousels: [{ id: "L", name: "Vivo", transition: fade, items: [item("a1", "1"), stream({ durationMs: 20_000 }), stream({ id: "s2", via: "direct", protocol: "hls", url: "https://cdn.example/a/index.m3u8" })] }],
  };

  it("accepts stream items from the server and keeps files as they were", () => {
    const parsed = parseManifest(JSON.parse(JSON.stringify(withStream)));
    expect(parsed.carousels[0]!.items.map((i) => i.type)).toEqual(["video", "stream", "stream"]);
    expect(parsed).toEqual(withStream);
  });

  it.each([
    ["unknown protocol", { protocol: "ftp" }],
    ["unknown delivery", { via: "pigeon" }],
    ["a server stream with an outside address", { via: "server", url: "https://evil.example/x.m3u8" }],
    ["a direct stream with a path instead of an address", { via: "direct", url: "/live/x/index.m3u8" }],
    ["a direct stream with a non-http address", { via: "direct", url: "file:///etc/passwd" }],
    ["a missing name", { name: undefined }],
    ["a bad duration", { durationMs: 0 }],
  ])("rejects %s", (_name, change) => {
    const raw = JSON.parse(JSON.stringify(withStream));
    Object.assign(raw.carousels[0].items[1], change);
    expect(() => parseManifest(raw)).toThrow(ManifestError);
  });

  it("streams are playable without being stored, and only files are downloaded", () => {
    // Nothing on the device yet: the file waits for its download, the streams play.
    const list = buildPlaylist(withStream, { ...options, ready: new Set() });
    expect(list.map((i) => i.type)).toEqual(["stream", "stream"]);
    expect(wantedItems(withStream).map((i) => i.id)).toEqual(["a1"]);
    expect(planSync(wantedItems(withStream), new Set()).download.map((i) => i.id)).toEqual(["a1"]);
  });

  it("a stream gets the default time like an image, and its own when the server says", () => {
    const list = buildPlaylist(withStream, options);
    expect(list.find((i) => i.id === "s1")?.durationMs).toBe(20_000);
    expect(list.find((i) => i.id === "s2")?.durationMs).toBe(10_000);
  });

  it("keeps its place when an update arrives while a stream is playing", () => {
    const before = buildPlaylist(withStream, options);
    const current = before[1]!; // s1
    const edited: Manifest = { ...withStream, carousels: [{ ...withStream.carousels[0]!, items: [stream({ id: "s0" }), ...withStream.carousels[0]!.items] }] };
    const after = buildPlaylist(edited, options);
    expect(after[relocate(after, current, 1)]?.id).toBe("s1");
    expect(new Set(after.map((i) => i.key)).size).toBe(after.length);
  });
});
