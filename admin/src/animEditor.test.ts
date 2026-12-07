import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { addElement, addEvent, clockNamesOf, addParam, applyPreset, elementsOf, getMotion, kindOf, moveElement, PRESETS, presetsFor, problemsOf, removeElement, removeEvent, removeParam, setDuration, updateElement, type Draft, type MotionName } from "./animEditor";

// The server's own validator: what the editor makes must never be something the server refuses.
const server = createRequire(import.meta.url)("../../server/src/overlay-anim.cjs") as { validateAnimation: (a: unknown) => string | null };

const empty = (): Draft => ({ name: "Prueba", description: "", category: "otro", weight: "light", elements: [], motions: { in: null, out: null, loop: null, events: {} }, rules: [], params: [], controls: [] });

describe("elements", () => {
  it("adds elements with fresh ids and stops at the limit", () => {
    let d = empty();
    const ids: string[] = [];
    for (const type of ["box", "box", "text", "image"] as const) {
      const r = addElement(d, type);
      d = r.draft;
      ids.push(r.id);
    }
    expect(ids).toEqual(["box1", "box2", "text1", "image1"]);
    for (let i = 0; i < 60; i++) d = addElement(d, "box").draft;
    expect(d.elements.length).toBe(40);
  });
  it("updates one element and moves it in the stack without touching the original", () => {
    const d = addElement(addElement(empty(), "box").draft, "text").draft;
    const changed = updateElement(d, "box1", { x: 33 });
    expect(elementsOf(changed)[0]!.x).toBe(33);
    expect(elementsOf(d)[0]!.x).toBe(10);
    expect(elementsOf(moveElement(d, "box1", 1)).map((e) => e.id)).toEqual(["text1", "box1"]);
    expect(moveElement(d, "box1", -1)).toBe(d);
  });
  it("removing an element removes its tracks in every motion, events included", () => {
    let d = addElement(addElement(empty(), "box").draft, "text").draft;
    d = applyPreset(d, "in", "box1", "fade-in");
    d = applyPreset(d, "in", "text1", "fade-in");
    d = addEvent(d, "gol");
    d = applyPreset(d, "event:gol", "box1", "pulse");
    const r = removeElement(d, "box1");
    expect(getMotion(r, "in")!.tracks.every((t) => t.el === "text1")).toBe(true);
    expect(getMotion(r, "event:gol")!.tracks).toEqual([]);
    expect(problemsOf(r)).toEqual([]);
  });
});

describe("presets always produce what the server accepts", () => {
  const names: MotionName[] = ["in", "out", "loop", "event:gol"];
  for (const preset of PRESETS) {
    it(`${preset.id} at several lengths`, () => {
      for (const name of names) {
        if (!preset.for.includes(kindOf(name))) continue;
        for (const ms of [100, 450, 600, 1234, 5000]) {
          let d = addElement(empty(), "box").draft;
          d = addEvent(d, "gol");
          d = applyPreset(d, name, "box1", preset.id, ms);
          const motion = getMotion(d, name)!;
          expect(server.validateAnimation(motion), `${preset.id} ${name} ${ms}`).toBeNull();
        }
      }
    });
  }
  it("a preset replaces the element's earlier tracks of that motion, keeps the others, and grows the motion", () => {
    let d = addElement(addElement(empty(), "box").draft, "text").draft;
    d = applyPreset(d, "in", "box1", "from-left", 600);
    d = applyPreset(d, "in", "text1", "fade-in", 900);
    d = applyPreset(d, "in", "box1", "zoom-in", 400);
    const m = getMotion(d, "in")!;
    expect(m.durationMs).toBe(900);
    expect(m.tracks.filter((t) => t.el === "box1").map((t) => t.prop).sort()).toEqual(["opacity", "scale"]);
    expect(m.tracks.some((t) => t.el === "text1")).toBe(true);
    expect(server.validateAnimation(m)).toBeNull();
  });
  it("an unknown preset or element changes nothing", () => {
    const d = addElement(empty(), "box").draft;
    expect(applyPreset(d, "in", "box1", "nope")).toBe(d);
    expect(applyPreset(d, "in", "ghost", "fade-in")).toBe(d);
  });
  it("every kind of motion has presets to offer", () => {
    for (const kind of ["in", "out", "loop", "event"] as const) expect(presetsFor(kind).length).toBeGreaterThan(0);
  });
});

