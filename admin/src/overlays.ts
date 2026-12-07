// Pure logic of the overlay editor: what dragging does to a zone, the size of the L frame's window in pixels, the links, the checks
// before saving. No React here, so it is tested on its own.
import { drawable } from "./animations";
import type { Animation, Team, Media, Overlay, OverlayDraft, OverlayLayer, OverlaySchedule, OverlayZone, OverlayTimeline, Sponsor, ZoneContent } from "./types";

export const MIN_ZONE = 1; // percent
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const round3 = (v: number) => Math.round(v * 1000) / 1000;
/** Snaps to a grid of `step` percent (0 = free). */
const snapTo = (v: number, step: number) => (step > 0 ? Math.round(v / step) * step : v);

export const newId = (): string => Math.random().toString(36).slice(2, 12).padEnd(8, "0");

export const emptyOverlayDraft = (): OverlayDraft => ({ name: "", canvas: { w: 1920, h: 1080 }, layers: [], scenes: [] });

/** What the server accepts back: the stored overlay without what only the server owns (keys, live state, owner...). */
export function toOverlayDraft(o: Overlay): OverlayDraft {
  return JSON.parse(JSON.stringify({ name: o.name, canvas: o.canvas, layers: o.layers, scenes: o.scenes, controlTeams: o.controlTeams ?? [], groupIds: o.groupIds })) as OverlayDraft;
}

// ----------------------------------------------------------------------------------------------------- moving zones

export type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

/** How far a zone may stick out of the canvas: one canvas away on each side, and always with a bit of it inside (an animation flush against an edge). */
export const EDGE_MIN = -100;
export const EDGE_MAX = 200;

/** Moves a zone by (dx, dy) percent, snapped; it may leave the canvas but keeps at least MIN_ZONE of itself inside. */
export function dragZone(zone: OverlayZone, dx: number, dy: number, step = 0): OverlayZone {
  const x = clamp(snapTo(zone.x + dx, step), Math.max(EDGE_MIN, MIN_ZONE - zone.w), Math.min(100 - MIN_ZONE, EDGE_MAX - zone.w));
  const y = clamp(snapTo(zone.y + dy, step), Math.max(EDGE_MIN, MIN_ZONE - zone.h), Math.min(100 - MIN_ZONE, EDGE_MAX - zone.h));
  return { ...zone, x: round3(x), y: round3(y) };
}

/** Resizes a zone from one of its eight handles by (dx, dy) percent: never smaller than MIN_ZONE; it may go past the canvas edges (up to EDGE_MIN / EDGE_MAX) but keeps a bit inside. */
export function resizeZone(zone: OverlayZone, handle: Handle, dx: number, dy: number, step = 0): OverlayZone {
  let left = zone.x;
  let top = zone.y;
  let right = zone.x + zone.w;
  let bottom = zone.y + zone.h;
  if (handle.includes("w")) left = clamp(snapTo(left + dx, step), EDGE_MIN, Math.min(right - MIN_ZONE, 100 - MIN_ZONE));
  if (handle.includes("e")) right = clamp(snapTo(right + dx, step), Math.max(left + MIN_ZONE, MIN_ZONE), EDGE_MAX);
  if (handle.includes("n")) top = clamp(snapTo(top + dy, step), EDGE_MIN, Math.min(bottom - MIN_ZONE, 100 - MIN_ZONE));
  if (handle.includes("s")) bottom = clamp(snapTo(bottom + dy, step), Math.max(top + MIN_ZONE, MIN_ZONE), EDGE_MAX);
  return { ...zone, x: round3(left), y: round3(top), w: round3(right - left), h: round3(bottom - top) };
}

/** A zone's rectangle in pixels of the canvas. */
export const zonePixels = (zone: Pick<OverlayZone, "x" | "y" | "w" | "h">, canvas: { w: number; h: number }) => ({
  x: Math.round((zone.x / 100) * canvas.w),
  y: Math.round((zone.y / 100) * canvas.h),
  w: Math.round((zone.w / 100) * canvas.w),
  h: Math.round((zone.h / 100) * canvas.h),
});

