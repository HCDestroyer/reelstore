import type { AnimationBody, AnimationMotion, AnimationParam } from "./types";

/**
 * The pure part of the animation editor (design/animations-plan.md, phase 4): editing a design without touching the original, presets that write the
 * tracks of a motion for one element, and checks that mirror the server's limits so a problem is shown while editing and not only on Save.
 * Everything here takes a draft and returns a new one.
 */
export type Draft = Pick<AnimationBody, "name" | "description" | "category" | "weight" | "elements" | "motions" | "rules" | "params" | "controls"> & { vars?: Record<string, string | number>; clocks?: unknown[]; aspect?: "wide" | "tall"; panel?: import("./types").AnimationPanel | null };

export interface Element {
  id: string;
  type: "box" | "text" | "image";
  x: number;
  y: number;
  w: number;
  h: number;
  bg: string | null;
  radius: number;
  opacity: number;
  bgParam?: string;
  /** Looks of a box: a gradient to a second colour, a static slant (degrees) and a cut shape. */
  gradient?: { to: string; angle: number };
  skew?: number;
  clip?: "arrowR" | "arrowL" | "slantR" | "slantL" | "parallelogram";
  /** A bar that fills with a variable or a clock (clock values in seconds). */
  fill?: { var?: string; clock?: string; min: number; max: number };
  text?: string;
  style?: { color: string; size: number; weight: "normal" | "bold"; italic: boolean; align: "left" | "center" | "right"; font: "sans" | "serif" | "mono" };
  imageParam?: string;
  fit?: "contain" | "cover";
}

export const MAX_ELEMENTS = 40;
export const MAX_TRACKS = 64;
export const MAX_KEYS = 64;
export const MAX_DURATION_MS = 600_000;
export const PROPS = ["x", "y", "scale", "scaleX", "scaleY", "rotate", "opacity", "blur", "skewX"] as const;
export const EASES = ["linear", "in", "out", "inout", "back", "bounce", "step"] as const;
export type MotionName = "in" | "out" | "loop" | `event:${string}`;

export const elementsOf = (d: Draft): Element[] => d.elements as Element[];

/** A new id that is not taken (box1, box2, text1...). */
export function nextId(d: Draft, type: Element["type"]): string {
  const taken = new Set(elementsOf(d).map((e) => e.id));
  for (let n = 1; ; n++) if (!taken.has(`${type}${n}`)) return `${type}${n}`;
}

export function addElement(d: Draft, type: Element["type"]): { draft: Draft; id: string } {
  if (d.elements.length >= MAX_ELEMENTS) return { draft: d, id: "" };
  const id = nextId(d, type);
  const base: Element = { id, type, x: 10, y: 10, w: 40, h: 40, bg: null, radius: 0, opacity: 1 };
  const element: Element =
    type === "box" ? { ...base, bg: "#5b4bf0" }
    : type === "text" ? { ...base, h: 30, text: "Texto", style: { color: "#ffffff", size: 30, weight: "bold", italic: false, align: "center", font: "sans" } }
    : { ...base, imageParam: "", fit: "contain" };
  return { draft: { ...d, elements: [...d.elements, element] }, id };
}

/** A copy of an element right above the original, moved a little so it can be told apart, with the same movements. */
export function duplicateElement(d: Draft, id: string): { draft: Draft; id: string } {
  const original = elementsOf(d).find((e) => e.id === id);
  if (!original || d.elements.length >= MAX_ELEMENTS) return { draft: d, id: "" };
  const copyId = nextId(d, original.type);
  const copy: Element = { ...structuredClone(original), id: copyId, x: Math.min(200, original.x + 4), y: Math.min(200, original.y + 4) };
  const list = [...elementsOf(d)];
  list.splice(list.findIndex((e) => e.id === id) + 1, 0, copy);
  const withCopy: Draft = { ...d, elements: list };
  return { draft: mapMotions(withCopy, (m) => ({ ...m, tracks: [...m.tracks, ...m.tracks.filter((t) => t.el === id).map((t) => ({ ...structuredClone(t), el: copyId }))].slice(0, MAX_TRACKS) })), id: copyId };
}

export function updateElement(d: Draft, id: string, change: Partial<Element>): Draft {
  return { ...d, elements: elementsOf(d).map((e) => (e.id === id ? { ...e, ...change } : e)) };
}

