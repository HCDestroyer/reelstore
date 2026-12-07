import { describe, expect, it } from "vitest";
import { slideSummary, slidesSummary, parseDuration, spokenDuration, repeatOf, slideMsForVideo, videoOfSlide, previewDraft, previewStatus, filterPickerItems, browserOffsetMin, emptySchedule, localInputToMs, minutesToTime, msToLocalInput, offsetLabel, offsetOptions, scheduleSummary, timeToMinutes, longDuration, triggerLinks, baseProblem, dragZone, draftProblem, durationLabel, emptyOverlayDraft, overlayLinks, resizeZone, timelineBars, toOverlayDraft, windowPixels, zonePixels } from "./overlays";
import type { Media, Sponsor, Overlay, OverlayDraft, OverlayLayer, OverlayZone } from "./types";

const zone = (extra: Partial<OverlayZone> = {}): OverlayZone => ({ id: "z", role: "box", x: 10, y: 20, w: 30, h: 40, fit: "contain", bg: null, radius: 0, opacity: 1, content: null, ...extra });
const layer = (extra: Partial<OverlayLayer> = {}): OverlayLayer => ({
  id: "l",
  name: "Logo",
  format: "custom",
  zones: [zone()],
  slides: [{ id: "s", durationMs: 10_000, contents: {} }],
  timing: { mode: "recurring", delayMs: 0, everyMs: 60_000, gapMs: 0 },
  transition: { in: { type: "fade", durationMs: 600 }, out: { type: "fade", durationMs: 600 } },
  ...extra,
});
const draft = (layers: OverlayLayer[] = [layer()]): OverlayDraft => ({ name: "Partido", canvas: { w: 1920, h: 1080 }, layers, scenes: [] });

describe("dragZone", () => {
  it("moves a zone by a percent", () => {
    expect(dragZone(zone(), 5, -10)).toMatchObject({ x: 15, y: 10 });
  });
  it("lets a zone stick out of the canvas but always keeps a bit of it inside", () => {
    // zone() is 30 x 40: it can go left until only 1 % shows, right until it starts at 99 %
    expect(dragZone(zone(), 500, 500)).toMatchObject({ x: 99, y: 99 });
    expect(dragZone(zone(), -500, -500)).toMatchObject({ x: -29, y: -39 });
    const wide = { ...zone(), w: 150 };
    expect(dragZone(wide, -500, 0).x).toBe(-100); // never more than one canvas away
    expect(dragZone(wide, -30, 0).x).toBe(-20);
  });
  it("snaps to the grid when asked", () => {
    expect(dragZone(zone(), 0.7, 0.2, 1)).toMatchObject({ x: 11, y: 20 });
    expect(dragZone(zone(), 0.7, 0.2, 0)).toMatchObject({ x: 10.7, y: 20.2 });
  });
  it("never changes the size", () => {
    const moved = dragZone(zone(), 3, 3, 1);
    expect([moved.w, moved.h]).toEqual([30, 40]);
  });
});

describe("resizeZone", () => {
  it("resizes from the corner it is dragged by, keeping the opposite corner still", () => {
    expect(resizeZone(zone(), "se", 10, 5)).toMatchObject({ x: 10, y: 20, w: 40, h: 45 });
    expect(resizeZone(zone(), "nw", -5, -5)).toMatchObject({ x: 5, y: 15, w: 35, h: 45 });
    expect(resizeZone(zone(), "e", 10, 99)).toMatchObject({ x: 10, y: 20, w: 40, h: 40 });
    expect(resizeZone(zone(), "n", 99, -10)).toMatchObject({ x: 10, y: 10, w: 30, h: 50 });
  });
  it("never goes below the minimum size, nor beyond one canvas past the edge, nor turns inside out", () => {
    const tiny = resizeZone(zone(), "se", -500, -500);
    expect(tiny.w).toBeGreaterThanOrEqual(1);
    expect(tiny.h).toBeGreaterThanOrEqual(1);
    expect(resizeZone(zone(), "se", 500, 500)).toMatchObject({ w: 190, h: 180 });
    const crossed = resizeZone(zone(), "w", 500, 0);
    expect(crossed.x + crossed.w).toBeCloseTo(40);
    expect(crossed.w).toBeGreaterThanOrEqual(1);
  });
});

