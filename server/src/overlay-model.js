import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { ValidationError } from "./model.js";

/**
 * Overlays: web pages with a transparent background that OBS, Camerafi Live, Prism Live, Switcher Studio... load as a browser source.
 * An overlay has LAYERS drawn one over the other; a layer has ZONES (rectangles, in percent of the canvas) and SLIDES (what goes
 * in each zone, one after the other) and says WHEN it is on screen (always / in turns / every so often / only when asked).
 * The rules that decide what is on screen at a given time are in overlay-core.cjs; this file only validates what is stored.
 */

export const OVERLAY_FORMATS = ["recurring-logo", "bottom-banner", "l-frame", "spot", "segment-sponsor", "sponsor-break", "thanks", "custom"];
export const ZONE_ROLES = ["box", "image", "video", "text", "window", "animation"];
export const TIMING_MODES = ["always", "cycle", "recurring", "manual"];
export const OVERLAY_TRANSITIONS = ["none", "fade", "slide-left", "slide-right", "slide-up", "slide-down", "zoom"];
export const TEXT_FONTS = ["sans", "serif", "mono"];

export const MAX_OVERLAY_LAYERS = 12;
export const MAX_LAYER_ZONES = 12;
export const MAX_LAYER_SLIDES = 40;
export const MAX_OVERLAY_SCENES = 12;
export const MAX_SPONSOR_LOGOS = 8;
export const MAX_CONTROL_TEAMS = 20;
export const MAX_NAME = 80;
export const MAX_TEXT = 500;
const core = createRequire(import.meta.url)("./overlay-core.cjs");
const DAY_MS = 24 * 3600 * 1000;
const MAX_SLIDE_MS = 3600 * 1000;
const MAX_TRANSITION_MS = 5000;

/** Names that would do harm as keys of a plain object. */
const RESERVED = new Set(["__proto__", "constructor", "prototype"]);
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const COLOR = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;

const fail = (message) => {
  throw new ValidationError(message);
};

const newId = () => randomUUID().replace(/-/g, "").slice(0, 10);

function idOf(raw, label, seen) {
  const id = raw === undefined || raw === null ? newId() : raw;
  if (typeof id !== "string" || !ID.test(id) || RESERVED.has(id)) fail(`${label} must be 1-40 letters, digits, - or _`);
  if (seen.has(id)) fail(`${label} is repeated`);
  seen.add(id);
  return id;
}

function nameOf(value, label) {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name) fail(`${label} is required`);
  if (name.length > MAX_NAME) fail(`${label} is too long (at most ${MAX_NAME} characters)`);
  return name;
}

function number(value, label, min, max) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) fail(`${label} must be a number between ${min} and ${max}`);
  return Math.round(value * 1000) / 1000;
}

function integer(value, label, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) fail(`${label} must be an integer between ${min} and ${max}`);
  return value;
}

function color(value, label) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || !COLOR.test(value)) fail(`${label} must be null or a colour like #1f1f1f`);
  return value.toLowerCase();
}

export const defaultTransition = (type = "fade", durationMs = 600) => ({ in: { type, durationMs }, out: { type, durationMs } });

function parseOverlayTransition(raw, label = "transition") {
  if (raw === undefined) return defaultTransition();
  if (typeof raw !== "object" || raw === null) fail(`${label} must be an object`);
  const one = (value, name) => {
    if (typeof value !== "object" || value === null) fail(`${label}.${name} must be an object`);
    if (!OVERLAY_TRANSITIONS.includes(value.type)) fail(`${label}.${name}.type must be one of ${OVERLAY_TRANSITIONS.join(", ")}`);
    return { type: value.type, durationMs: value.type === "none" ? 0 : integer(value.durationMs, `${label}.${name}.durationMs`, 0, MAX_TRANSITION_MS) };
  };
  return { in: one(raw.in, "in"), out: one(raw.out, "out") };
}

