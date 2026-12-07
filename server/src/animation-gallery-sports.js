/**
 * Sports scoreboards and match events for the gallery (design/animations-plan.md, "Galería de marcadores" and "Eventos del partido").
 * The shapes follow the usual conventions of television sports graphics in general; none of them copies the logos, colours, typefaces or names
 * of any broadcaster. Built from a few helpers so each design stays short; animation-gallery.js adds them to the list and a test round-trips every one.
 * A text's size is a percent of the height of the zone it is drawn in.
 */
const el = (id, type, x, y, w, h, extra = {}) => ({ id, type, x, y, w, h, bg: null, radius: 0, opacity: 1, ...extra });
const box = (id, x, y, w, h, bg, extra = {}) => el(id, "box", x, y, w, h, { bg, ...extra });
const text = (id, x, y, w, h, t, size, extra = {}, style = {}) => el(id, "text", x, y, w, h, { text: t, style: { color: "#ffffff", size, weight: "bold", align: "center", font: "sans", ...style }, ...extra });
const key = (t, v, ease) => (ease ? { t, v, ease } : { t, v });
const track = (elId, prop, ...keys) => ({ el: elId, prop, keys });
const fade = (ids, ms, from, to) => ids.map((id) => track(id, "opacity", key(0, from), key(ms, to)));

const NAVY = "#14142b";
const ACCENT = "#5b4bf0";

const FOOT_PARAMS = [
  { id: "local", label: "Equipo local", type: "team", default: "LOCAL", color: ACCENT },
  { id: "visita", label: "Equipo visitante", type: "team", default: "VISITA", color: "#e11d48" },
  { id: "acento", label: "Color de acento", type: "color", default: ACCENT },
];
const FOOT_CONTROLS = [
  { id: "l1", label: "Gol local", kind: "add", var: "local.goles", delta: 1 },
  { id: "lm", label: "Quitar gol local", kind: "add", var: "local.goles", delta: -1 },
  { id: "v1", label: "Gol visita", kind: "add", var: "visita.goles", delta: 1 },
  { id: "vm", label: "Quitar gol visita", kind: "add", var: "visita.goles", delta: -1 },
  { id: "ck1", label: "Iniciar reloj", kind: "clock", clock: "reloj", action: "start" },
  { id: "ck2", label: "Parar reloj", kind: "clock", clock: "reloj", action: "stop" },
  { id: "ck3", label: "Reiniciar reloj", kind: "clock", clock: "reloj", action: "reset" },
];
const GOAL_RULES = [
  { var: "local.goles", when: "increase", event: "gol" },
  { var: "visita.goles", when: "increase", event: "gol" },
];

/** A football scoreboard: `pulse` are the elements that grow when a goal is scored, `flash` the ones that blink. */
function footballBoard({ aspect = "wide", galleryId, name, description, elements, enter, leave, pulse, flash = [], weight = "light", loop = null, extraParams = [] }) {
  const pulseTracks = pulse.map((id) => track(id, "scale", key(0, 1, "out"), key(250, 1.3, "inout"), key(900, 1)));
  const flashTracks = flash.map((id) => track(id, "opacity", key(0, 1), key(150, 0.2), key(300, 1), key(450, 0.2), key(600, 1)));
  return {
    galleryId,
    name,
    description,
    category: "marcador",
    weight,
    aspect,
    elements,
    motions: { in: enter, out: leave, loop, events: { gol: { durationMs: 900, tracks: [...pulseTracks, ...flashTracks] } } },
    rules: GOAL_RULES,
    vars: { "local.goles": 0, "visita.goles": 0 },
    clocks: ["reloj"],
    params: [...FOOT_PARAMS, ...extraParams],
    controls: FOOT_CONTROLS,
  };
}
const slideIn = (id, prop, from, ms, ids = []) => ({ durationMs: ms, tracks: [track(id, prop, key(0, from, "out"), key(ms, 0)), ...fade([id, ...ids], Math.round(ms * 0.6), 0, 1)] });
const slideOut = (id, prop, to, ms) => ({ durationMs: ms, tracks: [track(id, prop, key(0, 0, "in"), key(ms, to)), track(id, "opacity", key(0, 1), key(ms, 0))] });