describe("pixels", () => {
  it("converts a zone to pixels of the canvas", () => {
    expect(zonePixels(zone({ x: 10, y: 20, w: 30, h: 40 }), { w: 1920, h: 1080 })).toEqual({ x: 192, y: 216, w: 576, h: 432 });
  });
  it("reads the L frame's window: where the programme must be scaled to", () => {
    const l = layer({ zones: [zone({ id: "left", x: 0, y: 0, w: 7, h: 100 }), zone({ id: "window", role: "window", x: 7, y: 0, w: 93, h: 90 })] });
    expect(windowPixels(l, { w: 1920, h: 1080 })).toEqual({ x: 134, y: 0, w: 1786, h: 972 });
    expect(windowPixels(layer(), { w: 1920, h: 1080 })).toBeNull();
  });
});

describe("overlayLinks", () => {
  const keys = { outKey: "ou_abc", ctlKey: "oc_xyz", scoreKey: "os_123" };
  it("builds the three links on the given address", () => {
    expect(overlayLinks("https://tv.example.com/", keys)).toEqual({ output: "https://tv.example.com/o/ou_abc", control: "https://tv.example.com/c/oc_xyz", scorer: "https://tv.example.com/m/os_123" });
  });
  it("adds the chroma colour and the stretch option to the output link only", () => {
    const links = overlayLinks("https://x.test", keys, { chroma: "00FF00", stretch: true });
    expect(links.output).toBe("https://x.test/o/ou_abc?bg=00ff00&fit=stretch");
    expect(links.control).toBe("https://x.test/c/oc_xyz");
  });
  it("ignores a chroma colour that is not 6 hex digits", () => {
    expect(overlayLinks("https://x.test", keys, { chroma: "red" }).output).toBe("https://x.test/o/ou_abc");
    expect(overlayLinks("https://x.test", keys, { target: "camerafi", audioDelayMs: 2000 }).output).toBe("https://x.test/o/ou_abc?para=camerafi&audio=2000");
    expect(overlayLinks("https://x.test", keys, { target: "normal", audioDelayMs: 2000 }).output).toBe("https://x.test/o/ou_abc?audio=2000");
    expect(overlayLinks("https://x.test", keys, { target: "camerafi", audioDelayMs: 9000 }).output).toBe("https://x.test/o/ou_abc?para=camerafi");
    expect(overlayLinks("https://x.test", keys, { target: "camerafi", audioDelayMs: 0 }).output).toBe("https://x.test/o/ou_abc?para=camerafi");
  });
  it("gives no link for a key the person may not see", () => {
    expect(overlayLinks("https://x.test", {})).toEqual({ output: "", control: "", scorer: "" });
  });
  it("warns about an address that cannot work from another device", () => {
    expect(baseProblem("")).toBe("empty");
    expect(baseProblem("tv.example.com")).toBe("invalid");
    expect(baseProblem("ftp://x")).toBe("invalid");
    expect(baseProblem("http://localhost:8080")).toBe("local");
    expect(baseProblem("http://127.0.0.1:8080")).toBe("local");
    expect(baseProblem("https://tv.example.com")).toBeNull();
    expect(baseProblem("http://192.168.1.10:8080")).toBeNull();
  });
});