/**
 * What a zone shows: an image or a video of the library, a sponsor's logo, or a text. `ctx` says what the editor may use.
 * Returns null for "nothing".
 */
function parseContent(raw, role, ctx, label) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "object") fail(`${label} must be an object or null`);
  if (role === "text") {
    if (raw.type !== "text") fail(`${label}.type must be "text" for a text zone`);
    if (typeof raw.text !== "string" || raw.text.length > MAX_TEXT) fail(`${label}.text must be a string of at most ${MAX_TEXT} characters`);
    return { type: "text", text: raw.text };
  }
  if (role === "animation") {
    if (raw.type !== "animation") fail(`${label}.type must be "animation" for an animation zone`);
    const def = typeof raw.animationId === "string" ? ctx.animations?.get(raw.animationId) : undefined;
    if (!def) fail(`${label}.animationId does not match any animation you can use`);
    return { type: "animation", animationId: raw.animationId, params: parseAnimationParams(raw.params, def.params, `${label}.params`, ctx) };
  }
  if (role === "image" && raw.type === "sponsor") {
    if (typeof raw.sponsorId !== "string" || !ctx.sponsorIds.has(raw.sponsorId)) fail(`${label}.sponsorId does not match any sponsor you can use`);
    const content = { type: "sponsor", sponsorId: raw.sponsorId };
    if (raw.logoIndex !== undefined) content.logoIndex = integer(raw.logoIndex, `${label}.logoIndex`, 0, MAX_SPONSOR_LOGOS - 1);
    return content;
  }
  if ((role === "image" || role === "video") && raw.type === "media") {
    if (typeof raw.mediaId !== "string" || !ctx.mediaTypes.has(raw.mediaId)) fail(`${label}.mediaId does not match any media you can use`);
    if (ctx.mediaTypes.get(raw.mediaId) !== role) fail(`${label}: a ${role} zone needs a ${role}`);
    return { type: "media", mediaId: raw.mediaId };
  }
  return fail(`${label} is not valid for a ${role} zone`);
}

/** What a person filled in for an animation's parameters: only the ones it declares, each of the right kind. */
export function parseAnimationParams(raw, declared, label, ctx) {
  const given = raw === undefined || raw === null ? {} : raw;
  if (typeof given !== "object" || Array.isArray(given)) fail(`${label} must be an object`);
  const out = {};
  for (const param of declared) {
    if (param.type === "team") {
      // Two stored values: the name typed for it (shown when no team is chosen) and the team of the library, if any.
      if (Object.hasOwn(given, param.id)) {
        if (typeof given[param.id] !== "string" || given[param.id].length > 100) fail(`${label}.${param.id} must be a text of at most 100 characters`);
        out[param.id] = given[param.id];
      }
      const teamKey = `${param.id}Team`;
      if (Object.hasOwn(given, teamKey) && given[teamKey] !== null) {
        if (typeof given[teamKey] !== "string" || !ctx?.teams?.has(given[teamKey])) fail(`${label}.${teamKey} does not match any team you can use`);
        out[teamKey] = given[teamKey];
      }
      continue;
    }
    if (!Object.hasOwn(given, param.id)) continue;
    const value = given[param.id];
    if (param.type === "text") {
      if (typeof value !== "string" || value.length > 100) fail(`${label}.${param.id} must be a text of at most 100 characters`);
      out[param.id] = value;
    } else if (param.type === "image") {
      // A picture of the library the editor can see (or that was already there): null clears it.
      if (value === null) continue;
      if (typeof value !== "string" || !ctx?.mediaTypes?.has(value)) fail(`${label}.${param.id} does not match any picture you can use`);
      if (ctx.mediaTypes.get(value) !== "image") fail(`${label}.${param.id} must be a picture`);
      out[param.id] = value;
    } else if (param.type === "color") out[param.id] = color(value, `${label}.${param.id}`) ?? fail(`${label}.${param.id} is required`);
    else out[param.id] = number(value, `${label}.${param.id}`, -100000, 100000);
  }
  return out;
}