/**
 * Where the programme goes in an L frame: the layer's `window` zone, in pixels. An overlay cannot shrink the video underneath, so the
 * streaming app scales its picture to exactly this rectangle.
 */
export function windowPixels(layer: OverlayLayer, canvas: { w: number; h: number }) {
  const zone = layer.zones.find((z) => z.role === "window");
  return zone ? zonePixels(zone, canvas) : null;
}

// ---------------------------------------------------------------------------------------------------------- the links

export interface LinkOptions {
  /** Chroma colour for apps that cannot do transparency (6 hex digits, no #). */
  chroma?: string;
  stretch?: boolean;
  /** Where the link is loaded: `camerafi` draws videos on a canvas and closes the app's own player window (`?para=camerafi`). */
  target?: "normal" | "camerafi";
  /** Sound later than the picture, in ms (an app that shows the picture late): `?audio=`. */
  audioDelayMs?: number;
}

/** The two links of an overlay on `base` (the public address of the server, which the person can edit: the panel may be open on a LAN address). */
export function overlayLinks(base: string, overlay: Pick<Overlay, "outKey" | "ctlKey"> & { scoreKey?: string }, options: LinkOptions = {}) {
  const root = base.trim().replace(/\/+$/, "");
  const query = new URLSearchParams();
  if (options.chroma && /^[0-9a-fA-F]{6}$/.test(options.chroma)) query.set("bg", options.chroma.toLowerCase());
  if (options.stretch) query.set("fit", "stretch");
  if (options.target === "camerafi") query.set("para", "camerafi");
  if (options.audioDelayMs && Number.isInteger(options.audioDelayMs) && options.audioDelayMs > 0 && options.audioDelayMs <= 5000) query.set("audio", String(options.audioDelayMs));
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return {
    output: overlay.outKey ? `${root}/o/${overlay.outKey}${suffix}` : "",
    control: overlay.ctlKey ? `${root}/c/${overlay.ctlKey}` : "",
    scorer: overlay.scoreKey ? `${root}/m/${overlay.scoreKey}` : "",
  };
}

export type TriggerAction = "show" | "hide" | "toggle" | "next" | "reset" | "text" | "varAdd" | "varSet" | "clockStart" | "clockStop" | "clockReset" | "clockSet" | "event";
export interface TriggerGroup {
  kind: "layer" | "scene" | "live";
  id: string;
  name: string;
  /** The label of each action and the address that fires it. */
  links: { action: TriggerAction | "scene"; url: string }[];
}

/**
 * The trigger links of an overlay (`/c/<control>/do/...`): one address per action, for Stream Deck, phone shortcuts and Companion.
 * A layer or scene is named by its name when it is unique (readable in a button's settings) and by its id otherwise.
 */