describe("draftProblem", () => {
  it("accepts a good draft", () => expect(draftProblem(draft())).toBeNull());
  it("asks for a name, for layers' names and for slides", () => {
    expect(draftProblem({ ...draft(), name: "  " })).toBe("name");
    expect(draftProblem(draft([layer({ name: "" })]))).toBe("layerName");
    expect(draftProblem(draft([layer({ slides: [] })]))).toBe("noSlides");
  });
  it("checks durations: at least a second, and 0 (until hidden) only for the last slide of a manual layer", () => {
    const slide = (durationMs: number) => ({ id: String(durationMs), durationMs, contents: {} });
    expect(draftProblem(draft([layer({ slides: [slide(500)] })]))).toBe("duration");
    expect(draftProblem(draft([layer({ slides: [slide(0)] })]))).toBe("duration");
    const manual = { mode: "manual" as const, delayMs: 0, everyMs: 60_000, gapMs: 0 };
    expect(draftProblem(draft([layer({ timing: manual, slides: [slide(0)] })]))).toBeNull();
    expect(draftProblem(draft([layer({ timing: manual, slides: [slide(0), slide(5000)] })]))).toBe("duration");
  });
  it("says when a recurring slide is longer than its period", () => {
    expect(draftProblem(draft([layer({ slides: [{ id: "a", durationMs: 90_000, contents: {} }] })]))).toBe("everyShort");
  });
  it("limits the layers", () => {
    expect(draftProblem(draft(Array.from({ length: 13 }, (_, i) => layer({ id: `l${i}` }))))).toBe("tooMany");
  });
});

describe("display helpers", () => {
  it("writes durations", () => {
    expect([durationLabel(0), durationLabel(5000), durationLabel(60_000), durationLabel(90_000)]).toEqual(["∞", "5 s", "1 min", "1 min 30 s"]);
  });
  it("places the timeline bars in percent of the strip and cuts them at its edges", () => {
    const bars = timelineBars(
      [
        { start: 1000, end: 2000, slide: 0, forced: false },
        { start: 9000, end: 12_000, slide: 1, forced: true },
        { start: 20_000, end: 21_000, slide: 0, forced: false },
      ],
      0,
      10_000,
    );
    expect(bars).toEqual([
      { left: 10, width: 10, forced: false, slide: 0 },
      { left: 90, width: 10, forced: true, slide: 1 },
    ]);
  });
  it("always draws a window, even a very short one", () => {
    expect(timelineBars([{ start: 0, end: 1, slide: 0, forced: false }], 0, 1_000_000)[0]!.width).toBeGreaterThan(0);
  });
});

describe("toOverlayDraft", () => {
  it("keeps what the server accepts and drops what only it owns", () => {
    const stored = { ...draft(), id: "o1", rev: 4, outKey: "ou_x", ctlKey: "oc_x", live: { layers: {}, scene: null }, ownerId: "u", ownerName: "Ana", groupIds: ["g"], mine: true, canManage: true, createdAt: "" } as unknown as Overlay;
    const copy = toOverlayDraft(stored);
    expect(Object.keys(copy).sort()).toEqual(["canvas", "controlTeams", "groupIds", "layers", "name", "scenes"]);
    copy.layers[0]!.name = "Cambiado";
    expect(stored.layers[0]!.name).toBe("Logo"); // a copy, not the same object
  });
  it("starts an empty overlay at 1920x1080", () => expect(emptyOverlayDraft().canvas).toEqual({ w: 1920, h: 1080 }));
});

