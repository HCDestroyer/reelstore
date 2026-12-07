import { describe, expect, it } from "vitest";
import { categoryCounts, drawable, filterAnimations, paramValues } from "./animations";
import type { AnimationParam } from "./types";

const params: AnimationParam[] = [
  { id: "local", label: "Local", type: "text", default: "LOCAL" },
  { id: "color", label: "Color", type: "color", default: "#5b4bf0" },
  { id: "n", label: "N", type: "number", default: 3 },
];

describe("paramValues", () => {
  it("uses what was filled in and the default for the rest, and ignores what is not declared", () => {
    expect(paramValues(params, { local: "TIGRES", nope: "x", n: 0 })).toEqual({ local: "TIGRES", color: "#5b4bf0", n: 0 });
    expect(paramValues(params, undefined)).toEqual({ local: "LOCAL", color: "#5b4bf0", n: 3 });
  });
  it("does not read inherited names", () => {
    expect(paramValues([{ id: "toString", label: "x", type: "text", default: "d" }], {})).toEqual({ toString: "d" });
  });
});

describe("drawable", () => {
  it("names the parameters p.<id> as the output page expects", () => {
    const d = drawable({ elements: [], motions: { in: null, out: null, loop: null, events: {} }, rules: [], params, weight: "light", id: "a1", rev: 4 }, { local: "X" });
    expect(d).toMatchObject({ type: "animation", animationId: "a1", rev: 4, params: { "p.local": "X", "p.color": "#5b4bf0", "p.n": 3 } });
  });
});

describe("image parameters", () => {
  const withImage: AnimationParam[] = [{ id: "foto", label: "Foto", type: "image", default: null }, { id: "t", label: "T", type: "text", default: "x" }];
  const base = { elements: [], motions: { in: null, out: null, loop: null, events: {} }, rules: [], weight: "light" as const };
  it("turns the chosen picture into an address, and none into nothing", () => {
    const url = (id: string) => (id === "m1" ? "/media/m1.png" : null);
    expect(drawable({ ...base, params: withImage }, { foto: "m1" }, url).images).toEqual({ "p.foto": "/media/m1.png" });
    expect(drawable({ ...base, params: withImage }, {}, url).images).toEqual({});
    expect(drawable({ ...base, params: withImage }, { foto: "gone" }, url).images).toEqual({});
  });
  it("keeps the picture out of the text variables", () => {
    expect(drawable({ ...base, params: withImage }, { foto: "m1", t: "hola" }, () => "/x").params).toEqual({ "p.t": "hola" });
  });
});

describe("team parameters", () => {
  const params: AnimationParam[] = [{ id: "local", label: "Local", type: "team", default: "LOCAL", color: "#112233" }];
  const base = { elements: [], motions: { in: null, out: null, loop: null, events: {} }, rules: [], weight: "light" as const, params };
  const team = { id: "t1", name: "Tigres FC", short: "TIG", color: "#ff8800", color2: "#000000", logoMediaId: "m1" } as never;
  it("uses the team when one is chosen: name, short name, colours and crest", () => {
    const d = drawable(base, { localTeam: "t1", local: "ignored" }, (id) => `/media/${id}.png`, [team]);
    expect(d.params).toMatchObject({ "p.local": "Tigres FC", "p.local.short": "TIG", "p.local.color": "#ff8800", "p.local.color2": "#000000" });
    expect(d.images).toEqual({ "p.local.logo": "/media/m1.png" });
  });
  it("falls back to the typed name, its first letters and the design's colour", () => {
    const d = drawable(base, { local: "Leones del Norte" }, undefined, [team]);
    expect(d.params).toMatchObject({ "p.local": "Leones del Norte", "p.local.short": "LEO", "p.local.color": "#112233", "p.local.color2": "#ffffff" });
    expect(d.images).toEqual({});
    expect(drawable(base, {}, undefined, []).params["p.local"]).toBe("LOCAL");
  });
  it("a team that no longer exists falls back too", () => {
    expect(drawable(base, { localTeam: "gone" }, undefined, [team]).params["p.local"]).toBe("LOCAL");
  });
});

describe("filterAnimations / categoryCounts", () => {
  const list = [
    { name: "Marcador · barra clásica", description: "Equipos a los lados", category: "marcador" as const },
    { name: "Tercio inferior", description: "Nombre y cargo", category: "tercio" as const },
    { name: "Etiqueta", description: "Entrada con rebote", category: "logo" as const },
  ];
  it("filters by category and by text ignoring accents and case", () => {
    expect(filterAnimations(list, "all", "").length).toBe(3);
    expect(filterAnimations(list, "tercio", "").map((a) => a.name)).toEqual(["Tercio inferior"]);
    expect(filterAnimations(list, "all", "CLASICA").map((a) => a.category)).toEqual(["marcador"]);
    expect(filterAnimations(list, "all", "zzz")).toEqual([]);
  });
  it("counts only the categories that have something", () => {
    expect(categoryCounts(list).map((c) => c.category)).toEqual(["marcador", "tercio", "logo"]);
  });
});