export function triggerLinks(base: string, overlay: Pick<Overlay, "ctlKey" | "layers" | "scenes">): TriggerGroup[] {
  if (!overlay.ctlKey) return [];
  const root = `${base.trim().replace(/\/+$/, "")}/c/${overlay.ctlKey}/do`;
  const ref = (list: { id: string; name: string }[], item: { id: string; name: string }) =>
    encodeURIComponent(list.filter((x) => x.name.trim().toLowerCase() === item.name.trim().toLowerCase()).length === 1 && item.name.trim() ? item.name.trim() : item.id);
  const groups: TriggerGroup[] = overlay.layers.map((layer) => {
    const actions: TriggerAction[] = ["show", "hide", "toggle"];
    if (layer.slides.length > 1 || layer.timing.mode === "recurring" || layer.timing.mode === "cycle") actions.push("next", "reset");
    if (layer.zones.some((z) => z.role === "text")) actions.push("text");
    return {
      kind: "layer" as const,
      id: layer.id,
      name: layer.name,
      links: actions.map((action) => ({ action, url: `${root}/layer/${ref(overlay.layers, layer)}/${action}${action === "text" ? "?text=" : ""}` })),
    };
  });
  for (const scene of overlay.scenes) groups.push({ kind: "scene", id: scene.id, name: scene.name, links: [{ action: "scene", url: `${root}/scene/${ref(overlay.scenes, scene)}` }] });
  // With an animation in the overlay: the addresses a script or a scoreboard device uses to move scores, clocks and events (replace the capitals with the real name).
  const withAnimation = overlay.layers.filter((l) => l.zones.some((z) => z.role === "animation"));
  const uses = withAnimation.flatMap((l) => l.zones.filter((z) => z.role === "animation").map((z) => ({ layer: l, zone: z })));
  const liveLinks = (suffix: string, extra: string) => [
    { action: "varAdd" as const, url: `${root}/var/VARIABLE?delta=1${extra}` },
    { action: "varSet" as const, url: `${root}/var/VARIABLE?value=${extra}` },
    { action: "clockStart" as const, url: `${root}/clock/RELOJ/start${suffix}` },
    { action: "clockStop" as const, url: `${root}/clock/RELOJ/stop${suffix}` },
    { action: "clockReset" as const, url: `${root}/clock/RELOJ/reset${suffix}` },
    { action: "clockSet" as const, url: `${root}/clock/RELOJ/set?seconds=0${extra}` },
    { action: "event" as const, url: `${root}/event/EVENTO${suffix}` },
  ];
  if (uses.length === 1) {
    // one scoreboard: the plain addresses (they move that one, and any other use that has no value of its own)
    groups.push({ kind: "live", id: "live", name: "Marcador, relojes y eventos", links: liveLinks("", "") });
  } else if (uses.length > 1) {
    // several: each one has addresses of its own (`?layer=`, and `&zone=` when a layer holds more than one), so one scoreboard never moves another
    for (const { layer, zone } of uses) {
      const several = layer.zones.filter((z) => z.role === "animation").length > 1;
      const extra = `&layer=${ref(overlay.layers, layer)}${several ? `&zone=${encodeURIComponent(zone.id)}` : ""}`;
      groups.push({ kind: "live", id: `live-${layer.id}-${zone.id}`, name: `Marcador, relojes y eventos · ${layer.name}${several ? ` (zona ${layer.zones.indexOf(zone) + 1})` : ""}`, links: liveLinks(`?${extra.slice(1)}`, extra) });
    }
  }
  return groups;
}

/** The address the panel is served from, as a starting point for the links (mixed content: `http` links do not load on an `https` page). */
export const defaultBase = (): string => (typeof location === "undefined" ? "" : location.origin);

/** A warning when the address cannot work for a streaming app. */
export function baseProblem(base: string): "empty" | "invalid" | "local" | null {
  const text = base.trim();
  if (!text) return "empty";
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return "invalid";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "invalid";
  // Another device cannot reach "localhost", and phone apps usually refuse plain http.
  if (/^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(url.hostname)) return "local";
  return null;
}

// -------------------------------------------------------------------------------------------------- checks and display

export type DraftProblem = "name" | "layerName" | "noSlides" | "duration" | "everyShort" | "tooMany" | "scheduleRange" | "scheduleDaily" | null;

/** The first thing wrong with a draft before it is sent (the server validates again; this saves a round trip and says it in Spanish). */
export function draftProblem(draft: OverlayDraft): DraftProblem {
  if (!draft.name.trim()) return "name";
  if (draft.layers.length > 12) return "tooMany";
  for (const layer of draft.layers) {
    if (!layer.name.trim()) return "layerName";
    if (layer.slides.length === 0) return "noSlides";
    for (let i = 0; i < layer.slides.length; i++) {
      const d = layer.slides[i]?.durationMs ?? 0;
      const lastOfManual = layer.timing.mode === "manual" && i === layer.slides.length - 1;
      if (!Number.isInteger(d) || d < 0 || d > 3_600_000 || (d !== 0 && d < 1000) || (d === 0 && !lastOfManual)) return "duration";
    }
    if (layer.timing.mode === "recurring" && layer.slides.some((s) => s.durationMs > layer.timing.everyMs)) return "everyShort";
    const sc = layer.schedule;
    if (sc) {
      if (sc.from !== null && sc.to !== null && sc.from >= sc.to) return "scheduleRange";
      if (sc.daily && sc.daily.start === sc.daily.end) return "scheduleDaily";
    }
  }
  return null;
}

