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

/** The live panel of a football scoreboard: the usual lengths and the periods of a match (each one sets the clock; the second starts at 45:00). */
const FOOT_PANEL = {
  presets: [20, 30, 45, 90],
  periods: [
    { label: "1T", clock: "reloj", dir: "up", limitMin: 45, startMin: 0 },
    { label: "2T", clock: "reloj", dir: "up", limitMin: 90, startMin: 45 },
    { label: "Prórroga 1", clock: "reloj", dir: "up", limitMin: 105, startMin: 90 },
    { label: "Prórroga 2", clock: "reloj", dir: "up", limitMin: 120, startMin: 105 },
  ],
};

/** The live panel of a basketball scoreboard: quarters of 10 or 12 minutes (the chip picks the length), each period starts the countdown and writes the quarter. */
const BASKET_PANEL = {
  presets: [10, 12, 5],
  periods: [1, 2, 3, 4].map((n) => ({ label: `C${n}`, clock: "reloj", dir: "down", limitMin: 12, startMin: 0, keepLimit: true, var: "periodo", text: String(n) })).concat([{ label: "Prórroga", clock: "reloj", dir: "down", limitMin: 5, startMin: 0, var: "periodo", text: "5" }]),
};

/** A football scoreboard: `pulse` are the elements that grow when a goal is scored, `flash` the ones that blink. */
function footballBoard({ extraVars = {}, extraControls = [], aspect = "wide", galleryId, name, description, elements, enter, leave, pulse, flash = [], weight = "light", loop = null, extraParams = [] }) {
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
    vars: { "local.goles": 0, "visita.goles": 0, ...extraVars },
    clocks: ["reloj"],
    params: [...FOOT_PARAMS, ...extraParams],
    controls: [...FOOT_CONTROLS, ...extraControls],
    panel: FOOT_PANEL,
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
      text("score", 42, 4, 16, 70, "{{local.goles}} - {{visita.goles}}", 52),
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
      box("line", 20, 42, 60, 0.8, "#ffffff", { opacity: 0.5 }),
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
    panel: BASKET_PANEL,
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


// ---- more scoreboards: shields, tournament, stats, sets, shootout, final, next match, half time, table, shot clock
const TEAM_L = { id: "local", label: "Equipo local", type: "team", default: "LOCAL", color: ACCENT };
const TEAM_V = { id: "visita", label: "Equipo visitante", type: "team", default: "VISITA", color: "#e11d48" };
const logo = (id, x, y, w, h, param) => el(id, "image", x, y, w, h, { imageParam: param, fit: "contain" });
const allIn = (ids, ms, from = 0) => ids.map((id) => track(id, "opacity", key(0, 0), key(from, 0), key(ms, 1)));
const allOut = (ids, ms) => ids.map((id) => track(id, "opacity", key(0, 1), key(ms, 0)));
const dropIn = (bg, ids, ms = 650) => ({ durationMs: ms, tracks: [track(bg, "y", key(0, -120, "out"), key(ms, 0)), ...allIn([bg, ...ids], Math.round(ms * 0.6))] });
const dropOut = (bg, ids, ms = 450) => ({ durationMs: ms, tracks: [track(bg, "y", key(0, 0, "in"), key(ms, -120)), ...allOut([bg, ...ids], ms)] });
const fadeBoth = (ids, inMs = 500, outMs = 350) => ({ in: { durationMs: inMs, tracks: allIn(ids, inMs) }, out: { durationMs: outMs, tracks: allOut(ids, outMs) } });
const pulseGoal = (ids) => ({ gol: { durationMs: 900, tracks: ids.map((id) => track(id, "scale", key(0, 1, "out"), key(250, 1.3, "inout"), key(900, 1))) } });
const base = (o) => ({ category: "marcador", weight: "light", aspect: "wide", rules: [], vars: {}, clocks: [], controls: [], ...o });

/** The board that opens on a goal: its "gol" event also shows the strip below for a few seconds. */
const withOpening = (board) => {
  const open = (id) => track(id, "opacity", key(0, 0), key(300, 1), key(4000, 1), key(4600, 0));
  const gol = board.motions.events.gol;
  return { ...board, motions: { ...board.motions, events: { gol: { durationMs: 4600, tracks: [...gol.tracks, open("drop"), open("scorer"), track("drop", "scaleY", key(0, 0.2, "out"), key(400, 1), key(4000, 1), key(4600, 0.2))] } } } };
};

const withFlip = (board) => ({ ...board, motions: { ...board.motions, events: { gol: { durationMs: 700, tracks: ["cardA", "cardB", "scoreA", "scoreB"].map((id) => track(id, "scaleY", key(0, 1, "in"), key(250, 0.05, "out"), key(700, 1))) } } } });

const MORE_BOARDS = [
  footballBoard({
    galleryId: "marcador-escudos",
    name: "Marcador · escudos grandes",
    description: "Los escudos a los lados y un marcador grande al centro.",
    elements: [
      box("bg", 0, 8, 100, 84, NAVY, { radius: 12, opacity: 0.95 }),
      logo("shieldA", 3, 0, 18, 100, "local.logo"),
      text("nameA", 22, 18, 18, 64, "{{p.local.short}}", 36, {}, { align: "right" }),
      text("score", 40, 6, 20, 88, "{{local.goles}} - {{visita.goles}}", 56),
      text("nameB", 60, 18, 18, 64, "{{p.visita.short}}", 36, {}, { align: "left" }),
      logo("shieldB", 79, 0, 18, 100, "visita.logo"),
    ],
    enter: { durationMs: 700, tracks: [track("shieldA", "x", key(0, -150, "out"), key(700, 0)), track("shieldB", "x", key(0, 150, "out"), key(700, 0)), ...allIn(["bg", "shieldA", "nameA", "score", "nameB", "shieldB"], 450)] },
    leave: { durationMs: 450, tracks: allOut(["bg", "shieldA", "nameA", "score", "nameB", "shieldB"], 450) },
    pulse: ["score"],
  }),
  footballBoard({
    galleryId: "marcador-escudos-filas",
    name: "Marcador · dos filas con escudos",
    description: "Escudo, abreviatura y marcador por fila, con una pestaña del color del equipo y el reloj al lado.",
    elements: [
      box("bg", 0, 0, 80, 100, NAVY, { radius: 8, opacity: 0.95 }),
      box("tabA", 0, 0, 2.5, 50, ACCENT, { bgParam: "local.color" }),
      logo("lgA", 4, 6, 9, 38, "local.logo"),
      text("nameA", 15, 4, 46, 42, "{{p.local.short}}", 32, {}, { align: "left" }),
      text("scoreA", 62, 4, 16, 42, "{{local.goles}}", 36),
      box("tabB", 0, 50, 2.5, 50, "#e11d48", { bgParam: "visita.color" }),
      logo("lgB", 4, 56, 9, 38, "visita.logo"),
      text("nameB", 15, 54, 46, 42, "{{p.visita.short}}", 32, {}, { align: "left" }),
      text("scoreB", 62, 54, 16, 42, "{{visita.goles}}", 36),
      box("clockBg", 82, 0, 18, 100, "#2d2d52", { radius: 8 }),
      text("clock", 82, 30, 18, 40, "{{reloj}}", 22),
    ],
    enter: { durationMs: 750, tracks: [track("bg", "x", key(0, -30, "out"), key(600, 0)), ...allIn(["bg", "tabA", "lgA", "nameA", "scoreA"], 450), ...allIn(["tabB", "lgB", "nameB", "scoreB"], 650, 200), ...allIn(["clockBg", "clock"], 750, 350)] },
    leave: { durationMs: 400, tracks: allOut(["bg", "tabA", "lgA", "nameA", "scoreA", "tabB", "lgB", "nameB", "scoreB", "clockBg", "clock"], 400) },
    pulse: ["scoreA", "scoreB"],
  }),
  footballBoard({
    galleryId: "marcador-torneo",
    name: "Marcador · con la marca del torneo",
    description: "Una etiqueta con el torneo y la jornada sobre el marcador.",
    elements: [
      box("tag", 0, 0, 100, 26, "#ffd666", { radius: 14 }),
      text("torneo", 3, 2, 94, 22, "{{p.torneo}} · {{p.jornada}}", 14, {}, { color: "#1a1a1a" }),
      box("bg", 0, 28, 100, 72, NAVY, { radius: 14, opacity: 0.95 }),
      text("nameA", 4, 34, 32, 60, "{{p.local}}", 34, {}, { align: "left" }),
      text("score", 38, 30, 24, 68, "{{local.goles}} - {{visita.goles}}", 46),
      text("nameB", 64, 34, 32, 60, "{{p.visita}}", 34, {}, { align: "right" }),
    ],
    enter: { durationMs: 750, tracks: [track("tag", "y", key(0, 100, "out"), key(450, 0)), track("bg", "y", key(0, -40), key(200, -40, "out"), key(750, 0)), ...allIn(["tag", "torneo"], 300), ...allIn(["bg", "nameA", "score", "nameB"], 750, 250)] },
    leave: { durationMs: 400, tracks: allOut(["tag", "torneo", "bg", "nameA", "score", "nameB"], 400) },
    pulse: ["score"],
    extraParams: [{ id: "torneo", label: "Torneo", type: "text", default: "COPA CIUDAD" }, { id: "jornada", label: "Jornada o fase", type: "text", default: "Jornada 5" }],
  }),
  footballBoard({
    galleryId: "marcador-estadisticas",
    name: "Marcador · con estadísticas",
    description: "Marcador y una línea de estadísticas debajo: posesión y tiros.",
    elements: [
      box("bg", 0, 0, 100, 62, NAVY, { radius: 10, opacity: 0.95 }),
      text("nameA", 3, 6, 34, 50, "{{p.local}}", 30, {}, { align: "left" }),
      text("score", 38, 4, 24, 54, "{{local.goles}} - {{visita.goles}}", 40),
      text("nameB", 63, 6, 34, 50, "{{p.visita}}", 30, {}, { align: "right" }),
      box("stats", 6, 64, 88, 36, "#2d2d52", { radius: 10, opacity: 0.95 }),
      text("poss", 8, 66, 84, 32, "Posesión {{local.posesion}}% – {{visita.posesion}}%   ·   Tiros {{local.tiros}} – {{visita.tiros}}", 20, {}, { weight: "normal" }),
    ],
    enter: { durationMs: 750, tracks: [track("bg", "y", key(0, -60, "out"), key(550, 0)), track("stats", "y", key(0, -90), key(200, -90, "out"), key(750, 0)), ...allIn(["bg", "nameA", "score", "nameB"], 450), ...allIn(["stats", "poss"], 750, 250)] },
    leave: { durationMs: 400, tracks: allOut(["bg", "nameA", "score", "nameB", "stats", "poss"], 400) },
    pulse: ["score"],
    extraVars: { "local.posesion": 50, "visita.posesion": 50, "local.tiros": 0, "visita.tiros": 0 },
    extraControls: [
      { id: "pl", label: "Posesión local +5", kind: "add", var: "local.posesion", delta: 5 },
      { id: "pm", label: "Posesión local −5", kind: "add", var: "local.posesion", delta: -5 },
      { id: "pv", label: "Posesión visita +5", kind: "add", var: "visita.posesion", delta: 5 },
      { id: "pvm", label: "Posesión visita −5", kind: "add", var: "visita.posesion", delta: -5 },
      { id: "tl", label: "Tiro local", kind: "add", var: "local.tiros", delta: 1 },
      { id: "tv", label: "Tiro visita", kind: "add", var: "visita.tiros", delta: 1 },
    ],
  }),
  {
    galleryId: "marcador-sets",
    name: "Marcador · sets y juegos",
    description: "Tabla por sets para tenis y voleibol, con una fila por jugador o equipo.",
    ...base({
      elements: [
        box("bg", 0, 0, 100, 100, NAVY, { radius: 8, opacity: 0.95 }),
        text("nameA", 3, 6, 42, 40, "{{p.local}}", 34, {}, { align: "left" }),
        text("a1", 50, 6, 11, 40, "{{local.set1}}", 34),
        text("a2", 62, 6, 11, 40, "{{local.set2}}", 34),
        text("a3", 74, 6, 11, 40, "{{local.set3}}", 34),
        text("pointsA", 87, 6, 11, 40, "{{local.puntos}}", 34, {}, { color: "#ffd666" }),
        text("nameB", 3, 54, 42, 40, "{{p.visita}}", 34, {}, { align: "left" }),
        text("b1", 50, 54, 11, 40, "{{visita.set1}}", 34),
        text("b2", 62, 54, 11, 40, "{{visita.set2}}", 34),
        text("b3", 74, 54, 11, 40, "{{visita.set3}}", 34),
        text("pointsB", 87, 54, 11, 40, "{{visita.puntos}}", 34, {}, { color: "#ffd666" }),
      ],
      motions: { in: dropIn("bg", ["nameA", "a1", "a2", "a3", "pointsA", "nameB", "b1", "b2", "b3", "pointsB"]), out: dropOut("bg", ["nameA", "a1", "a2", "a3", "pointsA", "nameB", "b1", "b2", "b3", "pointsB"]), loop: null, events: pulseGoal(["pointsA", "pointsB"]) },
      rules: [{ var: "local.puntos", when: "increase", event: "gol" }, { var: "visita.puntos", when: "increase", event: "gol" }],
      vars: { "local.set1": 0, "local.set2": 0, "local.set3": 0, "local.puntos": 0, "visita.set1": 0, "visita.set2": 0, "visita.set3": 0, "visita.puntos": 0 },
      params: [{ id: "local", label: "Jugador o equipo 1", type: "text", default: "JUGADOR 1" }, { id: "visita", label: "Jugador o equipo 2", type: "text", default: "JUGADOR 2" }],
      controls: [
        { id: "pa", label: "Punto 1", kind: "add", var: "local.puntos", delta: 1 },
        { id: "pb", label: "Punto 2", kind: "add", var: "visita.puntos", delta: 1 },
        { id: "s1a", label: "Set 1 · J1", kind: "add", var: "local.set1", delta: 1 },
        { id: "s1b", label: "Set 1 · J2", kind: "add", var: "visita.set1", delta: 1 },
        { id: "s2a", label: "Set 2 · J1", kind: "add", var: "local.set2", delta: 1 },
        { id: "s2b", label: "Set 2 · J2", kind: "add", var: "visita.set2", delta: 1 },
        { id: "s3a", label: "Set 3 · J1", kind: "add", var: "local.set3", delta: 1 },
        { id: "s3b", label: "Set 3 · J2", kind: "add", var: "visita.set3", delta: 1 },
      ],
    }),
  },
  footballBoard({
    galleryId: "marcador-tanda",
    name: "Marcador · tanda de penales",
    description: "Los penales anotados de cada equipo en una tanda, con el marcador del partido.",
    elements: [
      box("bg", 0, 0, 100, 100, NAVY, { radius: 10, opacity: 0.95 }),
      text("title", 3, 4, 94, 20, "TANDA DE PENALES", 14, {}, { color: "#ffd666" }),
      text("nameA", 3, 28, 40, 30, "{{p.local}}", 26, {}, { align: "left" }),
      text("pensA", 44, 28, 14, 30, "{{local.penales}}", 28),
      text("nameB", 3, 64, 40, 30, "{{p.visita}}", 26, {}, { align: "left" }),
      text("pensB", 44, 64, 14, 30, "{{visita.penales}}", 28),
      text("score", 64, 28, 33, 66, "{{local.goles}} - {{visita.goles}}", 36, {}, { weight: "normal", color: "#cfcce8" }),
    ],
    enter: dropIn("bg", ["title", "nameA", "pensA", "nameB", "pensB", "score"]),
    leave: dropOut("bg", ["title", "nameA", "pensA", "nameB", "pensB", "score"]),
    pulse: ["pensA", "pensB"],
    extraVars: { "local.penales": 0, "visita.penales": 0 },
    extraControls: [
      { id: "pa", label: "Penal anotado local", kind: "add", var: "local.penales", delta: 1 },
      { id: "pb", label: "Penal anotado visita", kind: "add", var: "visita.penales", delta: 1 },
      { id: "pam", label: "Quitar penal local", kind: "add", var: "local.penales", delta: -1 },
      { id: "pbm", label: "Quitar penal visita", kind: "add", var: "visita.penales", delta: -1 },
    ],
  }),
  withOpening(footballBoard({
    galleryId: "marcador-bug-expande",
    name: "Marcador · bug que se expande",
    description: "Compacto; al marcar un gol se abre hacia abajo y muestra quién lo anotó.",
    elements: [
      box("bg", 0, 0, 100, 48, NAVY, { radius: 8, opacity: 0.94 }),
      box("tab", 0, 0, 3, 48, ACCENT, { bgParam: "acento" }),
      text("line", 6, 4, 72, 40, "{{p.local.short}} {{local.goles}} - {{visita.goles}} {{p.visita.short}}", 30, {}, { align: "left" }),
      text("clock", 76, 4, 22, 40, "{{reloj}}", 28),
      box("drop", 0, 50, 100, 48, "#2d2d52", { radius: 8, opacity: 0.95 }),
      text("scorer", 6, 54, 90, 40, "{{p.goleador}}", 28, {}, { align: "left", color: "#ffd666" }),
    ],
    // the strip is hidden (held at 0 by the entrance) until a goal opens it
    enter: { durationMs: 600, tracks: [track("bg", "x", key(0, -110, "out"), key(500, 0)), ...allIn(["bg", "tab", "line", "clock"], 600), track("drop", "opacity", key(0, 0), key(600, 0)), track("scorer", "opacity", key(0, 0), key(600, 0))] },
    leave: { durationMs: 400, tracks: allOut(["bg", "tab", "line", "clock", "drop", "scorer"], 400) },
    pulse: ["line"],
    extraParams: [{ id: "goleador", label: "Texto al marcar (goleador, minuto)", type: "text", default: "⚽ Gol de Nombre · 23'" }],
  })),
  base({
    galleryId: "marcador-otros",
    name: "Pantalla · otros resultados",
    description: "Una cinta con los resultados de los demás partidos de la jornada. Se escriben a mano.",
    elements: [
      box("bg", 0, 0, 100, 100, NAVY, { radius: 6, opacity: 0.95 }),
      box("tag", 0, 0, 14, 100, "#e11d48", { radius: 6 }),
      text("tg", 0, 10, 14, 80, "{{p.etiqueta}}", 28, {}),
      ...[1, 2, 3].map((n) => text(`r${n}`, 15 + (n - 1) * 28.3, 10, 28, 80, `{{p.r${n}}}`, 30, {}, { weight: "normal" })),
    ],
    motions: { in: { durationMs: 700, tracks: [track("bg", "y", key(0, 100, "out"), key(600, 0)), ...allIn(["bg", "tag", "tg", "r1", "r2", "r3"], 700)] }, out: { durationMs: 450, tracks: [track("bg", "y", key(0, 0, "in"), key(450, 100)), ...allOut(["bg", "tag", "tg", "r1", "r2", "r3"], 450)] }, loop: null, events: {} },
    params: [{ id: "etiqueta", label: "Etiqueta", type: "text", default: "JORNADA" }, { id: "r1", label: "Resultado 1", type: "text", default: "Tigres 2–1 Leones" }, { id: "r2", label: "Resultado 2", type: "text", default: "Águilas 0–0 Toros" }, { id: "r3", label: "Resultado 3", type: "text", default: "Lobos 3–2 Osos" }],
  }),
  footballBoard({
    galleryId: "marcador-posesion",
    name: "Marcador · posesión y aviso de jugada",
    description: "Marcador con dos barras de posesión y una franja que avisa «saque de esquina», «fuera de juego»…",
    elements: [
      box("bg", 0, 0, 100, 60, NAVY, { radius: 10, opacity: 0.95 }),
      text("nameA", 3, 6, 34, 48, "{{p.local.short}}", 30, {}, { align: "left" }),
      text("score", 38, 4, 24, 52, "{{local.goles}} - {{visita.goles}}", 40),
      text("nameB", 63, 6, 34, 48, "{{p.visita.short}}", 30, {}, { align: "right" }),
      box("trackA", 3, 66, 46, 6, "#2d2d52", { radius: 50 }),
      box("barA", 3, 66, 46, 6, ACCENT, { radius: 50, bgParam: "local.color", fill: { var: "local.posesion", min: 0, max: 100 } }),
      box("trackB", 51, 66, 46, 6, "#2d2d52", { radius: 50 }),
      box("barB", 51, 66, 46, 6, "#e11d48", { radius: 50, bgParam: "visita.color", fill: { var: "visita.posesion", min: 0, max: 100 } }),
      text("poss", 3, 74, 94, 14, "Posesión {{local.posesion}}% – {{visita.posesion}}%", 14, {}, { weight: "normal", color: "#cfcce8", align: "center" }),
      box("alert", 20, 90, 60, 10, "#ffd666", { radius: 50 }),
      text("aviso", 20, 90, 60, 10, "{{aviso}}", 20, {}, { color: "#1a1a1a" }),
    ],
    enter: { durationMs: 700, tracks: [track("bg", "y", key(0, -60, "out"), key(550, 0)), ...allIn(["bg", "nameA", "score", "nameB", "trackA", "barA", "trackB", "barB", "poss"], 600), track("alert", "opacity", key(0, 0), key(700, 0)), track("aviso", "opacity", key(0, 0), key(700, 0))] },
    leave: { durationMs: 400, tracks: allOut(["bg", "nameA", "score", "nameB", "trackA", "barA", "trackB", "barB", "poss", "alert", "aviso"], 400) },
    pulse: ["score"],
    extraVars: { "local.posesion": 50, "visita.posesion": 50, aviso: "" },
    extraControls: [
      { id: "pl", label: "Posesión local +5", kind: "add", var: "local.posesion", delta: 5 },
      { id: "plm", label: "Posesión local −5", kind: "add", var: "local.posesion", delta: -5 },
      { id: "pv", label: "Posesión visita +5", kind: "add", var: "visita.posesion", delta: 5 },
      { id: "pvm", label: "Posesión visita −5", kind: "add", var: "visita.posesion", delta: -5 },
      { id: "a1", label: "Aviso: saque de esquina", kind: "set", var: "aviso", value: "SAQUE DE ESQUINA" },
      { id: "a2", label: "Aviso: fuera de juego", kind: "set", var: "aviso", value: "FUERA DE JUEGO" },
      { id: "a3", label: "Aviso: falta", kind: "set", var: "aviso", value: "FALTA" },
      { id: "a4", label: "Aviso: penal", kind: "set", var: "aviso", value: "PENAL" },
      { id: "a0", label: "Quitar aviso", kind: "set", var: "aviso", value: "" },
    ],
  }),
  footballBoard({
    galleryId: "marcador-tiempo",
    name: "Marcador · con barra de tiempo",
    description: "Una barra que avanza con el reloj del partido (90 minutos).",
    elements: [
      box("bg", 0, 0, 100, 100, NAVY, { radius: 10, opacity: 0.95 }),
      text("nameA", 3, 6, 34, 56, "{{p.local}}", 34, {}, { align: "left" }),
      text("score", 38, 4, 24, 60, "{{local.goles}} - {{visita.goles}}", 46),
      text("nameB", 63, 6, 34, 56, "{{p.visita}}", 34, {}, { align: "right" }),
      box("track", 3, 76, 94, 8, "#2d2d52", { radius: 50 }),
      box("bar", 3, 76, 94, 8, ACCENT, { radius: 50, bgParam: "acento", fill: { clock: "reloj", min: 0, max: 5400 } }),
      text("clock", 3, 62, 94, 14, "{{reloj}}", 14, {}, { weight: "normal", color: "#cfcce8" }),
    ],
    enter: { durationMs: 700, tracks: [track("bg", "y", key(0, 60, "out"), key(550, 0)), ...allIn(["bg", "nameA", "score", "nameB", "track", "bar", "clock"], 650)] },
    leave: { durationMs: 400, tracks: allOut(["bg", "nameA", "score", "nameB", "track", "bar", "clock"], 400) },
    pulse: ["score"],
  }),
  withFlip(footballBoard({
    galleryId: "marcador-giro",
    name: "Marcador · dígitos que giran",
    description: "Cada cifra está en una tarjeta que da la vuelta cuando cambia el marcador.",
    elements: [
      box("bg", 0, 0, 100, 100, NAVY, { radius: 10, opacity: 0.95 }),
      text("nameA", 3, 10, 26, 80, "{{p.local.short}}", 34, {}, { align: "left" }),
      box("cardA", 30, 12, 15, 76, "#2d2d52", { radius: 12 }),
      text("scoreA", 30, 12, 15, 76, "{{local.goles}}", 62),
      box("cardB", 55, 12, 15, 76, "#2d2d52", { radius: 12 }),
      text("scoreB", 55, 12, 15, 76, "{{visita.goles}}", 62),
      text("nameB", 71, 10, 26, 80, "{{p.visita.short}}", 34, {}, { align: "right" }),
    ],
    enter: { durationMs: 600, tracks: [...allIn(["bg", "nameA", "cardA", "scoreA", "cardB", "scoreB", "nameB"], 600), track("cardA", "scaleY", key(0, 0.2, "out"), key(600, 1)), track("cardB", "scaleY", key(0, 0.2, "out"), key(600, 1))] },
    leave: { durationMs: 400, tracks: allOut(["bg", "nameA", "cardA", "scoreA", "cardB", "scoreB", "nameB"], 400) },
    pulse: [],
    flash: [],
  })),
  footballBoard({
    galleryId: "marcador-final",
    name: "Marcador · resultado final",
    description: "Una tarjeta central con «FINAL» y el marcador.",
    elements: [
      box("bg", 0, 0, 100, 100, NAVY, { radius: 10, opacity: 0.96 }),
      box("line", 30, 24, 40, 1.4, "#ffd666", { opacity: 0.9 }),
      text("final", 0, 3, 100, 20, "{{p.etiqueta}}", 14, {}, { color: "#ffd666" }),
      text("nameA", 2, 30, 34, 56, "{{p.local}}", 28, {}, { align: "right" }),
      text("score", 36, 26, 28, 66, "{{local.goles}} - {{visita.goles}}", 54),
      text("nameB", 64, 30, 34, 56, "{{p.visita}}", 28, {}, { align: "left" }),
    ],
    enter: { durationMs: 800, tracks: [track("bg", "scale", key(0, 0.9, "out"), key(600, 1)), track("line", "scaleX", key(0, 0, "out"), key(700, 1)), ...allIn(["bg", "final", "nameA", "score", "nameB", "line"], 500)] },
    leave: { durationMs: 450, tracks: allOut(["bg", "line", "final", "nameA", "score", "nameB"], 450) },
    pulse: ["score"],
    extraParams: [{ id: "etiqueta", label: "Etiqueta", type: "text", default: "FINAL" }],
  }),
  base({
    galleryId: "marcador-proximo",
    name: "Pantalla · próximo partido",
    description: "Los dos equipos, el día y la hora del siguiente partido.",
    elements: [
      box("bg", 0, 0, 100, 100, NAVY, { radius: 12, opacity: 0.95 }),
      text("tag", 0, 4, 100, 18, "PRÓXIMO PARTIDO", 12, {}, { color: "#ffd666" }),
      logo("lgA", 6, 24, 14, 60, "local.logo"),
      text("nameA", 21, 30, 24, 48, "{{p.local}}", 26, {}, { align: "left" }),
      text("vs", 45, 30, 10, 48, "vs", 24, {}, { weight: "normal", color: "#cfcce8" }),
      text("nameB", 55, 30, 24, 48, "{{p.visita}}", 26, {}, { align: "right" }),
      logo("lgB", 80, 24, 14, 60, "visita.logo"),
      text("when", 0, 82, 100, 16, "{{p.cuando}}", 14, {}, { weight: "normal", color: "#cfcce8" }),
    ],
    motions: { in: dropIn("bg", ["tag", "lgA", "nameA", "vs", "nameB", "lgB", "when"]), out: dropOut("bg", ["tag", "lgA", "nameA", "vs", "nameB", "lgB", "when"]), loop: null, events: {} },
    params: [TEAM_L, TEAM_V, { id: "cuando", label: "Día y hora", type: "text", default: "Sábado 18:00 · Estadio Central" }],
  }),
  footballBoard({
    galleryId: "marcador-descanso",
    name: "Pantalla · medio tiempo",
    description: "Un resumen grande: marcador, minuto y una línea de datos.",
    elements: [
      box("bg", 0, 0, 100, 100, NAVY, { radius: 8, opacity: 0.96 }),
      text("tag", 0, 4, 100, 12, "{{p.etiqueta}}", 8, {}, { color: "#ffd666" }),
      logo("lgA", 6, 18, 18, 56, "local.logo"),
      text("nameA", 25, 24, 22, 40, "{{p.local}}", 12, {}, { align: "left" }),
      text("score", 40, 18, 20, 56, "{{local.goles}} - {{visita.goles}}", 36),
      text("nameB", 53, 24, 22, 40, "{{p.visita}}", 12, {}, { align: "right" }),
      logo("lgB", 76, 18, 18, 56, "visita.logo"),
      text("clock", 0, 78, 100, 16, "{{reloj}}", 10, {}, { weight: "normal", color: "#cfcce8" }),
    ],
    enter: { durationMs: 900, tracks: [track("bg", "scale", key(0, 0.85, "out"), key(700, 1)), ...allIn(["bg", "tag", "lgA", "nameA", "score", "nameB", "lgB", "clock"], 600)] },
    leave: { durationMs: 450, tracks: allOut(["bg", "tag", "lgA", "nameA", "score", "nameB", "lgB", "clock"], 450) },
    pulse: ["score"],
    extraParams: [{ id: "etiqueta", label: "Etiqueta", type: "text", default: "MEDIO TIEMPO" }],
    aspect: "wide",
  }),
  base({
    galleryId: "marcador-tabla",
    name: "Pantalla · tabla de posiciones",
    description: "Cuatro filas de la tabla con equipo, partidos y puntos. Se llena a mano.",
    category: "marcador",
    elements: [
      box("bg", 0, 0, 100, 100, NAVY, { radius: 8, opacity: 0.95 }),
      text("head", 3, 2, 60, 14, "{{p.titulo}}", 9, {}, { align: "left", color: "#ffd666" }),
      text("hp", 68, 2, 14, 14, "PJ", 8, {}, { color: "#cfcce8", weight: "normal" }),
      text("hpt", 84, 2, 14, 14, "PTS", 8, {}, { color: "#cfcce8", weight: "normal" }),
      ...[1, 2, 3, 4].flatMap((n, i) => [
        text(`n${n}`, 3, 18 + i * 20, 62, 18, `${n}. {{p.e${n}}}`, 11, {}, { align: "left" }),
        text(`p${n}`, 68, 18 + i * 20, 14, 18, `{{p.j${n}}}`, 11, {}, { weight: "normal" }),
        text(`t${n}`, 84, 18 + i * 20, 14, 18, `{{p.t${n}}}`, 11, {}, {}),
      ]),
    ],
    motions: { in: dropIn("bg", ["head", "hp", "hpt", "n1", "p1", "t1", "n2", "p2", "t2", "n3", "p3", "t3", "n4", "p4", "t4"]), out: dropOut("bg", ["head", "hp", "hpt", "n1", "p1", "t1", "n2", "p2", "t2", "n3", "p3", "t3", "n4", "p4", "t4"]), loop: null, events: {} },
    params: [
      { id: "titulo", label: "Título", type: "text", default: "TABLA · GRUPO A" },
      ...[1, 2, 3, 4].flatMap((n) => [
        { id: `e${n}`, label: `Equipo ${n}`, type: "text", default: ["Tigres", "Leones", "Águilas", "Toros"][n - 1] },
        { id: `j${n}`, label: `Partidos ${n}`, type: "text", default: "5" },
        { id: `t${n}`, label: `Puntos ${n}`, type: "text", default: String([12, 10, 7, 3][n - 1]) },
      ]),
    ],
  }),
  {
    galleryId: "marcador-reloj-tiro",
    name: "Marcador · baloncesto con reloj de tiro",
    description: "Marcador, cuarto, reloj del partido y un reloj de 24 segundos que se reinicia con un toque.",
    ...base({
      elements: [
        box("bg", 0, 0, 100, 100, NAVY, { radius: 10, opacity: 0.95 }),
        text("nameA", 3, 6, 28, 40, "{{p.local}}", 30, {}, { align: "left" }),
        text("pointsA", 32, 4, 14, 44, "{{local.puntos}}", 44),
        text("pointsB", 54, 4, 14, 44, "{{visita.puntos}}", 44),
        text("nameB", 69, 6, 28, 40, "{{p.visita}}", 30, {}, { align: "right" }),
        text("q", 3, 54, 14, 40, "C{{periodo}}", 30, {}, { color: "#ffd666" }),
        text("clock", 30, 54, 40, 40, "{{reloj}}", 34),
        box("shotBg", 76, 54, 21, 40, "#e11d48", { radius: 14 }),
        text("shot", 76, 54, 21, 40, "{{tiro:ss}}", 34),
      ],
      motions: { in: dropIn("bg", ["nameA", "pointsA", "pointsB", "nameB", "q", "clock", "shotBg", "shot"]), out: dropOut("bg", ["nameA", "pointsA", "pointsB", "nameB", "q", "clock", "shotBg", "shot"]), loop: null, events: pulseGoal(["pointsA", "pointsB"]) },
      rules: [{ var: "local.puntos", when: "increase", event: "gol" }, { var: "visita.puntos", when: "increase", event: "gol" }],
      vars: { "local.puntos": 0, "visita.puntos": 0, periodo: 1 },
      clocks: ["reloj", { name: "tiro", dir: "down", limitMs: 24000 }],
      params: [{ id: "local", label: "Equipo local", type: "text", default: "LOCAL" }, { id: "visita", label: "Equipo visitante", type: "text", default: "VISITA" }],
      controls: [
        { id: "a2", label: "+2 local", kind: "add", var: "local.puntos", delta: 2 },
        { id: "a3", label: "+3 local", kind: "add", var: "local.puntos", delta: 3 },
        { id: "b2", label: "+2 visita", kind: "add", var: "visita.puntos", delta: 2 },
        { id: "b3", label: "+3 visita", kind: "add", var: "visita.puntos", delta: 3 },
        { id: "q1", label: "Siguiente cuarto", kind: "add", var: "periodo", delta: 1 },
        { id: "ck1", label: "Iniciar reloj", kind: "clock", clock: "reloj", action: "start" },
        { id: "ck2", label: "Parar reloj", kind: "clock", clock: "reloj", action: "stop" },
        { id: "t1", label: "Iniciar 24 s", kind: "clock", clock: "tiro", action: "start", dir: "down", limitMs: 24000 },
        { id: "t2", label: "Parar 24 s", kind: "clock", clock: "tiro", action: "stop", dir: "down", limitMs: 24000 },
        { id: "t3", label: "Reiniciar 24 s", kind: "clock", clock: "tiro", action: "reset", dir: "down", limitMs: 24000 },
      ],
      panel: BASKET_PANEL,
    }),
  },
];

export const SPORTS_GALLERY = [...BOARDS, ...MORE_BOARDS, ...EVENTS];
export { FOOT_CONTROLS, GOAL_RULES };