function parseTextStyle(raw, label, maxSize = 40) {
  const style = raw === undefined ? {} : raw;
  if (typeof style !== "object" || style === null) fail(`${label} must be an object`);
  const font = style.font ?? "sans";
  if (!TEXT_FONTS.includes(font)) fail(`${label}.font must be one of ${TEXT_FONTS.join(", ")}`);
  const align = style.align ?? "center";
  if (!["left", "center", "right"].includes(align)) fail(`${label}.align must be left, center or right`);
  return {
    color: color(style.color ?? "#ffffff", `${label}.color`),
    size: number(style.size ?? 4, `${label}.size`, 0.5, maxSize), // percent of the canvas height (of the zone's height in an animation)
    weight: style.weight === "bold" ? "bold" : "normal",
    italic: style.italic === true,
    align,
    font,
  };
}

function parseZone(raw, ctx, seen, label) {
  if (typeof raw !== "object" || raw === null) fail(`${label} must be an object`);
  if (!ZONE_ROLES.includes(raw.role)) fail(`${label}.role must be one of ${ZONE_ROLES.join(", ")}`);
  const id = idOf(raw.id, `${label}.id`, seen);
  // A zone may stick out of the canvas (an animation that stretches past one edge and sits flush against it): what is outside is not shown,
  // but at least part of it must be inside, and it may not go further than one canvas away on each side.
  const x = number(raw.x, `${label}.x`, -100, 100);
  const y = number(raw.y, `${label}.y`, -100, 100);
  const w = number(raw.w, `${label}.w`, 0.1, 300);
  const h = number(raw.h, `${label}.h`, 0.1, 300);
  if (x + w <= 0 || x >= 100 || y + h <= 0 || y >= 100) fail(`${label} is completely outside the canvas`);
  if (x + w > 200 || y + h > 200) fail(`${label} goes too far outside the canvas`);
  const zone = {
    id,
    role: raw.role,
    x,
    y,
    w,
    h,
    fit: raw.fit === "cover" ? "cover" : "contain",
    bg: color(raw.bg, `${label}.bg`),
    radius: number(raw.radius ?? 0, `${label}.radius`, 0, 50),
    opacity: number(raw.opacity ?? 1, `${label}.opacity`, 0, 1),
    content: parseContent(raw.content, raw.role, ctx, `${label}.content`),
  };
  if (raw.role === "text") zone.style = parseTextStyle(raw.style, `${label}.style`);
  // Zoom of an animation inside its zone (1 = as drawn): it grows or shrinks around the centre of the zone, keeping its proportions.
  if (raw.role === "animation") zone.zoom = number(raw.zoom ?? 1, `${label}.zoom`, 0.1, 5);
  // A video shorter than its element: play again from the start until the element ends (false: it plays once and stays on its last picture).
  if (raw.role === "video") zone.loop = raw.loop === true;
  // Sound: off by default (browsers only autoplay muted); the streaming app decides whether it can carry the page's audio.
  if (raw.role === "video") zone.sound = raw.sound === true;
  // Drawn on a canvas instead of showing the <video>: for apps that open a video in a player window of their own.
  if (raw.role === "video") zone.canvas = raw.canvas === true;
  // Close the app's own player window (iPhone) when the video ends or is hidden: leave native full screen and, if it stays, reload the page.
  if (raw.role === "video") zone.closePlayer = raw.closePlayer === true;
  // With sound: the sound can come from a separate <audio> that starts this many ms after the picture (when an app shows the picture late: the sound would be ahead).
  if (raw.role === "video") zone.audioDelayMs = integer(raw.audioDelayMs ?? 0, `${label}.audioDelayMs`, 0, 5000);
  return zone;
}

