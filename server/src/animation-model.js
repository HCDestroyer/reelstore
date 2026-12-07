import { createRequire } from "node:module";
import { ValidationError } from "./model.js";
import { check } from "./overlay-model.js";

/**
 * An animation of the library (design/animations-plan.md): a small design (boxes and texts, in percent of the zone it is put in), the motions that
 * play on it (enter, leave, loop, and events such as "gol"), rules that turn a change of a variable into an event, the parameters a person fills in
 * when they use it, and the buttons it adds to the live control. The engine that plays it is overlay-anim.cjs; this file only validates what is stored.
 * Imported packages go through the same function: they cannot name files, addresses or code, only the numbers and texts below.
 */
const anim = createRequire(import.meta.url)("./overlay-anim.cjs");

export const ANIMATION_CATEGORIES = ["marcador", "tercio", "evento", "logo", "estadistica", "pantalla", "otro"];
export const ANIMATION_WEIGHTS = ["light", "medium", "heavy"];
export const CLIPS = ["none", "arrowR", "arrowL", "slantR", "slantL", "parallelogram"];
export const MAX_ELEMENTS = 40;
export const MAX_EVENTS = 12;
export const MAX_RULES = 12;
export const MAX_PARAMS = 20;
export const MAX_CONTROLS = 16;
const MAX_DESCRIPTION = 300;
const MAX_ELEMENT_TEXT = 200;
const MAX_PARAM_TEXT = 100;
const NAME = /^[A-Za-z0-9_.\-]{1,40}$/;
const RESERVED = new Set(["__proto__", "constructor", "prototype", "hasOwnProperty", "toString"]);
const { fail, nameOf, number, color, idOf, integer } = check;

/** A reference to a parameter, or to a part of a team parameter (`local.color`, `local.color2`, `local.logo`). */
const REF = /^([A-Za-z0-9_-]{1,40})(?:\.(color|color2|logo))?$/;
const refOf = (value, label) => {
  const m = typeof value === "string" ? REF.exec(value) : null;
  if (!m || RESERVED.has(m[1])) fail(`${label} must be a parameter name, or a team parameter's .color, .color2 or .logo`);
  return { param: m[1], part: m[2] ?? null };
};

const goodName = (value, label) => {
  if (typeof value !== "string" || !NAME.test(value) || RESERVED.has(value)) fail(`${label} must be 1-40 letters, digits, _ . -`);
  return value;
};

function parseElement(raw, seen, label) {
  if (typeof raw !== "object" || raw === null) fail(`${label} must be an object`);
  if (raw.type !== "box" && raw.type !== "text" && raw.type !== "image") fail(`${label}.type must be box, text or image`);
  const element = {
    id: idOf(raw.id, `${label}.id`, seen),
    type: raw.type,
    x: number(raw.x, `${label}.x`, -100, 200),
    y: number(raw.y, `${label}.y`, -100, 200),
    w: number(raw.w, `${label}.w`, 0, 300),
    h: number(raw.h, `${label}.h`, 0, 300),
    bg: color(raw.bg ?? null, `${label}.bg`),
    radius: number(raw.radius ?? 0, `${label}.radius`, 0, 100),
    opacity: number(raw.opacity ?? 1, `${label}.opacity`, 0, 1),
  };
  // The fill can come from a colour parameter (the person picks it when using the animation); checked against the parameters below.
  if (raw.bgParam !== undefined && raw.bgParam !== null) {
    refOf(raw.bgParam, `${label}.bgParam`);
    element.bgParam = raw.bgParam;
  }
  // Looks of a box: a gradient to a second colour, a static slant, and a cut shape (arrow ends, slanted ends) like the segments of a television scoreboard.
  if (raw.gradient !== undefined && raw.gradient !== null) {
    if (raw.type !== "box" || typeof raw.gradient !== "object" || !element.bg) fail(`${label}.gradient needs a box with a fill colour`);
    element.gradient = { to: color(raw.gradient.to, `${label}.gradient.to`) ?? fail(`${label}.gradient.to is required`), angle: number(raw.gradient.angle ?? 90, `${label}.gradient.angle`, 0, 360) };
  }
  if (raw.skew !== undefined && raw.skew !== null && raw.skew !== 0) element.skew = number(raw.skew, `${label}.skew`, -45, 45);
  if (raw.clip !== undefined && raw.clip !== null) {
    if (!CLIPS.includes(raw.clip)) fail(`${label}.clip must be one of ${CLIPS.join(", ")}`);
    if (raw.clip !== "none") element.clip = raw.clip;
  }
  // A bar that fills with a variable or a clock: its width is the fraction of [min, max] reached (clock values are in seconds).
  if (raw.fill !== undefined && raw.fill !== null) {
    if (raw.type !== "box" || typeof raw.fill !== "object") fail(`${label}.fill is only for a box`);
    const hasVar = raw.fill.var !== undefined, hasClock = raw.fill.clock !== undefined;
    if (hasVar === hasClock) fail(`${label}.fill needs a variable or a clock, not both`);
    const min = number(raw.fill.min ?? 0, `${label}.fill.min`, -100000, 100000);
    const max = number(raw.fill.max ?? 100, `${label}.fill.max`, -100000, 100000);
    if (max <= min) fail(`${label}.fill.max must be above min`);
    element.fill = hasVar ? { var: goodName(raw.fill.var, `${label}.fill.var`), min, max } : { clock: goodName(raw.fill.clock, `${label}.fill.clock`), min, max };
  }
  if (raw.type === "image") {
    // A picture is never named by the design (no addresses): it is filled in by an image parameter when the animation is used.
    refOf(raw.imageParam, `${label}.imageParam`);
    element.imageParam = raw.imageParam;
    element.fit = raw.fit === "cover" ? "cover" : "contain";
  }
  if (raw.type === "text") {
    if (typeof raw.text !== "string" || raw.text.length > MAX_ELEMENT_TEXT) fail(`${label}.text must be a text of at most ${MAX_ELEMENT_TEXT} characters`);
    element.text = raw.text;
    element.style = check.parseTextStyle(raw.style, `${label}.style`, 100);
  }
  return element;
}

