/**
 * Cup-style broadcast graphics, rebuilt from references the user shared (a competition-logo block, a clock block, two team blocks with pointed ends and a
 * two-tone team-colour tab, a thin divider between the scores; a slanted segment bar; a full-time card with crests; a results list). Only the SHAPES and the
 * way they are laid out are reproduced: the competition logo and the crests are pictures the person chooses (image parameters), and no broadcaster's mark,
 * typeface or colour palette is copied. A text's size is a percent of the height of the zone it is drawn in.
 */
import { FOOT_CONTROLS, GOAL_RULES } from "./animation-gallery-sports.js";

const el = (id, type, x, y, w, h, extra = {}) => ({ id, type, x, y, w, h, bg: null, radius: 0, opacity: 1, ...extra });
const box = (id, x, y, w, h, bg, extra = {}) => el(id, "box", x, y, w, h, { bg, ...extra });
const text = (id, x, y, w, h, t, size, style = {}, extra = {}) => el(id, "text", x, y, w, h, { text: t, style: { color: "#ffffff", size, weight: "normal", align: "center", font: "sans", ...style }, ...extra });
const pic = (id, x, y, w, h, param, extra = {}) => el(id, "image", x, y, w, h, { imageParam: param, fit: "contain", ...extra });
const key = (t, v, ease) => (ease ? { t, v, ease } : { t, v });
const track = (elId, prop, ...keys) => ({ el: elId, prop, keys });
const fadeIn = (ids, from, to) => ids.map((id) => track(id, "opacity", key(0, 0), key(from, 0), key(to, 1)));
const fadeOut = (ids, ms) => ids.map((id) => track(id, "opacity", key(0, 1), key(ms, 0)));

const BLUE = "#1d3fd6";
const DEEP = "#0a1a8a";
const NAVY = "#050a4a";
const TEAM_A = { id: "local", label: "Equipo local", type: "team", default: "LOCAL", color: "#c8102e" };
const TEAM_B = { id: "visita", label: "Equipo visitante", type: "team", default: "VISITA", color: "#ffd100" };
const COMP = { id: "competicion", label: "Logo de la competición", type: "image", default: null };
const base = (o) => ({ category: "marcador", weight: "light", aspect: "wide", rules: GOAL_RULES, vars: { "local.goles": 0, "visita.goles": 0 }, clocks: ["reloj"], controls: FOOT_CONTROLS, ...o });
const pulse = (ids) => ({ gol: { durationMs: 900, tracks: ids.map((id) => track(id, "scale", key(0, 1, "out"), key(250, 1.35, "inout"), key(900, 1))) } });

const cupBar = base({
  galleryId: "marcador-copa",
  name: "Marcador · estilo copa (bloques con punta)",
  description: "Bloque del logo de la competición, reloj blanco, un bloque por equipo con punta y pestaña de los dos colores del equipo, y los goles separados por una línea fina.",
  elements: [
    box("logoBox", 0, 0, 9, 100, BLUE),
    pic("logo", 1.2, 14, 6.6, 72, "competicion"),
    box("clockBox", 9, 0, 16, 100, "#ffffff"),
    text("clock", 9, 0, 16, 100, "{{reloj}}", 52, { color: "#0b1470" }),
    box("tabA1", 26.4, 0, 1.2, 50, "#c8102e", { bgParam: "local.color" }),
    box("tabA2", 26.4, 50, 1.2, 50, "#1d3fd6", { bgParam: "local.color2" }),
    box("teamA", 27.6, 0, 24.4, 100, BLUE, { gradient: { to: DEEP, angle: 90 }, clip: "arrowR" }),
    text("nameA", 29.5, 0, 16, 100, "{{p.local.short}}", 54, {}),
    box("scoreBg", 52, 0, 20, 100, NAVY, { opacity: 0.92 }),
    text("scoreA", 52.5, 0, 8, 100, "{{local.goles}}", 56),
    box("sep", 62, 22, 0.3, 56, "#ffffff", { opacity: 0.45 }),
    text("scoreB", 64, 0, 8, 100, "{{visita.goles}}", 56),
    box("teamB", 72, 0, 24.4, 100, DEEP, { gradient: { to: BLUE, angle: 90 }, clip: "arrowL" }),
    text("nameB", 77.5, 0, 16, 100, "{{p.visita.short}}", 54, {}),
    box("tabB1", 96.4, 0, 1.2, 50, "#ffd100", { bgParam: "visita.color" }),
    box("tabB2", 96.4, 50, 1.2, 50, "#1d3fd6", { bgParam: "visita.color2" }),
  ],
  motions: {
    in: { durationMs: 1100, tracks: [
      track("logoBox", "scaleX", key(0, 0, "out"), key(350, 1)), track("logo", "opacity", key(0, 0), key(250, 0), key(450, 1)),
      track("clockBox", "scaleX", key(0, 0), key(150, 0, "out"), key(500, 1)), track("clock", "opacity", key(0, 0), key(400, 0), key(650, 1)),
      track("teamA", "x", key(0, -30), key(300, -30, "out"), key(800, 0)), track("teamB", "x", key(0, 30), key(300, 30, "out"), key(800, 0)),
      ...fadeIn(["tabA1", "tabA2", "teamA", "nameA", "teamB", "nameB", "tabB1", "tabB2"], 300, 800), ...fadeIn(["scoreBg", "scoreA", "sep", "scoreB"], 700, 1100),
    ] },
    out: { durationMs: 450, tracks: fadeOut(["logoBox", "logo", "clockBox", "clock", "tabA1", "tabA2", "teamA", "nameA", "scoreBg", "scoreA", "sep", "scoreB", "teamB", "nameB", "tabB1", "tabB2"], 450) },
    loop: null,
    events: pulse(["scoreA", "scoreB"]),
  },
  params: [COMP, TEAM_A, TEAM_B],
});