// ------------------------------------------------------------------------------------------------------ summaries for closed cards

/** What a slide puts on screen, in a few words (a sponsor, a file, a text), for the header of its card. */
export function slideSummary(layer: OverlayLayer, slide: OverlayLayer["slides"][number], media: readonly Media[], sponsors: readonly Sponsor[], animations: readonly Animation[] = []): string {
  for (const zone of layer.zones) {
    if (zone.role !== "image" && zone.role !== "video" && zone.role !== "text" && zone.role !== "animation") continue;
    const content = Object.hasOwn(slide.contents, zone.id) ? slide.contents[zone.id] : zone.content;
    if (content?.type === "animation") return animations.find((a) => a.id === content.animationId)?.name ?? "…";
    if (content?.type === "sponsor") return sponsors.find((s) => s.id === content.sponsorId)?.name ?? "…";
    if (content?.type === "media") return media.find((m) => m.id === content.mediaId)?.name ?? "…";
    if (content?.type === "text" && content.text.trim()) return content.text.trim().slice(0, 40);
  }
  return "";
}

/** "3 elementos · 40 s" (an element that stays until hidden has no length: "…y uno sin fin"). */
export function slidesSummary(slides: readonly { durationMs: number }[]): string {
  const total = slides.reduce((n, s) => n + s.durationMs, 0);
  const endless = slides.some((s) => s.durationMs === 0);
  const count = `${slides.length} ${slides.length === 1 ? "elemento" : "elementos"}`;
  if (slides.length === 0) return count;
  return endless ? `${count} · hasta que lo quites` : `${count} · ${spokenDuration(total)}`;
}

// ------------------------------------------------------------------------------------------------------ typing a time

const TIME_UNITS: Record<string, number> = {
  s: 1, sg: 1, seg: 1, segs: 1, segundo: 1, segundos: 1, sec: 1, secs: 1, second: 1, seconds: 1,
  m: 60, min: 60, mins: 60, minuto: 60, minutos: 60, minute: 60, minutes: 60,
  h: 3600, hr: 3600, hrs: 3600, hora: 3600, horas: 3600, hour: 3600, hours: 3600,
};

/**
 * A time as a person writes it, in seconds (or null when it is not understood): "90", "1:30", "1:02:03", "2 min", "1h 30m", "1,5 min",
 * "2 minutos 30 segundos". A bare number is seconds; a clock reads minutes:seconds or hours:minutes:seconds.
 */
export function parseDuration(input: string): number | null {
  const text = input.trim().toLowerCase().replace(/(\d),(\d)/g, "$1.$2");
  if (text === "") return null;
  if (/^\d+(\.\d+)?$/.test(text)) return Number(text);
  const clock = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(text);
  if (clock) {
    const [a, b, c] = [Number(clock[1]), Number(clock[2]), clock[3] === undefined ? null : Number(clock[3])];
    if (c === null) return b < 60 ? a * 60 + b : null;
    return b < 60 && c < 60 ? a * 3600 + b * 60 + c : null;
  }
  const part = /(\d+(?:\.\d+)?)\s*([a-z]+)/g;
  let total = 0;
  let rest = text;
  let found = false;
  for (const m of text.matchAll(part)) {
    const unit = TIME_UNITS[m[2]!];
    if (unit === undefined) return null;
    total += Number(m[1]) * unit;
    rest = rest.replace(m[0], "");
    found = true;
  }
  // What is left may only be separators ("1 h y 30 min", "2 min, 30 s").
  return found && /^[\s,y]*$/.test(rest) ? total : null;
}