describe("triggerLinks", () => {
  const layer = (id: string, name: string, extra: Partial<OverlayLayer> = {}) =>
    ({ id, name, format: "custom", zones: [{ id: "z", role: "box" }], slides: [{ id: "s", durationMs: 1000, contents: {} }], timing: { mode: "always", delayMs: 0, everyMs: 1000, gapMs: 0 }, ...extra }) as unknown as OverlayLayer;
  const overlay = (layers: OverlayLayer[], scenes: { id: string; name: string; layers: Record<string, boolean> }[] = []) => ({ ctlKey: "oc_key", layers, scenes });

  it("names a layer by its name when it is unique, escaped, and by its id when two share a name", () => {
    const g = triggerLinks("https://tv.example.com/", overlay([layer("a1", "Banda inferior"), layer("b2", "Logo"), layer("c3", "logo")]));
    expect(g[0]!.links[0]).toEqual({ action: "show", url: "https://tv.example.com/c/oc_key/do/layer/Banda%20inferior/show" });
    expect(g[1]!.links[0]!.url).toContain("/layer/b2/");
    expect(g[2]!.links[0]!.url).toContain("/layer/c3/");
  });
  it("offers next and reset only where they mean something, and text only with a text zone", () => {
    const plain = triggerLinks("http://h", overlay([layer("a", "A")]))[0]!.links.map((l) => l.action);
    expect(plain).toEqual(["show", "hide", "toggle"]);
    const rich = triggerLinks("http://h", overlay([layer("a", "A", { timing: { mode: "recurring", delayMs: 0, everyMs: 1000, gapMs: 0 }, zones: [{ id: "t", role: "text" } as OverlayZone] })]))[0]!.links;
    expect(rich.map((l) => l.action)).toEqual(["show", "hide", "toggle", "next", "reset", "text"]);
    expect(rich[5]!.url.endsWith("/text?text=")).toBe(true);
  });
  it("gives each scoreboard its own addresses when there are several, so one never moves another", () => {
    const board = (id: string, name: string, zones = 1) => layer(id, name, { zones: Array.from({ length: zones }, (_, i) => ({ id: `z${i}`, role: "animation" }) as OverlayZone) });
    const one = triggerLinks("http://h", overlay([board("a", "Marcador A")])).filter((g) => g.kind === "live");
    expect(one).toHaveLength(1);
    expect(one[0]!.links[0]!.url).toBe("http://h/c/oc_key/do/var/VARIABLE?delta=1");
    const two = triggerLinks("http://h", overlay([board("a", "Marcador A"), board("b", "Marcador B")])).filter((g) => g.kind === "live");
    expect(two.map((g) => g.name)).toEqual(["Marcador, relojes y eventos · Marcador A", "Marcador, relojes y eventos · Marcador B"]);
    expect(two[1]!.links.find((l) => l.action === "varAdd")!.url).toBe("http://h/c/oc_key/do/var/VARIABLE?delta=1&layer=Marcador%20B");
    expect(two[1]!.links.find((l) => l.action === "clockStart")!.url).toBe("http://h/c/oc_key/do/clock/RELOJ/start?layer=Marcador%20B");
    const inLayer = triggerLinks("http://h", overlay([board("a", "Doble", 2)])).filter((g) => g.kind === "live");
    expect(inLayer[1]!.links.find((l) => l.action === "event")!.url).toBe("http://h/c/oc_key/do/event/EVENTO?layer=Doble&zone=z1");
  });
  it("adds the scoreboard addresses only when the overlay has an animation", () => {
    expect(triggerLinks("http://h", overlay([layer("a", "A")])).some((g) => g.kind === "live")).toBe(false);
    const withAnimation = triggerLinks("http://h", overlay([layer("a", "A", { zones: [{ id: "z", role: "animation" } as OverlayZone] })]));
    const live = withAnimation.find((g) => g.kind === "live")!;
    expect(live.links.map((l) => l.action)).toEqual(["varAdd", "varSet", "clockStart", "clockStop", "clockReset", "clockSet", "event"]);
    expect(live.links[0]!.url).toBe("http://h/c/oc_key/do/var/VARIABLE?delta=1");
  });
  it("lists the scenes and gives nothing without a control link", () => {
    const g = triggerLinks("http://h", overlay([layer("a", "A")], [{ id: "p", name: "Pausa", layers: {} }]));
    expect(g[1]!).toMatchObject({ kind: "scene", links: [{ action: "scene", url: "http://h/c/oc_key/do/scene/Pausa" }] });
    expect(triggerLinks("http://h", { ctlKey: undefined as unknown as string, layers: [], scenes: [] })).toEqual([]);
  });
});

describe("longDuration", () => {
  it("reads seconds, minutes and hours", () => {
    expect(longDuration(0)).toBe("0 s");
    expect(longDuration(45_400)).toBe("45 s");
    expect(longDuration(725_000)).toBe("12 min 05 s");
    expect(longDuration(3 * 3_600_000 + 2 * 60_000 + 59_000)).toBe("3 h 02 min");
  });
});