const segments = base({
  galleryId: "marcador-segmentos",
  name: "Marcador · segmentos inclinados",
  description: "Una barra de segmentos inclinados: el escudo de la competición, el reloj sobre blanco, un bloque oscuro por equipo y el marcador sobre blanco.",
  elements: [
    box("clockSeg", 7, 12, 22, 76, "#ffffff", { clip: "slantR" }),
    text("clock", 9, 12, 16, 76, "{{reloj}}", 46, { color: "#0b2a7a", weight: "bold" }),
    box("teamASeg", 27, 12, 26, 76, "#0b2a7a", { clip: "parallelogram" }),
    text("nameA", 31, 12, 18, 70, "{{p.local.short}}", 46, { weight: "bold" }),
    box("tabA", 33, 84, 14, 4, "#22d3ee", { bgParam: "local.color" }),
    box("scoreSeg", 51, 12, 18, 76, "#ffffff", { clip: "parallelogram" }),
    text("score", 53, 12, 14, 76, "{{local.goles}} - {{visita.goles}}", 46, { color: "#0b2a7a", weight: "bold" }),
    box("teamBSeg", 67, 12, 26, 76, "#0b2a7a", { clip: "parallelogram" }),
    text("nameB", 71, 12, 18, 70, "{{p.visita.short}}", 46, { weight: "bold" }),
    box("tabB", 73, 84, 14, 4, "#22d3ee", { bgParam: "visita.color" }),
    pic("shield", 0, 0, 11, 100, "competicion"),
  ],
  motions: {
    in: { durationMs: 900, tracks: [
      track("shield", "scale", key(0, 0.3, "back"), key(500, 1)),
      track("clockSeg", "x", key(0, -40, "out"), key(500, 0)), track("teamASeg", "x", key(0, -40), key(150, -40, "out"), key(650, 0)),
      track("scoreSeg", "x", key(0, -40), key(300, -40, "out"), key(800, 0)), track("teamBSeg", "x", key(0, -40), key(450, -40, "out"), key(900, 0)),
      ...fadeIn(["shield", "clockSeg", "clock", "teamASeg", "nameA", "tabA", "scoreSeg", "score", "teamBSeg", "nameB", "tabB"], 200, 700),
    ] },
    out: { durationMs: 450, tracks: fadeOut(["shield", "clockSeg", "clock", "teamASeg", "nameA", "tabA", "scoreSeg", "score", "teamBSeg", "nameB", "tabB"], 450) },
    loop: null,
    events: pulse(["score"]),
  },
  params: [COMP, TEAM_A, TEAM_B],
});