function parseTiming(raw, slides, label = "timing") {
  if (typeof raw !== "object" || raw === null) fail(`${label} must be an object`);
  if (!TIMING_MODES.includes(raw.mode)) fail(`${label}.mode must be one of ${TIMING_MODES.join(", ")}`);
  const timing = {
    mode: raw.mode,
    delayMs: integer(raw.delayMs ?? 0, `${label}.delayMs`, 0, DAY_MS),
    everyMs: integer(raw.everyMs ?? 60_000, `${label}.everyMs`, 1000, DAY_MS),
    gapMs: integer(raw.gapMs ?? 0, `${label}.gapMs`, 0, DAY_MS),
  };
  // How it repeats. Left out, a manual layer plays once per Show and the others go on again and again, as they always did.
  if (raw.repeat !== undefined && raw.repeat !== null) {
    if (raw.repeat !== "once" && raw.repeat !== "loop") fail(`${label}.repeat must be "once" or "loop"`);
    timing.repeat = raw.repeat;
  }
  // Only a waiting screen (a manual layer's last slide) may stay up with no end: 0 means "until someone hides it".
  slides.forEach((slide, i) => {
    if (slide.durationMs === 0 && !(timing.mode === "manual" && i === slides.length - 1)) {
      fail(`slides[${i}].durationMs can only be 0 on the last slide of a manual layer`);
    }
  });
  return timing;
}

/**
 * The calendar schedule of a layer, or null for "always allowed". Times are epoch milliseconds; the daily window is in minutes since
 * midnight of the schedule's own clock (UTC + utcOffsetMin); days are weekdays (0 = Sunday).
 */
function parseSchedule(raw, label = "schedule") {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) fail(`${label} must be an object or null`);
  const MAX_TIME = 4_102_444_800_000; // 2100-01-01
  const time = (v, name) => (v === undefined || v === null ? null : integer(v, `${label}.${name}`, 0, MAX_TIME));
  const from = time(raw.from, "from");
  const to = time(raw.to, "to");
  if (from !== null && to !== null && from >= to) fail(`${label}.from must be before ${label}.to`);
  let days = [];
  if (raw.days !== undefined && raw.days !== null) {
    if (!Array.isArray(raw.days) || raw.days.length > 7) fail(`${label}.days must be a list of at most 7 weekdays`);
    days = [...new Set(raw.days.map((d, i) => integer(d, `${label}.days[${i}]`, 0, 6)))].sort((a, b) => a - b);
    if (days.length === 7) days = [];
  }
  let daily = null;
  if (raw.daily !== undefined && raw.daily !== null) {
    if (typeof raw.daily !== "object" || Array.isArray(raw.daily)) fail(`${label}.daily must be an object or null`);
    const start = integer(raw.daily.start, `${label}.daily.start`, 0, 1439);
    const end = integer(raw.daily.end, `${label}.daily.end`, 1, 1440);
    if (start === end) fail(`${label}.daily.start and end must differ`);
    // 00:00-24:00 is the whole day: nothing to restrict.
    if (!(start === 0 && end === 1440)) daily = { start, end };
  }
  const utcOffsetMin = integer(raw.utcOffsetMin ?? 0, `${label}.utcOffsetMin`, -840, 840);
  if (from === null && to === null && days.length === 0 && daily === null) return null;
  return { from, to, days, daily, utcOffsetMin };
}

/** How a button of the control looks (a layer's or a scene's), or null for the default look. */
function parsePad(raw, label) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) fail(`${label} must be an object or null`);
  let text = null;
  if (raw.label !== undefined && raw.label !== null) {
    if (typeof raw.label !== "string") fail(`${label}.label must be text`);
    text = raw.label.trim().slice(0, 1000);
    if (text.length > core.PAD_LABEL_MAX) fail(`${label}.label may have at most ${core.PAD_LABEL_MAX} characters`);
    if (text === "") text = null;
  }
  let colour = null;
  if (raw.color !== undefined && raw.color !== null) {
    if (!Object.hasOwn(core.PAD_COLORS, raw.color)) fail(`${label}.color must be one of ${Object.keys(core.PAD_COLORS).join(", ")}`);
    colour = raw.color;
  }
  const hidden = raw.hidden === true;
  return text === null && colour === null && !hidden ? null : { label: text, color: colour, hidden };
}