/** A time in words for people: "45 s", "2 min 5 s", "1 h 30 min", "1 h 2 min 3 s" (from milliseconds). */
export function spokenDuration(ms: number): string {
  if (ms <= 0) return "0 s";
  const total = Math.round(ms / 100) / 10;
  if (total < 60) return `${Number.isInteger(total) ? total : total.toFixed(1)} s`;
  const whole = Math.round(total);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const sec = whole % 60;
  return [h ? `${h} h` : "", m ? `${m} min` : "", sec ? `${sec} s` : ""].filter(Boolean).join(" ");
}

// ------------------------------------------------------------------------------------------------------ addresses of the pages

export const OVERLAYS_LIST = "#/overlays";
export const designerHash = (id: string) => `#/overlays/edit/${id}`;
export const controlHash = (id: string) => `#/overlays/control/${id}`;

// ------------------------------------------------------------------------------------------------------ repeat and video length

export type Repeat = "once" | "loop";

/** How a layer repeats: what was chosen, or what its mode always did (a manual layer plays once per Show, the others go on again). */
export const repeatOf = (timing: { mode: string; repeat?: Repeat }): Repeat => timing.repeat ?? (timing.mode === "manual" ? "once" : "loop");

/** The video a slide puts on screen (its own, or the zone's), or null when it shows none. */
export function videoOfSlide(layer: OverlayLayer, slide: OverlayLayer["slides"][number], media: readonly Media[]): Media | null {
  for (const zone of layer.zones) {
    if (zone.role !== "video") continue;
    const content = Object.hasOwn(slide.contents, zone.id) ? slide.contents[zone.id] : zone.content;
    if (content?.type !== "media") continue;
    const found = media.find((m) => m.id === content.mediaId && m.type === "video");
    if (found) return found;
  }
  return null;
}

/** The length of a slide that lasts as long as its video: whole seconds, rounded up, within what a slide may last. */
export const slideMsForVideo = (seconds: number): number => Math.min(3_600_000, Math.max(1000, Math.ceil(seconds) * 1000));

/** Reads a video's length from its metadata (the browser fetches only the first bytes); null if it cannot be read. */
export function readVideoSeconds(url: string, timeoutMs = 8000): Promise<number | null> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    const done = (value: number | null) => {
      clearTimeout(timer);
      video.removeAttribute("src");
      video.load();
      resolve(value);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    video.preload = "metadata";
    video.onloadedmetadata = () => done(Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null);
    video.onerror = () => done(null);
    video.src = url;
  });
}

// ------------------------------------------------------------------------------------------------------ preview

/** A zone's content as the preview page draws it (what the server's output view gives it, with the panel's own file addresses). */
export type PreviewContent = { type: "image" | "video"; url: string; name?: string; animated?: boolean } | { type: "text"; text: string } | ReturnType<typeof drawable> | null;

function previewContent(content: ZoneContent, media: readonly Media[], sponsors: readonly Sponsor[], animations: readonly Animation[], teams: readonly Team[], url: (m: Media) => string): PreviewContent {
  if (!content) return null;
  if (content.type === "animation") {
    const a = animations.find((x) => x.id === content.animationId);
    return a ? drawable(a, content.params, (id) => { const m = media.find((x) => x.id === id); return m ? url(m) : null; }, teams) : null;
  }
  if (content.type === "text") return { type: "text", text: content.text };
  if (content.type === "media") {
    const m = media.find((x) => x.id === content.mediaId);
    return m ? { type: m.type, url: url(m), animated: m.animated === true } : null;
  }
  const sponsor = sponsors.find((s) => s.id === content.sponsorId);
  const m = media.find((x) => x.id === (sponsor?.logoMediaIds[content.logoIndex ?? 0] ?? sponsor?.logoMediaIds[0] ?? ""));
  return sponsor && m ? { type: "image", url: url(m), name: sponsor.name } : null;
}