describe("calendar schedule helpers", () => {
  it("turns a time on the schedule's own clock into an instant and back, in any zone", () => {
    for (const off of [-300, 0, 330, 840, -840]) {
      const ms = Date.UTC(2026, 11, 7, 20, 30);
      const text = msToLocalInput(ms, off);
      expect(localInputToMs(text, off)).toBe(ms);
    }
    expect(msToLocalInput(Date.UTC(2026, 11, 7, 20, 30), -300)).toBe("2026-12-07T15:30");
    expect(msToLocalInput(null, 0)).toBe("");
    expect(localInputToMs("", 0)).toBeNull();
    expect(localInputToMs("mañana", 0)).toBeNull();
  });
  it("reads and writes the time of day, with 00:00 as the end of the day only for an end", () => {
    expect(minutesToTime(20 * 60 + 5)).toBe("20:05");
    expect(minutesToTime(1440)).toBe("00:00");
    expect(timeToMinutes("22:30")).toBe(1350);
    expect(timeToMinutes("00:00")).toBe(0);
    expect(timeToMinutes("00:00", true)).toBe(1440);
    expect(timeToMinutes("7:5")).toBeNull();
  });
  it("labels zones and offers every half hour plus an odd local one", () => {
    expect(offsetLabel(-300)).toBe("UTC−05:00");
    expect(offsetLabel(330)).toBe("UTC+05:30");
    expect(offsetLabel(0)).toBe("UTC+00:00");
    expect(offsetOptions(0).length).toBe(53);
    expect(offsetOptions(345)).toContain(345);
    expect(emptySchedule(-180)).toEqual({ from: null, to: null, days: [], daily: null, utcOffsetMin: -180 });
    expect(typeof browserOffsetMin()).toBe("number");
  });
  it("summarises a schedule in one line, and says nothing when it limits nothing", () => {
    expect(scheduleSummary(null)).toBe("");
    expect(scheduleSummary(emptySchedule(0))).toBe("");
    expect(scheduleSummary({ from: null, to: null, days: [1, 2, 3, 4, 5], daily: { start: 1200, end: 1320 }, utcOffsetMin: -300 })).toBe("lun a vie · 20:00–22:00 · UTC−05:00");
    expect(scheduleSummary({ from: null, to: null, days: [0, 6], daily: { start: 600, end: 1440 }, utcOffsetMin: 0 })).toBe("dom, sáb · 10:00–24:00 · UTC+00:00");
    expect(scheduleSummary({ from: Date.UTC(2026, 11, 7, 20, 0), to: null, days: [], daily: null, utcOffsetMin: 0 })).toBe("desde 2026-12-07 20:00 · UTC+00:00");
  });
  it("flags a schedule that cannot work before it is sent", () => {
    const layer = (schedule: OverlayLayer["schedule"]) => ({ ...emptyOverlayDraft(), name: "x", layers: [{ id: "l", name: "L", format: "custom", zones: [], slides: [{ id: "s", durationMs: 5000, contents: {} }], timing: { mode: "always", delayMs: 0, everyMs: 60_000, gapMs: 0 }, schedule }] }) as unknown as OverlayDraft;
    expect(draftProblem(layer(null))).toBeNull();
    expect(draftProblem(layer({ from: 10, to: 5, days: [], daily: null, utcOffsetMin: 0 }))).toBe("scheduleRange");
    expect(draftProblem(layer({ from: null, to: null, days: [], daily: { start: 60, end: 60 }, utcOffsetMin: 0 }))).toBe("scheduleDaily");
    expect(draftProblem(layer({ from: 5, to: 10, days: [], daily: { start: 60, end: 120 }, utcOffsetMin: 0 }))).toBeNull();
  });
});