describe("durations and events", () => {
  it("shortening a motion brings the keys back to its end", () => {
    let d = addElement(empty(), "box").draft;
    d = applyPreset(d, "in", "box1", "from-left", 1000);
    d = setDuration(d, "in", 400);
    const m = getMotion(d, "in")!;
    expect(m.durationMs).toBe(400);
    expect(Math.max(...m.tracks.flatMap((t) => t.keys.map((k) => k.t)))).toBeLessThanOrEqual(400);
    expect(server.validateAnimation(m)).toBeNull();
  });
  it("events: only valid unique names, a limit, and removing one removes the rules and buttons that used it", () => {
    let d = addEvent(empty(), "gol");
    expect(Object.keys(d.motions.events)).toEqual(["gol"]);
    expect(addEvent(d, "gol")).toBe(d);
    expect(addEvent(d, "a b")).toBe(d);
    d = { ...d, rules: [{ var: "local.goles", when: "increase", event: "gol" }], controls: [{ id: "c", label: "Gol", kind: "event", event: "gol" }, { id: "d", label: "+1", kind: "add", var: "x", delta: 1 }] };
    const r = removeEvent(d, "gol");
    expect(r.rules).toEqual([]);
    expect(r.controls.map((c) => c.id)).toEqual(["d"]);
    for (let i = 0; i < 30; i++) d = addEvent(d, `e${i}`);
    expect(Object.keys(d.motions.events).length).toBe(12);
  });
});

describe("parameters", () => {
  it("adds one of each type with a fresh id, and removing one unbinds the elements that used it", () => {
    let d = addElement(addElement(empty(), "box").draft, "image").draft;
    d = addParam(addParam(addParam(d, "color"), "image"), "team");
    expect(d.params.map((p) => p.id)).toEqual(["color1", "image1", "team1"]);
    d = updateElement(updateElement(d, "box1", { bgParam: "team1.color" }), "image1", { imageParam: "team1.logo" });
    expect(problemsOf(d)).toEqual([]);
    const r = removeParam(d, "team1");
    expect(elementsOf(r)[0]!.bgParam).toBeUndefined();
    expect(elementsOf(r)[1]!.imageParam).toBe("");
    expect(problemsOf(r).join(" ")).toMatch(/sin parámetro de imagen/);
  });
});

describe("problemsOf", () => {
  it("names the problems the server would refuse", () => {
    let d = addElement(empty(), "box").draft;
    expect(problemsOf({ ...d, name: " " })).toEqual(["Ponle un nombre a la animación."]);
    d = applyPreset(d, "in", "box1", "fade-in");
    d = { ...d, motions: { ...d.motions, in: { ...d.motions.in!, tracks: [...d.motions.in!.tracks, { el: "ghost", prop: "x", keys: [{ t: 0, v: 0 }] }] } } };
    expect(problemsOf(d).join(" ")).toMatch(/ya no existe/);
    d = { ...d, rules: [{ var: "a", when: "change", event: "nope" }] };
    expect(problemsOf(d).join(" ")).toMatch(/evento «nope»/);
  });
});