function parseSlide(raw, zones, ctx, seen, label) {
  if (typeof raw !== "object" || raw === null) fail(`${label} must be an object`);
  const id = idOf(raw.id, `${label}.id`, seen);
  const durationMs = integer(raw.durationMs ?? 10_000, `${label}.durationMs`, 0, MAX_SLIDE_MS);
  if (durationMs !== 0 && durationMs < 1000) fail(`${label}.durationMs must be 0 (until hidden) or at least 1000`);
  const contents = {};
  const given = raw.contents ?? {};
  if (typeof given !== "object" || given === null || Array.isArray(given)) fail(`${label}.contents must be an object`);
  for (const [zoneId, content] of Object.entries(given)) {
    const zone = zones.find((z) => z.id === zoneId);
    if (!zone) fail(`${label}.contents.${zoneId} is not a zone of this layer`);
    contents[zoneId] = parseContent(content, zone.role, ctx, `${label}.contents.${zoneId}`);
  }
  return { id, durationMs, contents };
}

function parseLayer(raw, ctx, seen, label) {
  if (typeof raw !== "object" || raw === null) fail(`${label} must be an object`);
  if (!OVERLAY_FORMATS.includes(raw.format)) fail(`${label}.format must be one of ${OVERLAY_FORMATS.join(", ")}`);
  const id = idOf(raw.id, `${label}.id`, seen);
  if (!Array.isArray(raw.zones) || raw.zones.length === 0 || raw.zones.length > MAX_LAYER_ZONES) fail(`${label}.zones must have between 1 and ${MAX_LAYER_ZONES} zones`);
  const zoneIds = new Set();
  const zones = raw.zones.map((z, i) => parseZone(z, ctx, zoneIds, `${label}.zones[${i}]`));
  if (!Array.isArray(raw.slides) || raw.slides.length === 0 || raw.slides.length > MAX_LAYER_SLIDES) fail(`${label}.slides must have between 1 and ${MAX_LAYER_SLIDES} slides`);
  const slideIds = new Set();
  const slides = raw.slides.map((s, i) => parseSlide(s, zones, ctx, slideIds, `${label}.slides[${i}]`));
  return {
    id,
    name: nameOf(raw.name, `${label}.name`),
    format: raw.format,
    zones,
    slides,
    timing: parseTiming(raw.timing, slides, `${label}.timing`),
    schedule: parseSchedule(raw.schedule, `${label}.schedule`),
    pad: parsePad(raw.pad, `${label}.pad`),
    transition: parseOverlayTransition(raw.transition, `${label}.transition`),
  };
}

/**
 * Validates and normalises an overlay body (everything but its keys and its live state, which the server owns).
 * `ctx` = { mediaTypes: Map(id -> "image" | "video") of the media the editor may use, sponsorIds: Set }.
 */