function parseMotion(raw, elementIds, label) {
  if (raw === null || raw === undefined) return null;
  const problem = anim.validateAnimation(raw);
  if (problem) fail(`${label}: ${problem}`);
  for (const track of raw.tracks) if (!elementIds.has(track.el)) fail(`${label}: a track points at an element that does not exist`);
  return {
    durationMs: raw.durationMs,
    tracks: raw.tracks.map((t) => ({ el: t.el, prop: t.prop, keys: t.keys.map((k) => (k.ease === undefined ? { t: k.t, v: k.v } : { t: k.t, v: k.v, ease: k.ease })) })),
  };
}

function parseParam(raw, seen, label) {
  if (typeof raw !== "object" || raw === null) fail(`${label} must be an object`);
  const id = idOf(raw.id, `${label}.id`, seen);
  const type = raw.type;
  if (!["text", "color", "number", "image", "team"].includes(type)) fail(`${label}.type must be text, color, number, image or team`);
  const param = { id, label: nameOf(raw.label, `${label}.label`), type };
  if (type === "team") {
    // A team parameter: the person picks a team of the library, or types a name; the name here is what shows when no team is chosen.
    if (typeof raw.default !== "string" || raw.default.length > MAX_PARAM_TEXT) fail(`${label}.default must be a text of at most ${MAX_PARAM_TEXT} characters`);
    param.default = raw.default;
    param.color = color(raw.color ?? "#5b4bf0", `${label}.color`) ?? "#5b4bf0";
  } else if (type === "text") {
    if (typeof raw.default !== "string" || raw.default.length > MAX_PARAM_TEXT) fail(`${label}.default must be a text of at most ${MAX_PARAM_TEXT} characters`);
    param.default = raw.default;
  } else if (type === "image") {
    if (raw.default !== null && raw.default !== undefined) fail(`${label}.default must be empty: pictures are chosen from the library when the animation is used`);
    param.default = null;
  } else if (type === "color") param.default = color(raw.default, `${label}.default`) ?? fail(`${label}.default is required`);
  else param.default = number(raw.default, `${label}.default`, -100000, 100000);
  return param;
}

function parseControl(raw, events, clockNames, label, seen) {
  if (typeof raw !== "object" || raw === null) fail(`${label} must be an object`);
  const base = { id: idOf(raw.id, `${label}.id`, seen), label: nameOf(raw.label, `${label}.label`) };
  if (raw.kind === "add") return { ...base, kind: "add", var: goodName(raw.var, `${label}.var`), delta: number(raw.delta, `${label}.delta`, -1000, 1000) };
  if (raw.kind === "event") {
    if (typeof raw.event !== "string" || !events.has(raw.event)) fail(`${label}.event is not one of this animation's events`);
    return { ...base, kind: "event", event: raw.event };
  }
  if (raw.kind === "clock") {
    if (!["start", "stop", "reset"].includes(raw.action)) fail(`${label}.action must be start, stop or reset`);
    const clock = { ...base, kind: "clock", clock: goodName(raw.clock, `${label}.clock`), action: raw.action };
    // The first time a clock is touched it is made with this: a countdown with its limit (the shot clock).
    if (raw.dir !== undefined) {
      if (raw.dir !== "down" && raw.dir !== "up") fail(`${label}.dir must be up or down`);
      clock.dir = raw.dir;
      clock.limitMs = integer(raw.limitMs, `${label}.limitMs`, 1, 86_400_000);
    }
    return clock;
  }
  if (raw.kind === "set") {
    // Sets a variable to a fixed value (a text such as "Saque de esquina", or a number): the play banner and the like.
    const value = raw.value;
    if (!(typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 100000) && !(typeof value === "string" && value.length <= 100)) fail(`${label}.value must be a number or a text of at most 100 characters`);
    return { ...base, kind: "set", var: goodName(raw.var, `${label}.var`), value };
  }
  void clockNames;
  return fail(`${label}.kind must be add, set, event or clock`);
}

