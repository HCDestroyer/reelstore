import { describe, expect, it } from "vitest";
import { changedKeys, changedSections, SECTION_OF, type Draft } from "./draft";

const base: Draft = {
  serverUrl: "http://h:8080",
  token: "t",
  orientation: "landscape",
  carouselIds: ["a", "b"],
  acceptPriority: true,
  pollSeconds: 60,
  showControls: false,
  muted: true,
  showDots: false,
  transitionMode: "server",
  forcedTransitionMs: 600,
  imageSeconds: 10,
  pin: "",
  theme: "system",
  autostart: false,
};

describe("draft", () => {
  it("nothing changed means nothing to save", () => {
    expect(changedKeys(base, { ...base, carouselIds: ["a", "b"] })).toEqual([]);
  });

  it("lists what changed, arrays by value", () => {
    const keys = changedKeys(base, { ...base, serverUrl: "http://x", carouselIds: ["a"], muted: false });
    expect(keys.sort()).toEqual(["carouselIds", "muted", "serverUrl"]);
  });

  it("groups the changes by section", () => {
    expect([...changedSections(["serverUrl", "muted", "showDots", "pin"])].sort()).toEqual(["conexion", "reproduccion", "seguridad"]);
  });

  it("every setting belongs to a section", () => {
    for (const key of Object.keys(base)) expect(SECTION_OF[key as keyof Draft]).toBeTruthy();
  });
});