export function parseOverlay(body, ctx) {
  if (typeof body !== "object" || body === null) fail("body must be an object");
  const name = nameOf(body.name, "name");
  const canvas = body.canvas === undefined ? { w: 1920, h: 1080 } : { w: integer(body.canvas?.w, "canvas.w", 320, 7680), h: integer(body.canvas?.h, "canvas.h", 320, 7680) };
  if (!Array.isArray(body.layers) || body.layers.length > MAX_OVERLAY_LAYERS) fail(`layers must be an array of at most ${MAX_OVERLAY_LAYERS}`);
  const layerIds = new Set();
  const layers = body.layers.map((l, i) => parseLayer(l, ctx, layerIds, `layers[${i}]`));
  const scenesRaw = body.scenes ?? [];
  if (!Array.isArray(scenesRaw) || scenesRaw.length > MAX_OVERLAY_SCENES) fail(`scenes must be an array of at most ${MAX_OVERLAY_SCENES}`);
  const sceneIds = new Set();
  const scenes = scenesRaw.map((s, i) => {
    const label = `scenes[${i}]`;
    if (typeof s !== "object" || s === null) fail(`${label} must be an object`);
    const on = {};
    for (const [layerId, value] of Object.entries(s.layers ?? {})) {
      if (!layerIds.has(layerId)) fail(`${label}.layers.${layerId} is not a layer of this overlay`);
      if (typeof value !== "boolean") fail(`${label}.layers.${layerId} must be true or false`);
      on[layerId] = value;
    }
    return { id: idOf(s.id, `${label}.id`, sceneIds), name: nameOf(s.name, `${label}.name`), layers: on, pad: parsePad(s.pad, `${label}.pad`) };
  });
  // The order of the buttons of the control: only ids that exist, each once; the rest follow in the order they are defined.
  const order = (ids, known) => (Array.isArray(ids) ? [...new Set(ids.filter((id) => typeof id === "string" && known.has(id)))] : []);
  const controlOrder = { layers: order(body.controlOrder?.layers, layerIds), scenes: order(body.controlOrder?.scenes, sceneIds) };
  // The teams the control may pick from while on air (the control link has no account and cannot see the library): a short list chosen by the editor.
  const rawTeams = body.controlTeams ?? [];
  if (!Array.isArray(rawTeams) || rawTeams.length > MAX_CONTROL_TEAMS) fail(`controlTeams must be a list of at most ${MAX_CONTROL_TEAMS} teams`);
  const controlTeams = [...new Set(rawTeams)].map((id) => {
    if (typeof id !== "string" || !ctx.teams?.has(id)) fail("controlTeams has a team you cannot use");
    return id;
  });
  return { name, canvas, layers, scenes, controlOrder, controlTeams };
}

/** A sponsor: a name, its logos (images of the library) and a colour. Formats point at a sponsor instead of at one file. */
export function parseSponsor(body, ctx) {
  if (typeof body !== "object" || body === null) fail("body must be an object");
  const name = nameOf(body.name, "name");
  const ids = body.logoMediaIds ?? [];
  if (!Array.isArray(ids) || ids.length > MAX_SPONSOR_LOGOS) fail(`logoMediaIds must be an array of at most ${MAX_SPONSOR_LOGOS}`);
  for (const id of ids) {
    if (typeof id !== "string" || !ctx.mediaTypes.has(id)) fail("logoMediaIds has a file you cannot use");
    if (ctx.mediaTypes.get(id) !== "image") fail("a logo must be an image");
  }
  return { name, logoMediaIds: [...new Set(ids)], color: color(body.color, "color") };
}

// ------------------------------------------------------------------------------------------------------ the 7 formats

/** Safe margin of the standard formats: nothing that is a logo or a card sits closer than this (percent) to the edge. Full-bleed bands are meant to touch it. */
const dark = "#1f1f1f";
const white = { color: "#ffffff", size: 4, weight: "normal", italic: false, align: "center", font: "serif" };
const zone = (id, role, x, y, w, h, extra = {}) => ({ id, role, x, y, w, h, fit: "contain", bg: null, radius: 0, opacity: 1, content: null, ...extra });
const slide = (durationMs) => ({ id: newId(), durationMs, contents: {} });