const BOARDS = [
  footballBoard({
    galleryId: "marcador-esquina",
    name: "Marcador · esquina compacta",
    description: "Dos filas pequeñas en una esquina. Casi no tapa el partido.",
    elements: [
      box("bg", 0, 0, 100, 100, NAVY, { radius: 10, opacity: 0.94 }),
      box("tabA", 0, 0, 3, 48, ACCENT, { bgParam: "local.color" }),
      box("tabB", 0, 52, 3, 48, "#e11d48", { bgParam: "visita.color" }),
      text("nameA", 6, 4, 62, 42, "{{p.local}}", 30, {}, { align: "left" }),
      text("scoreA", 70, 4, 26, 42, "{{local.goles}}", 34),
      text("nameB", 6, 52, 62, 42, "{{p.visita}}", 30, {}, { align: "left" }),
      text("scoreB", 70, 52, 26, 42, "{{visita.goles}}", 34),
    ],
    enter: slideIn("bg", "x", -110, 600, ["tabA", "nameA", "scoreA", "nameB", "scoreB"]),
    leave: slideOut("bg", "x", -110, 450),
    pulse: ["scoreA", "scoreB"],
  }),
  footballBoard({
    galleryId: "marcador-inferior",
    name: "Marcador · barra inferior ancha",
    description: "Escudos y marcador abajo, estilo retransmisión, con el reloj a un lado.",
    elements: [
      box("bg", 0, 0, 100, 100, NAVY, { radius: 8, opacity: 0.95 }),
      el("shieldA", "image", 3, 12, 10, 76, { imageParam: "local.logo", fit: "contain" }),
      text("nameA", 15, 15, 26, 70, "{{p.local}}", 38, {}, { align: "left" }),
      text("score", 42, 8, 16, 84, "{{local.goles}} - {{visita.goles}}", 60),
      text("nameB", 59, 15, 26, 70, "{{p.visita}}", 38, {}, { align: "right" }),
      el("shieldB", "image", 87, 12, 10, 76, { imageParam: "visita.logo", fit: "contain" }),
      box("clockBg", 42, 76, 16, 24, ACCENT, { radius: 30, bgParam: "acento" }),
      text("clock", 42, 77, 16, 22, "{{reloj}}", 18),
    ],
    enter: slideIn("bg", "y", 120, 600, ["shieldA", "nameA", "score", "nameB", "shieldB", "clockBg", "clock"]),
    leave: slideOut("bg", "y", 120, 450),
    pulse: ["score"],
  }),
  footballBoard({
    aspect: "tall",
    galleryId: "marcador-vertical",
    name: "Marcador · columna lateral",
    description: "Vertical, pegado al borde. Para pantallas verticales y TikTok.",
    elements: [
      box("bg", 0, 0, 100, 100, NAVY, { radius: 10, opacity: 0.94 }),
      text("nameA", 4, 4, 92, 14, "{{p.local}}", 10),
      text("scoreA", 4, 18, 92, 22, "{{local.goles}}", 24),
      box("line", 20, 49, 60, 0.8, "#ffffff", { opacity: 0.5 }),
      text("scoreB", 4, 58, 92, 22, "{{visita.goles}}", 24),
      text("nameB", 4, 80, 92, 14, "{{p.visita}}", 10),
      text("clock", 4, 44, 92, 10, "{{reloj}}", 7),
    ],
    enter: slideIn("bg", "x", 120, 600, ["nameA", "scoreA", "line", "scoreB", "nameB", "clock"]),
    leave: slideOut("bg", "x", 120, 450),
    pulse: ["scoreA", "scoreB"],
  }),
  footballBoard({
    galleryId: "marcador-pildora",
    name: "Marcador · píldora central",
    description: "Una cápsula centrada arriba, limpia y moderna.",
    elements: [
      box("bg", 0, 0, 100, 100, NAVY, { radius: 50, opacity: 0.95 }),
      text("nameA", 6, 15, 30, 70, "{{p.local}}", 42, {}, { align: "right" }),
      box("mid", 39, 12, 22, 76, ACCENT, { radius: 50, bgParam: "acento" }),
      text("score", 39, 12, 22, 76, "{{local.goles}} - {{visita.goles}}", 46),
      text("nameB", 64, 15, 30, 70, "{{p.visita}}", 42, {}, { align: "left" }),
    ],
    enter: { durationMs: 700, tracks: [track("bg", "scale", key(0, 0.4, "back"), key(700, 1)), ...fade(["bg", "nameA", "mid", "score", "nameB"], 400, 0, 1)] },
    leave: { durationMs: 400, tracks: [track("bg", "scale", key(0, 1, "in"), key(400, 0.4)), track("bg", "opacity", key(0, 1), key(400, 0))] },
    pulse: ["score", "mid"],
  }),
  footballBoard({
    galleryId: "marcador-tv",
    name: "Marcador · dos filas tipo TV",
    description: "Equipo y número por fila, con el minuto al lado.",
    elements: [
      box("bg", 0, 0, 78, 100, NAVY, { radius: 6, opacity: 0.95 }),
      box("tabA", 0, 0, 2.5, 50, ACCENT, { bgParam: "local.color" }),
      text("nameA", 5, 4, 54, 42, "{{p.local}}", 32, {}, { align: "left" }),
      text("scoreA", 60, 4, 16, 42, "{{local.goles}}", 36),
      box("tabB", 0, 50, 2.5, 50, "#e11d48", { bgParam: "visita.color" }),
      text("nameB", 5, 54, 54, 42, "{{p.visita}}", 32, {}, { align: "left" }),
      text("scoreB", 60, 54, 16, 42, "{{visita.goles}}", 36),
      box("clockBg", 80, 0, 20, 100, ACCENT, { radius: 6, bgParam: "acento" }),
      text("clock", 80, 30, 20, 40, "{{reloj}}", 20),
    ],
    enter: { durationMs: 700, tracks: [track("bg", "x", key(0, -30, "out"), key(700, 0)), track("clockBg", "x", key(0, -90, "out"), key(700, 0)), ...fade(["bg", "tabA", "nameA", "scoreA", "tabB", "nameB", "scoreB", "clockBg", "clock"], 450, 0, 1)] },
    leave: { durationMs: 400, tracks: [track("bg", "opacity", key(0, 1), key(400, 0)), track("clockBg", "opacity", key(0, 1), key(400, 0)), track("nameA", "opacity", key(0, 1), key(200, 0)), track("nameB", "opacity", key(0, 1), key(200, 0))] },
    pulse: ["scoreA", "scoreB"],
  }),
  footballBoard({
    galleryId: "marcador-minimo",
    name: "Marcador · línea mínima",
    description: "Solo texto y una línea. Lo más ligero para el teléfono.",
    elements: [
      text("line", 0, 0, 100, 80, "{{p.local}}  {{local.goles}} - {{visita.goles}}  {{p.visita}}", 60, {}, { align: "left" }),
      box("rule", 0, 86, 100, 4, ACCENT, { bgParam: "acento" }),
      text("clock", 70, 0, 30, 80, "{{reloj}}", 50, {}, { align: "right" }),
    ],
    enter: { durationMs: 500, tracks: [track("rule", "scaleX", key(0, 0, "out"), key(500, 1)), ...fade(["line", "clock"], 500, 0, 1)] },
    leave: { durationMs: 350, tracks: fade(["line", "clock", "rule"], 350, 1, 0) },
    pulse: ["line"],
  }),
  footballBoard({
    galleryId: "marcador-neon",
    name: "Marcador · neón",
    description: "Borde luminoso sobre fondo oscuro.",
    elements: [
      box("glow", 0, 0, 100, 100, "#00e5ff", { radius: 14, opacity: 0.35 }),
      box("bg", 1.2, 4, 97.6, 92, "#07071a", { radius: 12 }),
      text("nameA", 4, 15, 34, 70, "{{p.local}}", 40, {}, { align: "left", color: "#7df9ff" }),
      text("score", 38, 8, 24, 84, "{{local.goles}} - {{visita.goles}}", 56, {}, { color: "#ffffff" }),
      text("nameB", 62, 15, 34, 70, "{{p.visita}}", 40, {}, { align: "right", color: "#7df9ff" }),
    ],
    enter: { durationMs: 900, tracks: [track("glow", "opacity", key(0, 0), key(120, 0.35), key(200, 0), key(320, 0.35), key(420, 0.1), key(900, 0.35)), ...fade(["bg", "nameA", "score", "nameB"], 500, 0, 1)] },
    leave: { durationMs: 400, tracks: fade(["glow", "bg", "nameA", "score", "nameB"], 400, 1, 0) },
    loop: { durationMs: 3000, tracks: [track("glow", "opacity", key(0, 0.35, "inout"), key(1500, 0.55, "inout"), key(3000, 0.35))] },
    pulse: ["score"],
    flash: ["glow"],
  }),
  footballBoard({
    galleryId: "marcador-bug",
    name: "Marcador · bug inferior",
    description: "Muy pequeño, con una pestaña de acento. Casi invisible.",
    elements: [
      box("bg", 0, 0, 100, 100, NAVY, { radius: 8, opacity: 0.92 }),
      box("tab", 0, 0, 3, 100, ACCENT, { radius: 8, bgParam: "acento" }),
      text("line", 6, 10, 70, 80, "{{p.local}} {{local.goles}} - {{visita.goles}} {{p.visita}}", 44, {}, { align: "left" }),
      text("clock", 74, 10, 24, 80, "{{reloj}}", 40),
    ],
    enter: slideIn("bg", "x", -110, 500, ["tab", "line", "clock"]),
    leave: slideOut("bg", "x", -110, 400),
    pulse: ["line"],
    flash: ["tab"],
  }),
  {
    galleryId: "marcador-baloncesto",
    name: "Marcador · baloncesto completo",
    description: "Cuarto, reloj, faltas y marcador. Sube de 1, 2 y 3 puntos.",
    category: "marcador",
    weight: "light",
    elements: [
      box("bg", 0, 0, 100, 100, NAVY, { radius: 10, opacity: 0.95 }),
      text("nameA", 3, 6, 30, 40, "{{p.local}}", 34, {}, { align: "left" }),
      text("pointsA", 34, 4, 14, 44, "{{local.puntos}}", 46),
      text("clock", 42, 52, 16, 44, "{{reloj}}", 34),
      text("period", 50, 10, 0.1, 30, "", 20),
      text("pointsB", 52, 4, 14, 44, "{{visita.puntos}}", 46),
      text("nameB", 67, 6, 30, 40, "{{p.visita}}", 34, {}, { align: "right" }),
      text("foulsA", 3, 56, 30, 36, "Faltas {{local.faltas}}", 24, {}, { align: "left", weight: "normal", color: "#cfcce8" }),
      text("foulsB", 67, 56, 30, 36, "Faltas {{visita.faltas}}", 24, {}, { align: "right", weight: "normal", color: "#cfcce8" }),
      text("q", 28, 52, 12, 44, "C{{periodo}}", 30, {}, { color: "#ffd666" }),
    ],
    motions: {
      in: slideIn("bg", "y", 120, 600, ["nameA", "pointsA", "clock", "period", "pointsB", "nameB", "foulsA", "foulsB", "q"]),
      out: slideOut("bg", "y", 120, 450),
      loop: null,
      events: { punto: { durationMs: 700, tracks: [track("pointsA", "scale", key(0, 1, "out"), key(200, 1.25, "inout"), key(700, 1)), track("pointsB", "scale", key(0, 1, "out"), key(200, 1.25, "inout"), key(700, 1))] } },
    },
    rules: [{ var: "local.puntos", when: "increase", event: "punto" }, { var: "visita.puntos", when: "increase", event: "punto" }],
    vars: { "local.puntos": 0, "visita.puntos": 0, "local.faltas": 0, "visita.faltas": 0, periodo: 1 },
    clocks: ["reloj"],
    params: [{ id: "local", label: "Equipo local", type: "team", default: "LOCAL", color: ACCENT }, { id: "visita", label: "Equipo visitante", type: "team", default: "VISITA", color: "#e11d48" }],
    controls: [
      { id: "a1", label: "+1 local", kind: "add", var: "local.puntos", delta: 1 },
      { id: "a2", label: "+2 local", kind: "add", var: "local.puntos", delta: 2 },
      { id: "a3", label: "+3 local", kind: "add", var: "local.puntos", delta: 3 },
      { id: "b1", label: "+1 visita", kind: "add", var: "visita.puntos", delta: 1 },
      { id: "b2", label: "+2 visita", kind: "add", var: "visita.puntos", delta: 2 },
      { id: "b3", label: "+3 visita", kind: "add", var: "visita.puntos", delta: 3 },
      { id: "fa", label: "Falta local", kind: "add", var: "local.faltas", delta: 1 },
      { id: "fb", label: "Falta visita", kind: "add", var: "visita.faltas", delta: 1 },
      { id: "q1", label: "Siguiente cuarto", kind: "add", var: "periodo", delta: 1 },
      { id: "ck1", label: "Iniciar reloj", kind: "clock", clock: "reloj", action: "start" },
      { id: "ck2", label: "Parar reloj", kind: "clock", clock: "reloj", action: "stop" },
    ],
  },
];