/** Moves an element in the stacking order (earlier = further back). */
export function moveElement(d: Draft, id: string, by: -1 | 1): Draft {
  const list = [...elementsOf(d)];
  const i = list.findIndex((e) => e.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= list.length) return d;
  [list[i], list[j]] = [list[j]!, list[i]!];
  return { ...d, elements: list };
}

const mapMotions = (d: Draft, f: (m: AnimationMotion) => AnimationMotion | null): Draft => ({
  ...d,
  motions: {
    in: d.motions.in ? f(d.motions.in) : null,
    out: d.motions.out ? f(d.motions.out) : null,
    loop: d.motions.loop ? f(d.motions.loop) : null,
    events: Object.fromEntries(Object.entries(d.motions.events).map(([k, m]) => [k, f(m) ?? { durationMs: 0, tracks: [] }])),
  },
});

/** Removes an element and every track that moves it. */
export function removeElement(d: Draft, id: string): Draft {
  const without = { ...d, elements: elementsOf(d).filter((e) => e.id !== id) };
  return mapMotions(without, (m) => ({ ...m, tracks: m.tracks.filter((t) => t.el !== id) }));
}

// ------------------------------------------------------------------------------------------------------------------- presets

export interface Preset {
  id: string;
  label: string;
  /** Which motions it makes sense for. */
  for: ("in" | "out" | "loop" | "event")[];
  /** The tracks for one element over `ms`. */
  tracks: (el: string, ms: number) => AnimationMotion["tracks"];
}

const k = (t: number, v: number, ease?: string) => (ease ? { t, v, ease } : { t, v });

export const PRESETS: Preset[] = [
  { id: "fade-in", label: "Aparecer (fundido)", for: ["in"], tracks: (el, ms) => [{ el, prop: "opacity", keys: [k(0, 0), k(ms, 1)] }] },
  { id: "fade-out", label: "Desaparecer (fundido)", for: ["out"], tracks: (el, ms) => [{ el, prop: "opacity", keys: [k(0, 1), k(ms, 0)] }] },
  { id: "from-left", label: "Entrar desde la izquierda", for: ["in"], tracks: (el, ms) => [{ el, prop: "x", keys: [k(0, -110, "out"), k(ms, 0)] }, { el, prop: "opacity", keys: [k(0, 0), k(Math.round(ms * 0.6), 1)] }] },
  { id: "from-right", label: "Entrar desde la derecha", for: ["in"], tracks: (el, ms) => [{ el, prop: "x", keys: [k(0, 110, "out"), k(ms, 0)] }, { el, prop: "opacity", keys: [k(0, 0), k(Math.round(ms * 0.6), 1)] }] },
  { id: "from-top", label: "Entrar desde arriba", for: ["in"], tracks: (el, ms) => [{ el, prop: "y", keys: [k(0, -120, "out"), k(ms, 0)] }, { el, prop: "opacity", keys: [k(0, 0), k(Math.round(ms * 0.6), 1)] }] },
  { id: "from-bottom", label: "Entrar desde abajo", for: ["in"], tracks: (el, ms) => [{ el, prop: "y", keys: [k(0, 120, "out"), k(ms, 0)] }, { el, prop: "opacity", keys: [k(0, 0), k(Math.round(ms * 0.6), 1)] }] },
  { id: "zoom-in", label: "Crecer con rebote", for: ["in"], tracks: (el, ms) => [{ el, prop: "scale", keys: [k(0, 0.3, "back"), k(ms, 1)] }, { el, prop: "opacity", keys: [k(0, 0), k(Math.round(ms * 0.4), 1)] }] },
  { id: "wipe-in", label: "Abrirse de izquierda a derecha", for: ["in"], tracks: (el, ms) => [{ el, prop: "scaleX", keys: [k(0, 0, "out"), k(ms, 1)] }, { el, prop: "opacity", keys: [k(0, 0), k(Math.round(ms * 0.3), 1)] }] },
  { id: "to-left", label: "Salir hacia la izquierda", for: ["out"], tracks: (el, ms) => [{ el, prop: "x", keys: [k(0, 0, "in"), k(ms, -110)] }, { el, prop: "opacity", keys: [k(Math.round(ms * 0.4), 1), k(ms, 0)] }] },
  { id: "to-bottom", label: "Salir hacia abajo", for: ["out"], tracks: (el, ms) => [{ el, prop: "y", keys: [k(0, 0, "in"), k(ms, 120)] }, { el, prop: "opacity", keys: [k(Math.round(ms * 0.4), 1), k(ms, 0)] }] },
  { id: "zoom-out", label: "Encoger", for: ["out"], tracks: (el, ms) => [{ el, prop: "scale", keys: [k(0, 1, "in"), k(ms, 0.3)] }, { el, prop: "opacity", keys: [k(0, 1), k(ms, 0)] }] },
  { id: "pulse", label: "Pulso (crece y vuelve)", for: ["loop", "event"], tracks: (el, ms) => [{ el, prop: "scale", keys: [k(0, 1, "inout"), k(Math.round(ms / 2), 1.2, "inout"), k(ms, 1)] }] },
  { id: "blink", label: "Parpadeo", for: ["loop", "event"], tracks: (el, ms) => [{ el, prop: "opacity", keys: [k(0, 1), k(Math.round(ms / 2), 0.25), k(ms, 1)] }] },
  { id: "shake", label: "Sacudida", for: ["event"], tracks: (el, ms) => [{ el, prop: "x", keys: [k(0, 0), k(Math.round(ms * 0.2), -6), k(Math.round(ms * 0.4), 6), k(Math.round(ms * 0.6), -4), k(Math.round(ms * 0.8), 3), k(ms, 0)] }] },
  { id: "spin", label: "Giro completo", for: ["loop", "event"], tracks: (el, ms) => [{ el, prop: "rotate", keys: [k(0, 0, "inout"), k(ms, 360)] }] },
];