/** Validates the body of an animation and returns the fields to store (never an id, an owner or the sharing: those are the server's). */
export function parseAnimationDoc(body) {
  if (typeof body !== "object" || body === null) fail("body must be an object");
  const category = body.category ?? "otro";
  if (!ANIMATION_CATEGORIES.includes(category)) fail(`category must be one of ${ANIMATION_CATEGORIES.join(", ")}`);
  const weight = body.weight ?? "light";
  if (!ANIMATION_WEIGHTS.includes(weight)) fail(`weight must be one of ${ANIMATION_WEIGHTS.join(", ")}`);
  const description = body.description ?? "";
  if (typeof description !== "string" || description.length > MAX_DESCRIPTION) fail(`description must be a text of at most ${MAX_DESCRIPTION} characters`);

  const rawElements = body.elements ?? [];
  if (!Array.isArray(rawElements) || rawElements.length > MAX_ELEMENTS) fail(`elements must be a list of at most ${MAX_ELEMENTS}`);
  const seen = new Set();
  const elements = rawElements.map((e, i) => parseElement(e, seen, `elements[${i}]`));
  const ids = new Set(elements.map((e) => e.id));

  const rawMotions = body.motions ?? {};
  if (typeof rawMotions !== "object" || rawMotions === null) fail("motions must be an object");
  const rawEvents = rawMotions.events ?? {};
  if (typeof rawEvents !== "object" || rawEvents === null || Array.isArray(rawEvents) || Object.keys(rawEvents).length > MAX_EVENTS) fail(`motions.events must be an object of at most ${MAX_EVENTS}`);
  const events = {};
  for (const name of Object.keys(rawEvents)) events[goodName(name, "an event name")] = parseMotion(rawEvents[name], ids, `motions.events.${name}`) ?? fail(`motions.events.${name} is empty`);
  const motions = {
    in: parseMotion(rawMotions.in, ids, "motions.in"),
    out: parseMotion(rawMotions.out, ids, "motions.out"),
    loop: parseMotion(rawMotions.loop, ids, "motions.loop"),
    events,
  };
  const eventNames = new Set(Object.keys(events));

  const rawRules = body.rules ?? [];
  if (!Array.isArray(rawRules) || rawRules.length > MAX_RULES) fail(`rules must be a list of at most ${MAX_RULES}`);
  const rules = rawRules.map((r, i) => {
    if (typeof r !== "object" || r === null) fail(`rules[${i}] must be an object`);
    if (!["increase", "decrease", "change"].includes(r.when)) fail(`rules[${i}].when must be increase, decrease or change`);
    if (typeof r.event !== "string" || !eventNames.has(r.event)) fail(`rules[${i}].event is not one of this animation's events`);
    return { var: goodName(r.var, `rules[${i}].var`), when: r.when, event: r.event };
  });

  const rawParams = body.params ?? [];
  if (!Array.isArray(rawParams) || rawParams.length > MAX_PARAMS) fail(`params must be a list of at most ${MAX_PARAMS}`);
  const pSeen = new Set();
  const params = rawParams.map((p, i) => parseParam(p, pSeen, `params[${i}]`));
  const find = (id) => params.find((p) => p.id === id);
  for (const e of elements) {
    if (e.type === "image") {
      const { param, part } = refOf(e.imageParam, "imageParam");
      const p = find(param);
      if (!(p && ((p.type === "image" && part === null) || (p.type === "team" && part === "logo")))) fail(`element ${e.id}: imageParam must be one of the animation's image parameters or a team's .logo`);
    }
    if (e.bgParam !== undefined) {
      const { param, part } = refOf(e.bgParam, "bgParam");
      const p = find(param);
      if (!(p && ((p.type === "color" && part === null) || (p.type === "team" && (part === "color" || part === "color2"))))) fail(`element ${e.id}: bgParam must be one of the animation's colour parameters or a team's .color or .color2`);
    }
  }

  // Starting values: a score that nobody has touched yet reads 0, a clock nobody started reads 00:00 (live values win over these).
  const rawVars = body.vars ?? {};
  if (typeof rawVars !== "object" || rawVars === null || Array.isArray(rawVars) || Object.keys(rawVars).length > 20) fail("vars must be an object of at most 20");
  const vars = {};
  for (const name of Object.keys(rawVars)) {
    const v = rawVars[name];
    if (!(typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 100000) && !(typeof v === "string" && v.length <= 100)) fail(`vars.${name} must be a number or a short text`);
    vars[goodName(name, "a variable name")] = v;
  }
  // A clock is a name (counts up from 0) or { name, dir: "down", limitMs } (a countdown from its limit, e.g. a 24 s shot clock).
  const rawClocks = body.clocks ?? [];
  if (!Array.isArray(rawClocks) || rawClocks.length > 8) fail("clocks must be a list of at most 8");
  const seenClocks = new Set();
  const clocks = rawClocks.map((c, i) => {
    const item = typeof c === "string" ? { name: c } : c;
    if (typeof item !== "object" || item === null) fail(`clocks[${i}] must be a name or an object`);
    const name = goodName(item.name, `clocks[${i}].name`);
    if (seenClocks.has(name)) fail(`clocks[${i}] is repeated`);
    seenClocks.add(name);
    if (item.dir === undefined && item.limitMs === undefined) return name;
    if (item.dir !== "down" && item.dir !== "up") fail(`clocks[${i}].dir must be up or down`);
    const limitMs = integer(item.limitMs ?? 0, `clocks[${i}].limitMs`, 0, 86_400_000);
    if (item.dir === "down" && limitMs === 0) fail(`clocks[${i}]: a countdown needs a limit`);
    return { name, dir: item.dir, limitMs };
  });

  const rawControls = body.controls ?? [];
  if (!Array.isArray(rawControls) || rawControls.length > MAX_CONTROLS) fail(`controls must be a list of at most ${MAX_CONTROLS}`);
  const cSeen = new Set();
  const controls = rawControls.map((c, i) => parseControl(c, eventNames, null, `controls[${i}]`, cSeen));

  // The layout of the live panel (optional): the minutes offered as presets and the periods of the game (each sets a clock and may write a text variable).
  const panel = parsePanel(body.panel, new Set(clocks.map((c) => (typeof c === "string" ? c : c.name))));

  const aspect = body.aspect ?? "wide";
  if (aspect !== "wide" && aspect !== "tall") fail("aspect must be wide or tall");
  return { name: nameOf(body.name, "name"), description, category, weight, aspect, elements, motions, rules, params, vars, clocks, controls, panel };
}

