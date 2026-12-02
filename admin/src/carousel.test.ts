import { describe, expect, it } from "vitest";
import { emptyForm, formFrom, moveItem, toDraft, validateForm, type CarouselForm } from "./carousel";
import { formatBytes, formatDuration, isAccepted } from "./format";
import { hasSession } from "./store/session";

const item = (mediaId: string, seconds = "") => ({ key: Math.random(), mediaId, seconds, transition: null });

describe("carousel form", () => {
  it("requires a name and sane durations", () => {
    const form: CarouselForm = { ...emptyForm(), name: " ", items: [item("a", "0"), item("b", "abc"), item("c", "601"), item("d", "5"), item("e")] };
    expect(validateForm(form)).toEqual(["name", { item: 0 }, { item: 1 }, { item: 2 }]);
    expect(validateForm({ ...form, name: "Shop", items: [item("d", "5"), item("e")] })).toEqual([]);
  });

  it("builds the request the server expects", () => {
    const form: CarouselForm = {
      ...emptyForm(),
      name: "  Shop ",
      orientation: "portrait",
      active: false,
      items: [
        item("a"),
        { key: 1, mediaId: "b", seconds: "7.5", transition: { type: "slide-left", durationMs: 400.4 } },
        { key: 2, mediaId: "c", seconds: " ", transition: { type: "none", durationMs: 900 } },
      ],
    };
    expect(toDraft(form)).toEqual({
      name: "Shop",
      active: false,
      orientation: "portrait",
      transition: { type: "fade", durationMs: 600 },
      groupIds: [],
      items: [
        { mediaId: "a" },
        { mediaId: "b", durationMs: 7500, transition: { type: "slide-left", durationMs: 400 } },
        { mediaId: "c", transition: { type: "none", durationMs: 0 } },
      ],
    });
  });

  it("round-trips a server playlist through the form", () => {
    const brief = { id: "a", name: "a", filename: "a.png", type: "image" as const, size: 1 };
    const carousel = {
      id: "x",
      name: "Shop",
      active: true,
      orientation: "any" as const,
      transition: { type: "zoom" as const, durationMs: 300 },
      groupIds: ["g1"],
      ownerId: "u1",
      ownerName: "Ana",
      mine: true,
      canManage: true,
      items: [{ mediaId: "a", durationMs: 8000, transition: { type: "fade" as const, durationMs: 200 }, media: brief, stream: null }, { mediaId: "a", media: brief, stream: null }],
    };
    expect(toDraft(formFrom(carousel))).toEqual({
      name: "Shop",
      active: true,
      orientation: "any",
      transition: { type: "zoom", durationMs: 300 },
      groupIds: ["g1"],
      items: [{ mediaId: "a", durationMs: 8000, transition: { type: "fade", durationMs: 200 } }, { mediaId: "a" }],
    });
    const keys = formFrom(carousel).items.map((i) => i.key);
    expect(new Set(keys).size).toBe(2); // the same media twice gets two keys
  });

  it("a playlist can hold live streams next to files, and each keeps what it is", () => {
    const live = { id: "s1", name: "Entrada", protocol: "rtmp" as const, via: "server" as const };
    const carousel = {
      id: "x",
      name: "Mixta",
      active: true,
      orientation: "landscape" as const,
      transition: { type: "fade" as const, durationMs: 600 },
      groupIds: [],
      ownerId: "u1",
      ownerName: "Ana",
      mine: true,
      canManage: true,
      items: [
        { mediaId: "a", media: { id: "a", name: "a", filename: "a.png", type: "image" as const, size: 1 }, stream: null },
        { streamId: "s1", durationMs: 30000, media: null, stream: live },
      ],
    };
    const form = formFrom(carousel);
    expect(form.items.map((i) => [i.mediaId, i.streamId])).toEqual([["a", undefined], [undefined, "s1"]]);
    expect(toDraft(form).items).toEqual([{ mediaId: "a" }, { streamId: "s1", durationMs: 30000 }]);
    // An item is one thing or the other: a stream item never carries a mediaId.
    expect(Object.keys(toDraft(form).items[1]!)).not.toContain("mediaId");
  });

  it("validates the seconds of streams like those of images", () => {
    const form: CarouselForm = { ...emptyForm(), name: "x", items: [{ key: 1, streamId: "s", seconds: "0", transition: null }, { key: 2, streamId: "s", seconds: "30", transition: null }] };
    expect(validateForm(form)).toEqual([{ item: 0 }]);
  });

  it("moves items without leaving the list", () => {
    expect(moveItem([1, 2, 3], 1, -1)).toEqual([2, 1, 3]);
    expect(moveItem([1, 2, 3], 1, 1)).toEqual([1, 3, 2]);
    expect(moveItem([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
    expect(moveItem([1, 2, 3], 2, 1)).toEqual([1, 2, 3]);
  });
});

describe("helpers", () => {
  it("formats sizes and durations", () => {
    expect(formatBytes(500)).toBe("500 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(5 * 1024 ** 3)).toBe("5.0 GB");
    expect(formatDuration(42)).toBe("42 s");
    expect(formatDuration(150)).toBe("2 min");
    expect(formatDuration(3 * 3600 + 120)).toBe("3 h 2 min");
    expect(formatDuration(5 * 86400)).toBe("5 d");
  });
  it("accepts the same extensions as the server, in any case", () => {
    expect(isAccepted("Promo.MP4")).toBe(true);
    expect(isAccepted("a.webp")).toBe(true);
    expect(isAccepted("notes.txt")).toBe(false);
    expect(isAccepted("noext")).toBe(false);
  });
  it("a session counts only until it expires", () => {
    expect(hasSession({ token: "t", expiresAt: Date.now() + 1000 })).toBe(true);
    expect(hasSession({ token: "t", expiresAt: Date.now() - 1 })).toBe(false);
    expect(hasSession({ token: "", expiresAt: Date.now() + 1000 })).toBe(false);
  });
});
