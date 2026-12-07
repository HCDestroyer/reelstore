/**
 * The ready-made animations ("Galería"). They are ordinary animation bodies: `POST /api/admin/animations { galleryId }` copies one into the person's
 * own list, where it can be changed. Every one goes through parseAnimationDoc at start-up (see animation-gallery.test.js), so none can be invalid.
 * A text's `size` is a percent of the height of the zone it is drawn in. Texts may use {{p.<param>}} (what the person filled in when using it), {{<variable>}} and {{<clock>}} (live, set from the control).
 */
const el = (id, type, x, y, w, h, extra = {}) => ({ id, type, x, y, w, h, bg: null, radius: 0, opacity: 1, ...extra });
const text = (id, x, y, w, h, t, style = {}, extra = {}) => el(id, "text", x, y, w, h, { text: t, style: { color: "#ffffff", size: 5, weight: "bold", align: "center", font: "sans", ...style }, ...extra });
const key = (t, v, ease) => (ease ? { t, v, ease } : { t, v });
const track = (elId, prop, ...keys) => ({ el: elId, prop, keys });

import { SPORTS_GALLERY } from "./animation-gallery-sports.js";
import { LOWER_GALLERY } from "./animation-gallery-lower.js";
import { LINEUP_GALLERY } from "./animation-gallery-lineups.js";
import { SCREENS_GALLERY } from "./animation-gallery-screens.js";
import { CUP_GALLERY } from "./animation-gallery-cup.js";

const BASE = [
  {
    galleryId: "marcador-barra",
    name: "Marcador · barra clásica",
    description: "Equipos a los lados, marcador al centro y el reloj debajo. Sube un gol con un toque.",
    category: "marcador",
    weight: "light",
    elements: [
      el("bar", "box", 0, 0, 100, 62, { bg: "#14142b", radius: 14, opacity: 0.94 }),
      el("tabL", "box", 0, 0, 3, 62, { bg: "#5b4bf0", radius: 14, bgParam: "acento" }),
      text("home", 4, 6, 34, 50, "{{p.local}}", { size: 28, align: "left" }),
      text("score", 38, 4, 24, 54, "{{local.goles}} - {{visita.goles}}", { size: 40 }),
      text("away", 62, 6, 34, 50, "{{p.visita}}", { size: 28, align: "right" }),
      el("clockBox", "box", 36, 62, 28, 34, { bg: "#5b4bf0", radius: 10 }),
      text("clock", 36, 64, 28, 30, "{{reloj}}", { size: 20 }),
    ],
    motions: {
      in: { durationMs: 700, tracks: [track("bar", "y", key(0, -120, "out"), key(700, 0)), track("bar", "opacity", key(0, 0), key(400, 1)), track("clockBox", "opacity", key(0, 0), key(500, 0), key(700, 1))] },
      out: { durationMs: 500, tracks: [track("bar", "y", key(0, 0, "in"), key(500, -120)), track("bar", "opacity", key(0, 1), key(500, 0))] },
      loop: null,
      events: {
        gol: { durationMs: 900, tracks: [track("score", "scale", key(0, 1, "out"), key(250, 1.35, "inout"), key(900, 1)), track("tabL", "opacity", key(0, 1), key(150, 0.2), key(300, 1), key(450, 0.2), key(600, 1))] },
      },
    },
    rules: [
      { var: "local.goles", when: "increase", event: "gol" },
      { var: "visita.goles", when: "increase", event: "gol" },
    ],
    vars: { "local.goles": 0, "visita.goles": 0 },
    clocks: ["reloj"],
    params: [
      { id: "local", label: "Equipo local", type: "team", default: "LOCAL", color: "#5b4bf0" },
      { id: "visita", label: "Equipo visitante", type: "team", default: "VISITA", color: "#e11d48" },
      { id: "acento", label: "Color de acento", type: "color", default: "#5b4bf0" },
    ],
    controls: [
      { id: "l1", label: "Gol local", kind: "add", var: "local.goles", delta: 1 },
      { id: "lm", label: "Quitar gol local", kind: "add", var: "local.goles", delta: -1 },
      { id: "v1", label: "Gol visita", kind: "add", var: "visita.goles", delta: 1 },
      { id: "vm", label: "Quitar gol visita", kind: "add", var: "visita.goles", delta: -1 },
      { id: "ck1", label: "Iniciar reloj", kind: "clock", clock: "reloj", action: "start" },
      { id: "ck2", label: "Parar reloj", kind: "clock", clock: "reloj", action: "stop" },
      { id: "ck3", label: "Reiniciar reloj", kind: "clock", clock: "reloj", action: "reset" },
    ],
  },
  {
    galleryId: "tercio-barra",
    name: "Tercio inferior · barra deslizante",
    description: "Nombre y cargo sobre una barra de color. Entra desde la izquierda.",
    category: "tercio",
    weight: "light",
    elements: [
      el("bar", "box", 0, 8, 100, 84, { bg: "#5b4bf0", radius: 10 }),
      text("name", 4, 12, 92, 44, "{{p.nombre}}", { size: 36, align: "left" }),
      text("role", 4, 54, 92, 34, "{{p.cargo}}", { size: 22, weight: "normal", align: "left", color: "#e5e1ff" }),
    ],
    motions: {
      in: { durationMs: 700, tracks: [track("bar", "x", key(0, -110, "out"), key(600, 0)), track("name", "opacity", key(0, 0), key(300, 0), key(600, 1)), track("role", "opacity", key(0, 0), key(400, 0), key(700, 1))] },
      out: { durationMs: 450, tracks: [track("bar", "x", key(0, 0, "in"), key(450, -110)), track("name", "opacity", key(0, 1), key(200, 0)), track("role", "opacity", key(0, 1), key(200, 0))] },
      loop: null,
      events: {},
    },
    rules: [],
    params: [
      { id: "nombre", label: "Nombre", type: "text", default: "María Gómez" },
      { id: "cargo", label: "Cargo", type: "text", default: "Presentadora" },
    ],
    controls: [],
  },
  {
    galleryId: "etiqueta-pulso",
    name: "Etiqueta · entrada con rebote y pulso",
    description: "Una etiqueta («EN VIVO», «NUEVO», un nombre) que entra con rebote y respira mientras está en pantalla.",
    category: "logo",
    weight: "light",
    elements: [
      el("tag", "box", 0, 0, 100, 100, { bg: "#e11d48", radius: 40 }),
      text("label", 0, 10, 100, 80, "{{p.texto}}", { size: 42 }),
    ],
    motions: {
      in: { durationMs: 600, tracks: [track("tag", "scale", key(0, 0.2, "back"), key(600, 1)), track("tag", "opacity", key(0, 0), key(200, 1)), track("label", "opacity", key(0, 0), key(300, 0), key(600, 1))] },
      out: { durationMs: 300, tracks: [track("tag", "scale", key(0, 1, "in"), key(300, 0.2)), track("tag", "opacity", key(0, 1), key(300, 0)), track("label", "opacity", key(0, 1), key(150, 0))] },
      loop: { durationMs: 2400, tracks: [track("tag", "scale", key(0, 1, "inout"), key(1200, 1.05, "inout"), key(2400, 1))] },
      events: {},
    },
    rules: [],
    params: [{ id: "texto", label: "Texto", type: "text", default: "EN VIVO" }],
    controls: [],
  },
];

export const GALLERY = [...BASE, ...SPORTS_GALLERY, ...LOWER_GALLERY, ...LINEUP_GALLERY, ...SCREENS_GALLERY, ...CUP_GALLERY];