export const presetsFor = (kind: "in" | "out" | "loop" | "event"): Preset[] => PRESETS.filter((p) => p.for.includes(kind));

export const kindOf = (name: MotionName): "in" | "out" | "loop" | "event" => (name.startsWith("event:") ? "event" : (name as "in" | "out" | "loop"));

export function getMotion(d: Draft, name: MotionName): AnimationMotion | null {
  if (name === "in" || name === "out" || name === "loop") return d.motions[name];
  return d.motions.events[name.slice(6)] ?? null;
}

export function setMotion(d: Draft, name: MotionName, motion: AnimationMotion | null): Draft {
  if (name === "in" || name === "out" || name === "loop") return { ...d, motions: { ...d.motions, [name]: motion } };
  const events = { ...d.motions.events };
  const key = name.slice(6);
  if (motion === null) delete events[key];
  else events[key] = motion;
  return { ...d, motions: { ...d.motions, events } };
}

/** Puts a preset on an element: it REPLACES the tracks that element already had in that motion, and grows the motion to fit. */
export function applyPreset(d: Draft, name: MotionName, elementId: string, presetId: string, ms?: number): Draft {
  const preset = PRESETS.find((p) => p.id === presetId);
  if (!preset || !elementsOf(d).some((e) => e.id === elementId)) return d;
  const current = getMotion(d, name);
  const duration = Math.max(100, Math.min(MAX_DURATION_MS, Math.round(ms ?? current?.durationMs ?? 600)));
  const kept = (current?.tracks ?? []).filter((t) => t.el !== elementId);
  const added = preset.tracks(elementId, duration);
  return setMotion(d, name, { durationMs: Math.max(current?.durationMs ?? 0, duration), tracks: [...kept, ...added].slice(0, MAX_TRACKS) });
}

/** Changes the length of a motion; keys beyond the new end are brought back to it so nothing is lost silently. */
export function setDuration(d: Draft, name: MotionName, ms: number): Draft {
  const m = getMotion(d, name);
  if (!m) return d;
  const duration = Math.max(0, Math.min(MAX_DURATION_MS, Math.round(ms)));
  return setMotion(d, name, { durationMs: duration, tracks: m.tracks.map((t) => ({ ...t, keys: t.keys.map((key) => (key.t > duration ? { ...key, t: duration } : key)) })) });
}

export function removeTracksOf(d: Draft, name: MotionName, elementId: string): Draft {
  const m = getMotion(d, name);
  return m ? setMotion(d, name, { ...m, tracks: m.tracks.filter((t) => t.el !== elementId) }) : d;
}

export function addEvent(d: Draft, event: string): Draft {
  const key = event.trim();
  if (!/^[A-Za-z0-9_.-]{1,40}$/.test(key) || Object.hasOwn(d.motions.events, key) || Object.keys(d.motions.events).length >= 12) return d;
  return setMotion(d, `event:${key}`, { durationMs: 800, tracks: [] });
}