const finalCard = base({
  galleryId: "cartel-final",
  name: "Cartel · resultado final con escudos",
  description: "Para publicar o poner en pantalla: logo de la competición arriba, «FINAL», una banda azul con los dos escudos grandes, el marcador, el minuto y quién anotó.",
  aspect: "tall",
  elements: [
    pic("comp", 36, 0, 28, 20, "competicion"),
    text("title", 0, 20, 100, 18, "{{p.titulo}}", 17, { weight: "bold" }),
    text("sub", 0, 37, 100, 8, "{{p.subtitulo}}", 7, {}),
    box("band", 0, 48, 100, 40, BLUE, { opacity: 0.94 }),
    text("clock", 30, 49.5, 40, 6, "{{reloj}}", 4.5, {}),
    pic("crestA", 2, 51, 27, 24, "local.logo"),
    text("scoreA", 31, 56, 15, 20, "{{local.goles}}", 13, { weight: "bold" }),
    text("dash", 46, 56, 8, 20, "-", 11, {}),
    text("scoreB", 54, 56, 15, 20, "{{visita.goles}}", 13, { weight: "bold" }),
    pic("crestB", 71, 51, 27, 24, "visita.logo"),
    text("note", 30, 77, 40, 5, "{{p.nota}}", 3.2, {}),
    text("nameA", 2, 80, 34, 6, "{{p.local}}", 3.4, { weight: "bold" }),
    text("nameB", 64, 80, 34, 6, "{{p.visita}}", 3.4, { weight: "bold" }),
  ],
  motions: {
    in: { durationMs: 1000, tracks: [track("band", "scaleX", key(0, 0, "out"), key(500, 1)), track("crestA", "x", key(0, -80, "out"), key(700, 0)), track("crestB", "x", key(0, 80, "out"), key(700, 0)), ...fadeIn(["comp", "title", "sub"], 0, 500), ...fadeIn(["band", "clock", "crestA", "scoreA", "dash", "scoreB", "crestB", "note", "nameA", "nameB"], 250, 800)] },
    out: { durationMs: 500, tracks: fadeOut(["comp", "title", "sub", "band", "clock", "crestA", "scoreA", "dash", "scoreB", "crestB", "note", "nameA", "nameB"], 500) },
    loop: null,
    events: pulse(["scoreA", "scoreB"]),
  },
  params: [COMP, TEAM_A, TEAM_B, { id: "titulo", label: "Título", type: "text", default: "FINAL" }, { id: "subtitulo", label: "Subtítulo", type: "text", default: "FULL-TIME" }, { id: "nota", label: "Quién anotó", type: "text", default: "⚽ Jugador 67'" }],
});

const rows = Array.from({ length: 10 }, (_, i) => i + 1);
const results = {
  galleryId: "resultados-jornada",
  name: "Pantalla · resultados de la jornada",
  description: "Una lista vertical con el logo de la competición, el título de la jornada y hasta diez resultados que se escriben a mano.",
  category: "marcador",
  weight: "light",
  aspect: "tall",
  rules: [],
  vars: {},
  clocks: [],
  controls: [],
  elements: [
    box("bg", 0, 0, 100, 100, "#0a1a8a", { gradient: { to: "#050a4a", angle: 180 }, radius: 3 }),
    pic("comp", 3, 1.5, 16, 8, "competicion"),
    text("title", 22, 1.5, 75, 8, "{{p.titulo}}", 3.2, { weight: "bold", align: "left" }),
    ...rows.flatMap((n, i) => [
      box(`stripe${n}`, 3, 12 + i * 8.6, 94, 7.4, "#ffffff", { opacity: i % 2 === 0 ? 0.1 : 0.04, radius: 12 }),
      text(`r${n}`, 5, 12 + i * 8.6, 90, 7.4, `{{p.r${n}}}`, 3.8, {}),
    ]),
  ],
  motions: {
    in: { durationMs: 1300, tracks: [track("bg", "scaleY", key(0, 0.1, "out"), key(500, 1)), ...fadeIn(["bg", "comp", "title"], 0, 500), ...rows.flatMap((n) => [track(`stripe${n}`, "opacity", key(0, 0), key(300 + n * 70, 0), key(500 + n * 70, 0.1)), track(`r${n}`, "opacity", key(0, 0), key(350 + n * 70, 0), key(550 + n * 70, 1))])] },
    out: { durationMs: 500, tracks: fadeOut(["bg", "comp", "title", ...rows.flatMap((n) => [`stripe${n}`, `r${n}`])], 500) },
    loop: null,
    events: {},
  },
  params: [COMP, { id: "titulo", label: "Título", type: "text", default: "JORNADA 2 · RESULTADOS" }, ...rows.map((n) => ({ id: `r${n}`, label: `Resultado ${n}`, type: "text", default: ["Lens 0–2 Sporting", "Sabah 2–0 Slavia", "Arsenal 3–0 Lille", "Atlético 2–0 United", "Galatasaray 1–4 Barcelona", "Inter 3–4 Brugge", "Leipzig 1–0 PSV", "Viking 3–3 Bayern", "Villarreal 3–1 Napoli", "Feyenoord 3–2 Como"][n - 1] }))],
};

export const CUP_GALLERY = [cupBar, segments, finalCard, results];