describe("filterPickerItems", () => {
  const items = [
    { key: "a", name: "Cervecería Norte", detail: "2 logos" },
    { key: "b", name: "Banco Andino", detail: "Patrocinio" },
    { key: "c", name: "logo_final.PNG", detail: "" },
  ];
  it("returns everything for an empty search and ignores case and accents", () => {
    expect(filterPickerItems(items, "").length).toBe(3);
    expect(filterPickerItems(items, "  ").length).toBe(3);
    expect(filterPickerItems(items, "CERVECERIA").map((i) => i.key)).toEqual(["a"]);
    expect(filterPickerItems(items, "cervecería").map((i) => i.key)).toEqual(["a"]);
  });
  it("needs every word, in the name or the detail", () => {
    expect(filterPickerItems(items, "banco patro").map((i) => i.key)).toEqual(["b"]);
    expect(filterPickerItems(items, "banco norte")).toEqual([]);
    expect(filterPickerItems(items, "png").map((i) => i.key)).toEqual(["c"]);
  });
});

describe("previewDraft", () => {
  const media = [{ id: "m1", filename: "a.png", name: "A", type: "image" }, { id: "m2", filename: "b.mp4", name: "B", type: "video" }, { id: "m3", filename: "c.png", name: "C", type: "image" }] as unknown as Media[];
  const sponsors = [{ id: "s1", name: "ACME", logoMediaIds: ["m1", "m3"] }, { id: "s2", name: "Vacío", logoMediaIds: [] }] as unknown as Sponsor[];
  const url = (m: Media) => `/media/${m.id}?t=x`;
  const draft = {
    ...emptyOverlayDraft(),
    name: "D",
    scenes: [{ id: "sc", name: "Escena", layers: { l1: true } }],
    layers: [
      {
        id: "l1",
        name: "L",
        format: "custom",
        zones: [
          { id: "img", role: "image", x: 1, y: 2, w: 3, h: 4, fit: "contain", bg: null, radius: 0, opacity: 1, content: { type: "sponsor", sponsorId: "s1" } },
          { id: "vid", role: "video", x: 0, y: 0, w: 10, h: 10, fit: "cover", bg: null, radius: 0, opacity: 1, content: { type: "media", mediaId: "m2" } },
          { id: "txt", role: "text", x: 0, y: 0, w: 10, h: 10, fit: "contain", bg: null, radius: 0, opacity: 1, content: { type: "text", text: "Hola" }, style: { color: "#fff", size: 4, weight: "bold", italic: false, align: "left", font: "sans" } },
        ],
        slides: [
          { id: "a", durationMs: 1000, contents: {} },
          { id: "b", durationMs: 1000, contents: { img: { type: "sponsor", sponsorId: "s1", logoIndex: 1 }, vid: null, txt: { type: "text", text: "Otro" } } },
          { id: "c", durationMs: 1000, contents: { img: { type: "sponsor", sponsorId: "s2" }, vid: { type: "media", mediaId: "gone" } } },
        ],
        timing: { mode: "always", delayMs: 0, everyMs: 60_000, gapMs: 0 },
        transition: { in: { type: "fade", durationMs: 100 }, out: { type: "fade", durationMs: 100 } },
      },
    ],
  } as unknown as OverlayDraft;
  const out = previewDraft(draft, media, sponsors, url);
  const slides = out.layers[0]!.slides;

  it("gives every slide the content of every zone: its own, or else the zone's default", () => {
    expect(slides[0]!.contents).toEqual({ img: { type: "image", url: "/media/m1?t=x", name: "ACME" }, vid: { type: "video", url: "/media/m2?t=x", animated: false }, txt: { type: "text", text: "Hola" } });
  });
  it("lets a slide choose another logo of the sponsor, empty a zone or give another text", () => {
    expect(slides[1]!.contents.img).toEqual({ type: "image", url: "/media/m3?t=x", name: "ACME" });
    expect(slides[1]!.contents.vid).toBeNull();
    expect(slides[1]!.contents.txt).toEqual({ type: "text", text: "Otro" });
  });
  it("draws nothing for a sponsor without logos or a file that is gone, rather than a broken picture", () => {
    expect(slides[2]!.contents.img).toBeNull();
    expect(slides[2]!.contents.vid).toBeNull();
  });
  it("keeps what the page needs and nothing about people", () => {
    expect(Object.keys(out.layers[0]!).sort()).toEqual(["format", "id", "schedule", "slides", "timing", "transition", "zones"]);
    expect(out.layers[0]!.schedule).toBeNull();
    expect(out.scenes).toEqual([{ id: "sc", name: "Escena", layers: { l1: true } }]);
  });
});