/**
 * The overlay being designed in the shape the preview page (output.js in preview mode) takes: the same fields the server's output view
 * has, with each slide carrying the content of every zone (its own, or else the zone's), and no live state: the page simulates that.
 */
export function previewDraft(draft: OverlayDraft, media: readonly Media[], sponsors: readonly Sponsor[], url: (m: Media) => string, animations: readonly Animation[] = [], teams: readonly Team[] = []) {
  return {
    name: draft.name,
    canvas: draft.canvas,
    scenes: draft.scenes.map((s) => ({ id: s.id, name: s.name, layers: s.layers })),
    layers: draft.layers.map((l) => ({
      id: l.id,
      format: l.format,
      timing: l.timing,
      schedule: l.schedule ?? null,
      transition: l.transition,
      zones: l.zones.map((z) => ({ id: z.id, role: z.role, x: z.x, y: z.y, w: z.w, h: z.h, fit: z.fit, bg: z.bg, radius: z.radius, opacity: z.opacity, style: z.style ?? null, loop: z.loop === true, sound: z.sound === true, canvas: z.canvas === true, closePlayer: z.closePlayer === true, audioDelayMs: z.audioDelayMs ?? 0, ...(z.role === "animation" ? { zoom: z.zoom ?? 1 } : {}) })),
      slides: l.slides.map((sl) => ({
        id: sl.id,
        durationMs: sl.durationMs,
        contents: Object.fromEntries(l.zones.map((z) => [z.id, previewContent(Object.hasOwn(sl.contents, z.id) ? (sl.contents[z.id] ?? null) : z.content, media, sponsors, animations, teams, url)])),
      })),
    })),
  };
}

/** What the preview page reports about each layer (see reportPreview in output.js), turned into the label of its chip. */
export interface PreviewLayerState {
  id: string;
  enabled: boolean;
  visible: boolean;
  forced: boolean;
  slide: number | null;
  outside: boolean;
  next: number | null;
}

export function previewStatus(layer: PreviewLayerState, now: number, manual: boolean): { kind: "live" | "wait" | "off"; text: string } {
  if (layer.enabled && layer.visible) return { kind: "live", text: "En pantalla" };
  if (!layer.enabled && !manual) return { kind: "off", text: "Apagada" };
  if (layer.outside) return { kind: "off", text: "Fuera de horario" };
  if (manual || layer.next === null) return { kind: "off", text: "Oculta" };
  return { kind: "wait", text: `Aparece en ${durationLabel(Math.max(1000, layer.next - now))}` };
}

export const PREVIEW_SPEEDS = [1, 5, 10, 30, 60] as const;

// ------------------------------------------------------------------------------------------------------ media picker

export interface PickerItem {
  key: string;
  name: string;
  detail: string;
}

/** The items whose name or detail contains every word typed (ignoring case and accents); all of them for an empty search. */
export function filterPickerItems(items: readonly PickerItem[], query: string): PickerItem[] {
  const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...items];
  return items.filter((i) => {
    const hay = plain(`${i.name} ${i.detail}`);
    return words.every((w) => hay.includes(w));
  });
}

// ------------------------------------------------------------------------------------------------------ calendar schedule

export const browserOffsetMin = (): number => -new Date().getTimezoneOffset() || 0;

export const emptySchedule = (utcOffsetMin = browserOffsetMin()): OverlaySchedule => ({ from: null, to: null, days: [], daily: null, utcOffsetMin });

/** An epoch time as the value of a `datetime-local` input, on the schedule's own clock. */
export const msToLocalInput = (ms: number | null, offsetMin: number): string => (ms === null ? "" : new Date(ms + offsetMin * 60_000).toISOString().slice(0, 16));

/** The other way: what the input holds is a time on the schedule's clock; "" means no limit. Null when it is not a date. */
export function localInputToMs(value: string, offsetMin: number): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const t = Date.parse(`${value}:00Z`);
  return Number.isFinite(t) ? t - offsetMin * 60_000 : null;
}