export function removeEvent(d: Draft, event: string): Draft {
  const rules = d.rules.filter((r) => r.event !== event);
  const controls = d.controls.filter((c) => !(c.kind === "event" && c.event === event));
  return { ...setMotion(d, `event:${event}`, null), rules, controls };
}

// ----------------------------------------------------------------------------------------------------------- parameters

export function addParam(d: Draft, type: AnimationParam["type"]): Draft {
  if (d.params.length >= 20) return d;
  const taken = new Set(d.params.map((p) => p.id));
  let n = 1;
  while (taken.has(`${type}${n}`)) n++;
  const id = `${type}${n}`;
  const label = { text: "Texto", color: "Color", number: "Número", image: "Imagen", team: "Equipo" }[type] + ` ${n}`;
  const param: AnimationParam = type === "text" ? { id, label, type, default: "" } : type === "color" ? { id, label, type, default: "#5b4bf0" } : type === "number" ? { id, label, type, default: 0 } : type === "team" ? { id, label, type, default: "EQUIPO", color: "#5b4bf0" } : { id, label, type, default: null };
  return { ...d, params: [...d.params, param] };
}

/** Removes a parameter, and what pointed at it: elements bound to it forget the binding. */
export function removeParam(d: Draft, id: string): Draft {
  const bound = (ref: string | undefined) => ref !== undefined && (ref === id || ref.startsWith(`${id}.`));
  return {
    ...d,
    params: d.params.filter((p) => p.id !== id),
    elements: elementsOf(d).map((e) => {
      const next = { ...e };
      if (bound(e.bgParam)) delete next.bgParam;
      if (e.type === "image" && bound(e.imageParam)) next.imageParam = "";
      return next;
    }),
  };
}

// ----------------------------------------------------------------------------------------------------------------- checks

/** Problems the server would refuse, found while editing (same limits as animation-model.js and overlay-anim.cjs). Empty = fine. */
/** The names of the clocks an animation declares (a clock is a name or { name, dir, limitMs }). */
export function clockNamesOf(d: Draft): string[] {
  return (d.clocks ?? []).map((c) => (typeof c === "string" ? c : String((c as { name: string }).name)));
}

export function problemsOf(d: Draft): string[] {
  const out: string[] = [];
  const names = clockNamesOf(d);
  for (const p of d.panel?.periods ?? []) {
    if (!p.label.trim()) out.push("Un periodo del panel no tiene nombre.");
    if (!names.includes(p.clock)) out.push(`El periodo «${p.label}» usa un reloj que la animación no tiene.`);
    if (p.startMin > p.limitMin) out.push(`El periodo «${p.label}» empieza después de su límite.`);
  }
  if (!d.name.trim()) out.push("Ponle un nombre a la animación.");
  const els = elementsOf(d);
  if (els.length > MAX_ELEMENTS) out.push(`Hay más de ${MAX_ELEMENTS} elementos.`);
  const ids = new Set(els.map((e) => e.id));
  const motions: [string, AnimationMotion | null][] = [["Entrada", d.motions.in], ["Salida", d.motions.out], ["Bucle", d.motions.loop], ...Object.entries(d.motions.events).map(([n, m]): [string, AnimationMotion | null] => [`Evento «${n}»`, m])];
  for (const [label, m] of motions) {
    if (!m) continue;
    if (m.tracks.length > MAX_TRACKS) out.push(`${label}: demasiadas pistas (máximo ${MAX_TRACKS}).`);
    if (m.tracks.some((t) => !ids.has(t.el))) out.push(`${label}: una pista mueve un elemento que ya no existe.`);
    if (m.tracks.some((t) => t.keys.length > MAX_KEYS)) out.push(`${label}: demasiados puntos clave en una pista.`);
    if (m.tracks.some((t) => t.keys.some((key) => key.t > m.durationMs))) out.push(`${label}: hay puntos clave después del final.`);
  }
  for (const e of els) {
    if (e.type === "image" && !e.imageParam) out.push(`El elemento «${e.id}» es una imagen sin parámetro de imagen.`);
    if (e.type === "image" && e.imageParam) {
      const [param, part] = e.imageParam.split(".");
      const p = d.params.find((x) => x.id === param);
      if (!p || !((p.type === "image" && !part) || (p.type === "team" && part === "logo"))) out.push(`El elemento «${e.id}» apunta a una imagen que no existe.`);
    }
  }
  for (const e of els) {
    if (e.fill && (e.type !== "box" || e.fill.max <= e.fill.min || (!e.fill.var && !e.fill.clock))) out.push(`La barra de relleno de «${e.id}» no es válida (necesita una variable o un reloj y un máximo mayor que el mínimo).`);
  }
  for (const r of d.rules) if (!Object.hasOwn(d.motions.events, r.event)) out.push(`Una regla usa el evento «${r.event}», que no existe.`);
  return out;
}