function parsePanel(raw, clockNames) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) fail("panel must be an object");
  const presets = raw.presets ?? [];
  if (!Array.isArray(presets) || presets.length > 8) fail("panel.presets must be a list of at most 8 numbers of minutes");
  const minutes = presets.map((m, i) => integer(m, `panel.presets[${i}]`, 1, 600));
  const periods = raw.periods ?? [];
  if (!Array.isArray(periods) || periods.length > 8) fail("panel.periods must be a list of at most 8");
  const out = periods.map((p, i) => {
    const label = `panel.periods[${i}]`;
    if (typeof p !== "object" || p === null) fail(`${label} must be an object`);
    if (typeof p.label !== "string" || !p.label.trim() || p.label.length > 20) fail(`${label}.label must be a text of 1-20 characters`);
    if (typeof p.clock !== "string" || !clockNames.has(p.clock)) fail(`${label}.clock must be one of the animation's clocks`);
    if (p.dir !== "up" && p.dir !== "down") fail(`${label}.dir must be up or down`);
    const item = { label: p.label.trim(), clock: p.clock, dir: p.dir, limitMin: integer(p.limitMin, `${label}.limitMin`, 1, 600), startMin: integer(p.startMin ?? 0, `${label}.startMin`, 0, 600) };
    if (item.startMin > item.limitMin) fail(`${label}.startMin cannot be above its limit`);
    // keepLimit: use the length the person picked for the clock (10 or 12 minute quarters) instead of limitMin
    if (p.keepLimit === true) item.keepLimit = true;
    if (p.var !== undefined) {
      item.var = goodName(p.var, `${label}.var`);
      if (typeof p.text !== "string" || p.text.length > 100) fail(`${label}.text must be a text of at most 100 characters`);
      item.text = p.text;
    }
    return item;
  });
  return { presets: minutes, periods: out };
}

export { ValidationError };