describe("previewStatus", () => {
  const st = (p: Partial<{ enabled: boolean; visible: boolean; outside: boolean; next: number | null }>) => ({ id: "x", enabled: true, visible: false, forced: false, slide: null, outside: false, next: null, ...p });
  it("says what a layer is doing in words", () => {
    expect(previewStatus(st({ visible: true }), 0, false)).toEqual({ kind: "live", text: "En pantalla" });
    expect(previewStatus(st({ enabled: false }), 0, false).text).toBe("Apagada");
    expect(previewStatus(st({ outside: true }), 0, false).text).toBe("Fuera de horario");
    expect(previewStatus(st({ next: 42_000 }), 0, false).text).toBe("Aparece en 42 s");
    expect(previewStatus(st({ next: 1 }), 0, false).text).toBe("Aparece en 1 s");
    expect(previewStatus(st({}), 0, true).text).toBe("Oculta");
    expect(previewStatus(st({ next: null }), 0, false).text).toBe("Oculta");
  });
});

describe("repeat and video length", () => {
  it("knows what a layer did before there was a choice", () => {
    expect(repeatOf({ mode: "manual" })).toBe("once");
    expect(repeatOf({ mode: "always" })).toBe("loop");
    expect(repeatOf({ mode: "recurring" })).toBe("loop");
    expect(repeatOf({ mode: "manual", repeat: "loop" })).toBe("loop");
    expect(repeatOf({ mode: "cycle", repeat: "once" })).toBe("once");
  });
  it("makes a slide as long as its video, in whole seconds within the limits", () => {
    expect(slideMsForVideo(10)).toBe(10_000);
    expect(slideMsForVideo(10.2)).toBe(11_000);
    expect(slideMsForVideo(0.3)).toBe(1000);
    expect(slideMsForVideo(99_999)).toBe(3_600_000);
  });
  it("finds the video a slide shows, its own or the zone's, and nothing for pictures or missing files", () => {
    const media = [{ id: "v1", type: "video" }, { id: "i1", type: "image" }] as unknown as Media[];
    const layer = { zones: [{ id: "z", role: "video", content: { type: "media", mediaId: "v1" } }, { id: "p", role: "image", content: { type: "media", mediaId: "i1" } }] } as unknown as OverlayLayer;
    const slide = (contents: object) => ({ id: "s", durationMs: 1000, contents }) as unknown as OverlayLayer["slides"][number];
    expect(videoOfSlide(layer, slide({}), media)?.id).toBe("v1");
    expect(videoOfSlide(layer, slide({ z: null }), media)).toBeNull();
    expect(videoOfSlide(layer, slide({ z: { type: "media", mediaId: "gone" } }), media)).toBeNull();
    expect(videoOfSlide({ zones: [{ id: "p", role: "image", content: { type: "media", mediaId: "i1" } }] } as unknown as OverlayLayer, slide({}), media)).toBeNull();
  });
});