/** Minutes since midnight as "HH:MM" for a `time` input (the end of the day, 1440, is "00:00"). */
export const minutesToTime = (m: number): string => `${String(Math.floor((m % 1440) / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** "HH:MM" as minutes; as the end of a window, "00:00" is the end of the day. */
export function timeToMinutes(value: string, asEnd = false): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  return asEnd && minutes === 0 ? 1440 : minutes;
}

export const offsetLabel = (min: number): string => `UTC${min < 0 ? "−" : "+"}${String(Math.floor(Math.abs(min) / 60)).padStart(2, "0")}:${String(Math.abs(min) % 60).padStart(2, "0")}`;

/** Every half hour from UTC−12:00 to UTC+14:00 (the offsets in use), plus the person's own if it is odd. */
export function offsetOptions(current: number): number[] {
  const list: number[] = [];
  for (let m = -720; m <= 840; m += 30) list.push(m);
  if (!list.includes(current)) list.push(current);
  return list.sort((a, b) => a - b);
}

const DAY_NAMES = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];

/** One line for a schedule: "lun a vie · 20:00–22:00 · desde 07/12/2026 20:00 · UTC−05:00". Empty when it limits nothing. */
export function scheduleSummary(sc: OverlaySchedule | null | undefined): string {
  if (!sc) return "";
  const parts: string[] = [];
  if (sc.days.length > 0 && sc.days.length < 7) {
    const runs: string[] = [];
    for (let i = 0; i < sc.days.length; ) {
      let j = i;
      while (j + 1 < sc.days.length && sc.days[j + 1] === sc.days[j]! + 1) j++;
      runs.push(j - i >= 2 ? `${DAY_NAMES[sc.days[i]!]} a ${DAY_NAMES[sc.days[j]!]}` : sc.days.slice(i, j + 1).map((d) => DAY_NAMES[d]).join(", "));
      i = j + 1;
    }
    parts.push(runs.join(", "));
  }
  if (sc.daily) parts.push(`${minutesToTime(sc.daily.start)}–${sc.daily.end === 1440 ? "24:00" : minutesToTime(sc.daily.end)}`);
  const show = (ms: number) => msToLocalInput(ms, sc.utcOffsetMin).replace("T", " ");
  if (sc.from !== null) parts.push(`desde ${show(sc.from)}`);
  if (sc.to !== null) parts.push(`hasta ${show(sc.to)}`);
  return parts.length ? `${parts.join(" · ")} · ${offsetLabel(sc.utcOffsetMin)}` : "";
}

/** "1 min 30 s" / "20 s" / "indefinida". */
export function durationLabel(ms: number): string {
  if (ms === 0) return "∞";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return s % 60 === 0 ? `${m} min` : `${m} min ${s % 60} s`;
}

/** A long time for a report: "45 s", "12 min 05 s", "3 h 02 min". */
export function longDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${String(s % 60).padStart(2, "0")} s`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

/** The ranges the report offers, ending now. */
export const REPORT_RANGES = [
  { key: "24h", hours: 24 },
  { key: "7d", hours: 24 * 7 },
  { key: "30d", hours: 24 * 30 },
] as const;

/** The bars of a layer's timeline: where each window of visibility goes on a strip that spans `from`..`to`, in percent. */
export function timelineBars(windows: OverlayTimeline["layers"][number]["windows"], from: number, to: number) {
  const span = Math.max(1, to - from);
  return windows
    .filter((w) => w.end > from && w.start < to)
    .map((w) => {
      const start = Math.max(w.start, from);
      const end = Math.min(w.end, to);
      return { left: round3(((start - from) / span) * 100), width: round3(Math.max(((end - start) / span) * 100, 0.4)), forced: w.forced, slide: w.slide };
    });
}

/** Seconds to ms and back for the form fields. */
export const toMs = (seconds: number): number => Math.round(seconds * 1000);
export const toSeconds = (ms: number): number => Math.round(ms) / 1000;
