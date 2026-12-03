import { describe, expect, it } from "vitest";
import { assignment, connectedCount, connectionText, sortScreens, toggleId } from "./tokens";
import type { Carousel } from "./types";

const carousel = (id: string, name: string): Carousel => ({
  id,
  name,
  active: true,
  orientation: "any",
  transition: { type: "fade", durationMs: 600 },
  items: [],
  groupIds: [],
  ownerId: "u",
  ownerName: "U",
  mine: true,
  canManage: true,
});
const carousels = [carousel("a", "Tienda"), carousel("b", "Promo")];

describe("token assignment", () => {
  it("null means every playlist", () => {
    expect(assignment({ carouselIds: null }, carousels)).toEqual({ all: true, names: [], missing: 0 });
  });
  it("lists the names of the assigned playlists, in the token's order", () => {
    expect(assignment({ carouselIds: ["b", "a"] }, carousels)).toEqual({ all: false, names: ["Promo", "Tienda"], missing: 0 });
  });
  it("an empty list is not 'all', and unknown ids are counted as missing", () => {
    expect(assignment({ carouselIds: [] }, carousels)).toEqual({ all: false, names: [], missing: 0 });
    expect(assignment({ carouselIds: ["a", "gone"] }, carousels)).toEqual({ all: false, names: ["Tienda"], missing: 1 });
  });
  it("toggles without mutating", () => {
    const ids = ["a"];
    expect(toggleId(ids, "b")).toEqual(["a", "b"]);
    expect(toggleId(ids, "a")).toEqual([]);
    expect(ids).toEqual(["a"]);
  });
  it("counts the screens connected with a token", () => {
    const players = [{ tokenId: "t1" }, { tokenId: null }, { tokenId: "t1" }, { tokenId: "t2" }];
    expect(connectedCount("t1", players)).toBe(2);
    expect(connectedCount("zzz", players)).toBe(0);
  });
});

describe("sortScreens", () => {
  const tokens = [{ id: "a", name: "Terraza" }, { id: "b", name: "Entrada" }, { id: "c", name: "Barra" }];
  it("connected screens come first, then by name", () => {
    expect(sortScreens(tokens, [{ tokenId: "a" }]).map((x) => x.id)).toEqual(["a", "c", "b"]);
  });
  it("does not change the input", () => {
    sortScreens(tokens, []);
    expect(tokens.map((x) => x.id)).toEqual(["a", "b", "c"]);
  });
});

describe("connectionText", () => {
  it("is the address and the token, one per line, without a trailing slash", () => {
    expect(connectionText("http://h:8080/", "rs_x")).toBe("http://h:8080\nrs_x");
  });
});