/** A match event: a banner that comes in, holds and goes. Shown by a manual layer (the control's Show) or by a scene. */
function eventBanner({ galleryId, name, description, label, color, textColor = "#ffffff", sub = "{{p.detalle}}", subDefault = "" }) {
  return {
    galleryId,
    name,
    description,
    category: "evento",
    weight: "light",
    elements: [
      box("bg", 0, 8, 100, 84, color, { radius: 8 }),
      box("shine", 0, 8, 12, 84, "#ffffff", { radius: 8, opacity: 0 }),
      text("label", 3, 14, 94, sub ? 46 : 72, "{{p.texto}}", sub ? 40 : 54, {}, { color: textColor }),
      ...(sub ? [text("sub", 3, 60, 94, 30, sub, 22, {}, { color: textColor, weight: "normal" })] : []),
    ],
    motions: {
      in: { durationMs: 700, tracks: [track("bg", "scaleX", key(0, 0, "out"), key(450, 1)), track("shine", "x", key(0, -100), key(700, 780, "inout")), track("shine", "opacity", key(0, 0), key(100, 0.6), key(700, 0)), ...fade(["label", "sub"].filter((id) => id !== "sub" || sub), 700, 0, 1).map((t, i) => (i === 0 ? { ...t, keys: [key(0, 0), key(300, 0), key(700, 1)] } : { ...t, keys: [key(0, 0), key(400, 0), key(700, 1)] }))] },
      out: { durationMs: 400, tracks: [track("bg", "scaleX", key(0, 1, "in"), key(400, 0)), ...fade(["label", "sub"].filter((id) => id !== "sub" || sub), 200, 1, 0)] },
      loop: null,
      events: {},
    },
    rules: [],
    params: [{ id: "texto", label: "Texto", type: "text", default: label }, ...(sub ? [{ id: "detalle", label: "Detalle (jugador, minuto…)", type: "text", default: subDefault }] : [])],
    controls: [],
  };
}