/** The starting point of each format of the sales catalogue; every number can be changed afterwards in the editor. */
const FORMATS = {
  "recurring-logo": () => ({
    name: "Logo recurrente",
    zones: [zone("brand", "image", 3.5, 84, 14, 12)],
    slides: [slide(10_000)],
    timing: { mode: "recurring", delayMs: 5000, everyMs: 60_000, gapMs: 0 },
    transition: defaultTransition("fade", 800),
  }),
  "bottom-banner": () => ({
    name: "Bottom banner",
    zones: [zone("bar", "box", 0, 88, 100, 12, { bg: dark }), zone("brand", "image", 35, 89, 30, 10)],
    slides: [slide(20_000)],
    timing: { mode: "recurring", delayMs: 10_000, everyMs: 120_000, gapMs: 0 },
    transition: defaultTransition("slide-up", 600),
  }),
  "l-frame": () => ({
    name: "Layout en L",
    zones: [
      zone("left", "box", 0, 0, 7, 100, { bg: dark }),
      zone("bottom", "box", 7, 90, 93, 10, { bg: dark }),
      zone("brandLeft", "image", 0.8, 36, 5.4, 28),
      zone("brandBottom", "image", 38, 91, 20, 8),
      // Where the programme goes: it is not drawn, the editor shows its size so the streaming app can scale the picture to it.
      zone("window", "window", 7, 0, 93, 90),
    ],
    slides: [slide(25_000)],
    timing: { mode: "recurring", delayMs: 20_000, everyMs: 300_000, gapMs: 0 },
    transition: defaultTransition("fade", 800),
  }),
  spot: () => ({
    name: "Spot comercial",
    zones: [zone("video", "video", 0, 0, 100, 100)],
    slides: [slide(30_000)],
    timing: { mode: "manual", delayMs: 0, everyMs: 300_000, gapMs: 0 },
    transition: defaultTransition("fade", 500),
  }),
  "segment-sponsor": () => ({
    name: "Patrocinio de segmento",
    zones: [
      zone("box", "box", 3.5, 78, 30, 14, { bg: dark, radius: 1 }),
      zone("label", "text", 4.5, 79.5, 28, 4, { content: { type: "text", text: "Gracias a:" }, style: { ...white, align: "left", size: 3.2 } }),
      zone("brand", "image", 5, 84, 27, 7),
    ],
    slides: [slide(5000)],
    timing: { mode: "manual", delayMs: 0, everyMs: 300_000, gapMs: 0 },
    transition: defaultTransition("slide-left", 500),
  }),
  "sponsor-break": () => ({
    name: "Sponsor break",
    zones: [
      zone("bg", "box", 0, 0, 100, 100, { bg: "#121212" }),
      zone("title", "text", 10, 8, 80, 12, { content: { type: "text", text: "Esta transmisión es gracias a:" }, style: { ...white, size: 6 } }),
      zone("brand1", "image", 8, 26, 40, 52),
      zone("brand2", "image", 52, 26, 40, 52),
    ],
    slides: [slide(0)], // until someone takes it off
    timing: { mode: "manual", delayMs: 0, everyMs: 300_000, gapMs: 0 },
    transition: defaultTransition("fade", 600),
  }),
  thanks: () => ({
    name: "Pantalla de agradecimiento",
    zones: [
      zone("bg", "box", 0, 0, 100, 100, { bg: "#9a3412" }),
      zone("title", "text", 10, 14, 80, 14, { content: { type: "text", text: "Gracias a nuestros patrocinadores" }, style: { ...white, size: 6.5, italic: true } }),
      zone("brand1", "image", 6, 44, 36, 32),
      zone("brand2", "image", 45, 48, 24, 24),
      zone("brand3", "image", 72, 50, 20, 20),
    ],
    slides: [slide(10_000)],
    timing: { mode: "manual", delayMs: 0, everyMs: 300_000, gapMs: 0 },
    transition: defaultTransition("fade", 600),
  }),
  custom: () => ({
    name: "Capa",
    zones: [zone("a", "box", 10, 10, 30, 20, { bg: dark })],
    slides: [slide(10_000)],
    timing: { mode: "recurring", delayMs: 0, everyMs: 60_000, gapMs: 0 },
    transition: defaultTransition("fade", 600),
  }),
};

/** A fresh layer of `format` with its own ids (the editor starts from this). */
export function defaultLayer(format) {
  const make = FORMATS[format];
  if (!make) fail(`format must be one of ${OVERLAY_FORMATS.join(", ")}`);
  const base = make();
  return { id: newId(), format, ...base };
}

/** The small validators, shared with the animation model (same messages, same limits). */
export const check = { fail, nameOf, number, integer, color, idOf, newId, parseTextStyle };