describe("parseDuration", () => {
  it("reads a bare number as seconds", () => {
    expect(parseDuration("90")).toBe(90);
    expect(parseDuration("  7 ")).toBe(7);
    expect(parseDuration("1.5")).toBe(1.5);
    expect(parseDuration("1,5")).toBe(1.5);
  });
  it("reads a clock as minutes:seconds or hours:minutes:seconds", () => {
    expect(parseDuration("1:30")).toBe(90);
    expect(parseDuration("0:45")).toBe(45);
    expect(parseDuration("10:00")).toBe(600);
    expect(parseDuration("1:02:03")).toBe(3723);
    expect(parseDuration("1:75")).toBeNull();
    expect(parseDuration("1:61:00")).toBeNull();
  });
  it("reads units, in Spanish and English, alone or together", () => {
    expect(parseDuration("2 min")).toBe(120);
    expect(parseDuration("2min")).toBe(120);
    expect(parseDuration("45s")).toBe(45);
    expect(parseDuration("45 segundos")).toBe(45);
    expect(parseDuration("1h")).toBe(3600);
    expect(parseDuration("2 horas")).toBe(7200);
    expect(parseDuration("1 h 30 min")).toBe(5400);
    expect(parseDuration("1h30m")).toBe(5400);
    expect(parseDuration("2 minutos y 30 segundos")).toBe(150);
    expect(parseDuration("2 min, 30 s")).toBe(150);
    expect(parseDuration("1.5 min")).toBe(90);
    expect(parseDuration("1,5 h")).toBe(5400);
    expect(parseDuration("MIN 3")).toBeNull();
    expect(parseDuration("3 MIN")).toBe(180);
  });
  it("refuses what it does not understand", () => {
    for (const bad of ["", "   ", "abc", "-5", "5 días", "1 h 30", "1::30", "min", "2 min x", "1e3", "∞"]) expect(parseDuration(bad), bad).toBeNull();
  });
});

describe("spokenDuration", () => {
  it("says a time the way a person would", () => {
    expect(spokenDuration(0)).toBe("0 s");
    expect(spokenDuration(45_000)).toBe("45 s");
    expect(spokenDuration(1500)).toBe("1.5 s");
    expect(spokenDuration(125_000)).toBe("2 min 5 s");
    expect(spokenDuration(120_000)).toBe("2 min");
    expect(spokenDuration(5_400_000)).toBe("1 h 30 min");
    expect(spokenDuration(3_723_000)).toBe("1 h 2 min 3 s");
    expect(spokenDuration(3_600_000)).toBe("1 h");
  });
  it("round-trips with parseDuration", () => {
    for (const s of [5, 30, 59, 60, 61, 90, 600, 3599, 3600, 5400, 7325]) expect(parseDuration(spokenDuration(s * 1000))).toBe(s);
  });
});

describe("summaries of closed cards", () => {
  const media = [{ id: "m1", name: "Spot.mp4", type: "video" }] as unknown as Media[];
  const sponsors = [{ id: "s1", name: "ACME" }] as unknown as Sponsor[];
  const layer = { zones: [{ id: "v", role: "video", content: { type: "media", mediaId: "m1" } }, { id: "t", role: "text", content: { type: "text", text: "Gracias" } }] } as unknown as OverlayLayer;
  const slide = (contents: object) => ({ id: "s", durationMs: 1000, contents }) as unknown as OverlayLayer["slides"][number];
  it("names what a slide shows: its own content, else the zone's", () => {
    expect(slideSummary(layer, slide({}), media, sponsors)).toBe("Spot.mp4");
    expect(slideSummary(layer, slide({ v: { type: "sponsor", sponsorId: "s1" } }), media, sponsors)).toBe("ACME");
    expect(slideSummary(layer, slide({ v: null }), media, sponsors)).toBe("Gracias");
    expect(slideSummary(layer, slide({ v: null, t: null }), media, sponsors)).toBe("");
    expect(slideSummary(layer, slide({ v: { type: "media", mediaId: "gone" } }), media, sponsors)).toBe("…");
  });
  it("counts the elements and their total time", () => {
    expect(slidesSummary([{ durationMs: 10_000 }, { durationMs: 20_000 }, { durationMs: 70_000 }])).toBe("3 elementos · 1 min 40 s");
    expect(slidesSummary([{ durationMs: 5000 }])).toBe("1 elemento · 5 s");
    expect(slidesSummary([{ durationMs: 5000 }, { durationMs: 0 }])).toBe("2 elementos · hasta que lo quites");
  });
});