const EVENTS = [
  eventBanner({ galleryId: "evento-gol", name: "Evento · ¡GOL!", description: "Banda con destello para un gol, con el jugador y el minuto.", label: "¡GOL!", color: "#16a34a", subDefault: "Nombre del jugador · 23'" }),
  eventBanner({ galleryId: "evento-amarilla", name: "Evento · tarjeta amarilla", description: "Banda amarilla con el jugador.", label: "TARJETA AMARILLA", color: "#facc15", textColor: "#1a1a1a", subDefault: "Nombre del jugador · 34'" }),
  eventBanner({ galleryId: "evento-roja", name: "Evento · tarjeta roja", description: "Banda roja con el jugador.", label: "TARJETA ROJA", color: "#dc2626", subDefault: "Nombre del jugador · 61'" }),
  eventBanner({ galleryId: "evento-cambio", name: "Evento · cambio", description: "Sale y entra, en dos líneas.", label: "CAMBIO", color: "#2563eb", subDefault: "Sale: Jugador 1 · Entra: Jugador 2" }),
  eventBanner({ galleryId: "evento-var", name: "Evento · revisión VAR", description: "Aviso de revisión de la jugada.", label: "REVISIÓN VAR", color: "#7c3aed", subDefault: "Se revisa la jugada" }),
  eventBanner({ galleryId: "evento-agregado", name: "Evento · tiempo añadido", description: "Los minutos que se añaden al final del tiempo.", label: "TIEMPO AÑADIDO", color: "#0f766e", subDefault: "+3 minutos" }),
  eventBanner({ galleryId: "evento-penal", name: "Evento · penal", description: "Aviso de penal.", label: "PENAL", color: "#ea580c", subDefault: "" , sub: "" }),
  eventBanner({ galleryId: "evento-inicio", name: "Evento · medio tiempo / final", description: "Una banda para el inicio, el medio tiempo o el final.", label: "MEDIO TIEMPO", color: "#334155", subDefault: "Resultado parcial" }),
];

export const SPORTS_GALLERY = [...BOARDS, ...EVENTS];