// ------------------------------------------------------------------------------------------------------------- keyframes

type Prop = (typeof PROPS)[number];
const DEFAULT_VALUE: Record<Prop, number> = { x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, rotate: 0, opacity: 1, blur: 0, skewX: 0 };

const mapTrack = (d: Draft, name: MotionName, el: string, prop: string, f: (t: AnimationMotion["tracks"][number], m: AnimationMotion) => AnimationMotion["tracks"][number] | null): Draft => {
  const m = getMotion(d, name);
  if (!m) return d;
  return setMotion(d, name, { ...m, tracks: m.tracks.flatMap((t) => (t.el === el && t.prop === prop ? (f(t, m) ? [f(t, m)!] : []) : [t])) });
};

/** A new track on one property of an element: it starts and ends at the property's resting value (a flat line to edit). */
export function addTrack(d: Draft, name: MotionName, el: string, prop: Prop): Draft {
  const m = getMotion(d, name);
  if (!m || !elementsOf(d).some((e) => e.id === el) || m.tracks.length >= MAX_TRACKS || m.tracks.some((t) => t.el === el && t.prop === prop)) return d;
  const v = DEFAULT_VALUE[prop];
  return setMotion(d, name, { ...m, tracks: [...m.tracks, { el, prop, keys: [{ t: 0, v }, { t: m.durationMs, v }] }] });
}

export const removeTrack = (d: Draft, name: MotionName, el: string, prop: string): Draft => mapTrack(d, name, el, prop, () => null);

/** Changes a key: its time is kept inside the motion and the keys stay in time order (so what the server checks always holds). */
export function setKey(d: Draft, name: MotionName, el: string, prop: string, index: number, change: { t?: number; v?: number; ease?: string | null }): Draft {
  return mapTrack(d, name, el, prop, (track, m) => {
    const old = track.keys[index];
    if (!old) return track;
    const next = { ...old };
    if (change.t !== undefined && Number.isFinite(change.t)) next.t = Math.max(0, Math.min(m.durationMs, Math.round(change.t)));
    if (change.v !== undefined && Number.isFinite(change.v)) next.v = Math.max(-1e6, Math.min(1e6, Math.round(change.v * 1000) / 1000));
    if (change.ease !== undefined) {
      if (change.ease === null || change.ease === "linear") delete next.ease;
      else if ((EASES as readonly string[]).includes(change.ease)) next.ease = change.ease;
    }
    const keys = track.keys.map((k, i) => (i === index ? next : k)).sort((a, b) => a.t - b.t);
    return { ...track, keys };
  });
}

/** Adds a key in the middle of the widest gap, at the value the line has there. */
export function addKey(d: Draft, name: MotionName, el: string, prop: string): Draft {
  return mapTrack(d, name, el, prop, (track, m) => {
    if (track.keys.length >= MAX_KEYS) return track;
    const pts = [...track.keys].sort((a, b) => a.t - b.t);
    let at = 0;
    let widest = -1;
    for (let i = 0; i < pts.length - 1; i++) if (pts[i + 1]!.t - pts[i]!.t > widest) { widest = pts[i + 1]!.t - pts[i]!.t; at = i; }
    if (pts.length === 1) return { ...track, keys: [...pts, { t: m.durationMs, v: pts[0]!.v }] };
    const a = pts[at]!;
    const b = pts[at + 1]!;
    const key = { t: Math.round((a.t + b.t) / 2), v: Math.round(((a.v + b.v) / 2) * 1000) / 1000 };
    return { ...track, keys: [...pts.slice(0, at + 1), key, ...pts.slice(at + 1)] };
  });
}

/** Removes a key; a track always keeps at least one. */
export function removeKey(d: Draft, name: MotionName, el: string, prop: string, index: number): Draft {
  return mapTrack(d, name, el, prop, (track) => (track.keys.length <= 1 ? track : { ...track, keys: track.keys.filter((_, i) => i !== index) }));
}
