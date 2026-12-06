import { describe, expect, it } from "vitest";
import { anyConverting, mediaNotice, countViews, filterMedia, previewSeconds, splitManageable, type LibraryQuery } from "./library";
import type { Media } from "./types";

let n = 0;
const media = (over: Partial<Media>): Media => ({
  id: `m${++n}`,
  filename: "f.png",
  name: "f",
  type: "image",
  size: 10,
  sha256: "",
  uploadedAt: `2026-01-0${n % 9 || 1}T00:00:00Z`,
  ownerId: "me",
  ownerName: "Yo",
  categoryId: null,
  categoryName: null,
  groupIds: [],
  usedIn: 0,
  mine: true,
  canManage: true,
  ...over,
});

const library = [
  media({ id: "a", name: "Promo verano", type: "video", size: 500, categoryId: "c1", uploadedAt: "2026-03-01T00:00:00Z" }),
  media({ id: "b", name: "Logo", size: 5, categoryId: "c1", uploadedAt: "2026-02-01T00:00:00Z" }),
  media({ id: "c", name: "Sin clasificar", size: 50, uploadedAt: "2026-01-01T00:00:00Z" }),
  media({ id: "d", name: "Oferta de otro", type: "video", size: 900, mine: false, canManage: false, ownerId: "x", uploadedAt: "2026-04-01T00:00:00Z" }),
];
const q = (over: Partial<LibraryQuery> = {}): LibraryQuery => ({ search: "", type: "all", view: "all", sort: "new", ...over });
const ids = (list: Media[]) => list.map((m) => m.id);

describe("library filtering", () => {
  it("shows everything newest first by default", () => {
    expect(ids(filterMedia(library, q()))).toEqual(["d", "a", "b", "c"]);
  });
  it("filters by category, uncategorised and shared-with-me; the other person's files never count as mine", () => {
    expect(ids(filterMedia(library, q({ view: { category: "c1" } })))).toEqual(["a", "b"]);
    expect(ids(filterMedia(library, q({ view: "uncategorized" })))).toEqual(["c"]);
    expect(ids(filterMedia(library, q({ view: "shared" })))).toEqual(["d"]);
  });
  it("searches the display name and the file name, ignoring case", () => {
    expect(ids(filterMedia(library, q({ search: "  PROMO " })))).toEqual(["a"]);
    expect(ids(filterMedia([media({ id: "z", name: "x", filename: "cartel.JPG" })], q({ search: "cartel" })))).toEqual(["z"]);
    expect(filterMedia(library, q({ search: "nothing" }))).toEqual([]);
  });
  it("filters by type and combines filters", () => {
    expect(ids(filterMedia(library, q({ type: "video" })))).toEqual(["d", "a"]);
    expect(ids(filterMedia(library, q({ type: "video", view: { category: "c1" } })))).toEqual(["a"]);
  });
  it("sorts by name (natural, accent-insensitive) and by size", () => {
    expect(ids(filterMedia(library, q({ sort: "name" })))).toEqual(["b", "d", "a", "c"]);
    expect(ids(filterMedia(library, q({ sort: "size" })))).toEqual(["d", "a", "c", "b"]);
    const files = [media({ id: "10", name: "Foto 10" }), media({ id: "2", name: "Foto 2" }), media({ id: "1", name: "Álbum" })];
    expect(ids(filterMedia(files, q({ sort: "name" })))).toEqual(["1", "2", "10"]);
  });
  it("does not modify the list it is given", () => {
    const copy = [...library];
    filterMedia(library, q({ sort: "size" }));
    expect(library).toEqual(copy);
  });
});

describe("library counters and bulk actions", () => {
  it("counts every view", () => {
    const c = countViews(library);
    expect(c.all).toBe(4);
    expect(c.uncategorized).toBe(1);
    expect(c.shared).toBe(1);
    expect(c.perCategory.get("c1")).toBe(2);
  });
  it("bulk actions only touch what the person can manage, and say how many were skipped", () => {
    const { mine, skipped } = splitManageable(library, new Set(["a", "d", "c"]));
    expect(ids(mine)).toEqual(["a", "c"]);
    expect(skipped).toBe(1);
  });
  it("preview durations default to 10 s and never drop below 1 s", () => {
    expect(previewSeconds(undefined)).toBe(10);
    expect(previewSeconds(7500)).toBe(8);
    expect(previewSeconds(100)).toBe(1);
  });
});

describe("mediaNotice", () => {
  const v = (extra: object) => ({ type: "video", ...extra }) as never;
  it("says what a person should know about a video file", () => {
    expect(mediaNotice({ type: "image" } as never)).toBeNull();
    expect(mediaNotice(v({}))).toBeNull();
    expect(mediaNotice(v({ processing: "checking" }))).toEqual({ kind: "checking" });
    expect(mediaNotice(v({ processing: "converting" }))).toEqual({ kind: "converting" });
    expect(mediaNotice(v({ processing: "failed", processingNote: "no video stream" }))).toEqual({ kind: "failed", note: "no video stream" });
    expect(mediaNotice(v({ processing: "unavailable" }))).toEqual({ kind: "unavailable" });
    expect(mediaNotice(v({ convertedFrom: "hevc" }))).toEqual({ kind: "converted", note: undefined });
    expect(mediaNotice(v({ convertedFrom: "prores", alpha: false, processingNote: "Se perdió la transparencia" }))).toEqual({ kind: "converted", note: "Se perdió la transparencia" });
    expect(mediaNotice(v({ alpha: true }))).toEqual({ kind: "alpha" });
  });
  it("polls only while something is converting", () => {
    expect(anyConverting([{ processing: null }, { processing: "failed" }])).toBe(false);
    expect(anyConverting([{ processing: null }, { processing: "converting" }])).toBe(true);
    expect(anyConverting([{ processing: "checking" }])).toBe(true);
    expect(anyConverting([])).toBe(false);
  });
});