describe("keyframes", () => {
  const base = () => applyPreset(addElement(empty(), "box").draft, "in", "box1", "from-left", 1000);
  const track = (d: Draft, prop: string) => getMotion(d, "in")!.tracks.find((t) => t.el === "box1" && t.prop === prop)!;
  it("a new track is a flat line over the whole motion", async () => {
    const { addTrack } = await import("./animEditor");
    const d = addTrack(base(), "in", "box1", "rotate");
    expect(track(d, "rotate").keys).toEqual([{ t: 0, v: 0 }, { t: 1000, v: 0 }]);
    expect(addTrack(d, "in", "box1", "rotate")).toBe(d);
    expect(server.validateAnimation(getMotion(d, "in"))).toBeNull();
  });
  it("editing keys keeps them in range and in order, whatever is typed", async () => {
    const { setKey } = await import("./animEditor");
    let d = base();
    d = setKey(d, "in", "box1", "x", 0, { t: 5000 }); // beyond the end: brought to it, and sorted after the other key
    expect(track(d, "x").keys.map((k) => k.t)).toEqual([1000, 1000]);
    d = setKey(d, "in", "box1", "x", 0, { t: -50, v: 12.34567, ease: "bounce" });
    expect(track(d, "x").keys[0]).toMatchObject({ t: 0, v: 12.346, ease: "bounce" });
    d = setKey(d, "in", "box1", "x", 0, { ease: "nonsense" });
    expect(track(d, "x").keys[0]!.ease).toBe("bounce");
    d = setKey(d, "in", "box1", "x", 0, { ease: "linear" });
    expect(track(d, "x").keys[0]!.ease).toBeUndefined();
    d = setKey(d, "in", "box1", "x", 0, { v: Number.NaN, t: Number.NaN });
    expect(server.validateAnimation(getMotion(d, "in"))).toBeNull();
  });
  it("adding a key splits the widest gap at the value the line has there; removing keeps at least one", async () => {
    const { addKey, removeKey } = await import("./animEditor");
    let d = addKey(base(), "in", "box1", "x");
    expect(track(d, "x").keys.map((k) => [k.t, k.v])).toEqual([[0, -110], [500, -55], [1000, 0]]);
    expect(server.validateAnimation(getMotion(d, "in"))).toBeNull();
    for (let i = 0; i < 5; i++) d = removeKey(d, "in", "box1", "x", 0);
    expect(track(d, "x").keys.length).toBe(1);
    for (let i = 0; i < 80; i++) d = addKey(d, "in", "box1", "x");
    expect(track(d, "x").keys.length).toBeLessThanOrEqual(64);
    expect(server.validateAnimation(getMotion(d, "in"))).toBeNull();
  });
  it("removing a track leaves the others", async () => {
    const { removeTrack } = await import("./animEditor");
    const d = removeTrack(base(), "in", "box1", "x");
    expect(getMotion(d, "in")!.tracks.map((t) => t.prop)).toEqual(["opacity"]);
  });
});

describe("duplicateElement", () => {
  it("puts a copy right above the original, moved a little, with the same movements, and the result is still valid", async () => {
    const { duplicateElement } = await import("./animEditor");
    let d = addElement(addElement(empty(), "box").draft, "text").draft;
    d = applyPreset(d, "in", "box1", "from-left", 800);
    const r = duplicateElement(d, "box1");
    expect(r.id).toBe("box2");
    expect(elementsOf(r.draft).map((e) => e.id)).toEqual(["box1", "box2", "text1"]);
    expect(elementsOf(r.draft)[1]).toMatchObject({ x: 14, y: 14 });
    expect(getMotion(r.draft, "in")!.tracks.filter((t) => t.el === "box2").length).toBe(2);
    expect(server.validateAnimation(getMotion(r.draft, "in"))).toBeNull();
    expect(problemsOf(r.draft)).toEqual([]);
    expect(duplicateElement(d, "ghost")).toEqual({ draft: d, id: "" });
  });
});

describe("panel layout", () => {
  it("lists the clocks and flags a period with a missing clock or a start after its limit", () => {
    const d = { ...empty(), clocks: ["reloj", { name: "tiro", dir: "down", limitMs: 24000 }], panel: { presets: [20], periods: [{ label: "1T", clock: "reloj", dir: "up" as const, limitMin: 45, startMin: 0 }] } };
    expect(clockNamesOf(d)).toEqual(["reloj", "tiro"]);
    expect(problemsOf(d)).toEqual([]);
    expect(problemsOf({ ...d, panel: { presets: [], periods: [{ label: "2T", clock: "nada", dir: "up", limitMin: 45, startMin: 60 }] } }).length).toBe(2);
  });
});
