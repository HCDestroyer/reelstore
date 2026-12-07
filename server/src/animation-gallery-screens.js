/**
 * Screens, counters and logos for the gallery: waiting screen with a countdown, loading, "be right back", a screensaver, a big counter, a head-to-head
 * statistic, a logo entrance and a corner logo. A text's size is a percent of the height of the zone it is drawn in.
 */
const el = (id, type, x, y, w, h, extra = {}) => ({ id, type, x, y, w, h, bg: null, radius: 0, opacity: 1, ...extra });
const box = (id, x, y, w, h, bg, extra = {}) => el(id, "box", x, y, w, h, { bg, ...extra });
const text = (id, x, y, w, h, t, size, style = {}, extra = {}) => el(id, "text", x, y, w, h, { text: t, style: { color: "#ffffff", size, weight: "bold", align: "center", font: "sans", ...style }, ...extra });
const key = (t, v, ease) => (ease ? { t, v, ease } : { t, v });
const track = (elId, prop, ...keys) => ({ el: elId, prop, keys });
const allIn = (ids, ms, from = 0) => ids.map((id) => track(id, "opacity", key(0, 0), key(from, 0), key(ms, 1)));
const allOut = (ids, ms) => ids.map((id) => track(id, "opacity", key(0, 1), key(ms, 0)));
const S = (o) => ({ category: "pantalla", weight: "light", aspect: "wide", rules: [], vars: {}, clocks: [], controls: [], ...o });

export const SCREENS_GALLERY = [
  S({
    galleryId: "pantalla-espera",
    name: "Pantalla · de espera con cuenta atrás",
    description: "«Empezamos en» y una cuenta atrás grande, con un fondo que respira. Los botones del control la inician, la paran y la reinician (5 minutos).",
    elements: [box("bg", 0, 0, 100, 100, "#14142b", { bgParam: "fondo" }), box("glow", 20, 20, 60, 60, "#5b4bf0", { radius: 50, opacity: 0.25 }), text("pre", 0, 18, 100, 14, "{{p.titulo}}", 9, { color: "#cfcce8" }), text("clock", 0, 34, 100, 36, "{{espera}}", 30), text("sub", 0, 74, 100, 12, "{{p.detalle}}", 6, { weight: "normal", color: "#cfcce8" })],
    motions: {
      in: { durationMs: 800, tracks: [...allIn(["bg", "pre", "clock", "sub"], 800), track("glow", "opacity", key(0, 0), key(800, 0.25))] },
      out: { durationMs: 500, tracks: allOut(["bg", "glow", "pre", "clock", "sub"], 500) },
      loop: { durationMs: 4000, tracks: [track("glow", "scale", key(0, 1, "inout"), key(2000, 1.25, "inout"), key(4000, 1))] },
      events: {},
    },
    clocks: [{ name: "espera", dir: "down", limitMs: 300000 }],
    params: [{ id: "titulo", label: "Título", type: "text", default: "EMPEZAMOS EN" }, { id: "detalle", label: "Detalle", type: "text", default: "Gracias por esperar" }, { id: "fondo", label: "Color de fondo", type: "color", default: "#14142b" }],
    controls: [
      { id: "s", label: "Iniciar cuenta atrás", kind: "clock", clock: "espera", action: "start", dir: "down", limitMs: 300000 },
      { id: "p", label: "Parar", kind: "clock", clock: "espera", action: "stop", dir: "down", limitMs: 300000 },
      { id: "r", label: "Reiniciar (5 min)", kind: "clock", clock: "espera", action: "reset", dir: "down", limitMs: 300000 },
    ],
  }),
  S({
    galleryId: "pantalla-cargando",
    name: "Pantalla · cargando",
    description: "Tres barras que suben y bajan en onda, con la palabra «Cargando».",
    elements: [box("bg", 0, 0, 100, 100, "#0d0d1f"), box("w1", 42, 30, 4, 22, "#5b4bf0", { radius: 50, bgParam: "color" }), box("w2", 48, 30, 4, 22, "#5b4bf0", { radius: 50, bgParam: "color" }), box("w3", 54, 30, 4, 22, "#5b4bf0", { radius: 50, bgParam: "color" }), text("label", 0, 62, 100, 14, "{{p.texto}}", 9)],
    motions: {
      in: { durationMs: 500, tracks: allIn(["bg", "w1", "w2", "w3", "label"], 500) },
      out: { durationMs: 400, tracks: allOut(["bg", "w1", "w2", "w3", "label"], 400) },
      loop: { durationMs: 1200, tracks: [track("w1", "scaleY", key(0, 0.4, "inout"), key(300, 1.4, "inout"), key(600, 0.4, "inout"), key(1200, 0.4)), track("w2", "scaleY", key(0, 0.4), key(200, 0.4, "inout"), key(500, 1.4, "inout"), key(800, 0.4, "inout"), key(1200, 0.4)), track("w3", "scaleY", key(0, 0.4), key(400, 0.4, "inout"), key(700, 1.4, "inout"), key(1000, 0.4, "inout"), key(1200, 0.4)), track("label", "opacity", key(0, 1), key(600, 0.55, "inout"), key(1200, 1))] },
      events: {},
    },
    params: [{ id: "texto", label: "Texto", type: "text", default: "Cargando…" }, { id: "color", label: "Color", type: "color", default: "#5b4bf0" }],
  }),
  S({
    galleryId: "pantalla-vuelvo",
    name: "Pantalla · vuelvo enseguida",
    description: "«Vuelvo enseguida» con tres puntos que parpadean uno tras otro.",
    elements: [box("bg", 0, 0, 100, 100, "#1b1030"), text("msg", 0, 28, 100, 22, "{{p.texto}}", 14), box("d1", 41, 60, 4, 8, "#ffffff", { radius: 50 }), box("d2", 48, 60, 4, 8, "#ffffff", { radius: 50 }), box("d3", 55, 60, 4, 8, "#ffffff", { radius: 50 })],
    motions: { in: { durationMs: 600, tracks: allIn(["bg", "msg", "d1", "d2", "d3"], 600) }, out: { durationMs: 400, tracks: allOut(["bg", "msg", "d1", "d2", "d3"], 400) }, loop: { durationMs: 1500, tracks: [track("d1", "opacity", key(0, 1), key(300, 0.2), key(600, 1), key(1500, 1)), track("d2", "opacity", key(0, 0.2), key(300, 0.2), key(600, 1), key(900, 0.2), key(1500, 0.2)), track("d3", "opacity", key(0, 0.2), key(600, 0.2), key(900, 1), key(1200, 0.2), key(1500, 0.2))] }, events: {} },
    params: [{ id: "texto", label: "Texto", type: "text", default: "VUELVO ENSEGUIDA" }],
  }),
  S({
    galleryId: "pantalla-salvapantallas",
    name: "Pantalla · salvapantallas",
    description: "Barras de color que se deslizan despacio y el nombre del canal. Ligera y sin parar.",
    elements: [box("bg", 0, 0, 100, 100, "#0b0b1a"), box("b1", -20, 10, 60, 14, "#5b4bf0", { radius: 50, opacity: 0.5 }), box("b2", 40, 38, 70, 14, "#ec4899", { radius: 50, opacity: 0.45 }), box("b3", -10, 66, 55, 14, "#22d3ee", { radius: 50, opacity: 0.4 }), text("name", 0, 40, 100, 20, "{{p.nombre}}", 16)],
    motions: { in: { durationMs: 900, tracks: allIn(["bg", "b1", "b2", "b3", "name"], 900) }, out: { durationMs: 600, tracks: allOut(["bg", "b1", "b2", "b3", "name"], 600) }, loop: { durationMs: 12000, tracks: [track("b1", "x", key(0, 0, "inout"), key(6000, 40, "inout"), key(12000, 0)), track("b2", "x", key(0, 0, "inout"), key(6000, -35, "inout"), key(12000, 0)), track("b3", "x", key(0, 0, "inout"), key(6000, 50, "inout"), key(12000, 0))] }, events: {} },
    params: [{ id: "nombre", label: "Nombre", type: "text", default: "TU CANAL" }],
  }),
  S({
    galleryId: "contador-grande",
    name: "Contador · número grande",
    description: "Un número grande con una etiqueta. Suma 1, 10 o 100 desde el control; el número da un salto al subir.",
    category: "estadistica",
    elements: [box("bg", 0, 0, 100, 100, "#14142b", { radius: 10, opacity: 0.94 }), text("label", 4, 6, 92, 22, "{{p.etiqueta}}", 14, { color: "#ffd666" }), text("n", 4, 28, 92, 66, "{{contador}}", 56)],
    motions: { in: { durationMs: 600, tracks: [track("bg", "scale", key(0, 0.9, "out"), key(500, 1)), ...allIn(["bg", "label", "n"], 600)] }, out: { durationMs: 400, tracks: allOut(["bg", "label", "n"], 400) }, loop: null, events: { sube: { durationMs: 500, tracks: [track("n", "scale", key(0, 1, "out"), key(150, 1.25, "inout"), key(500, 1))] } } },
    rules: [{ var: "contador", when: "increase", event: "sube" }],
    vars: { contador: 0 },
    params: [{ id: "etiqueta", label: "Etiqueta", type: "text", default: "ESPECTADORES" }],
    controls: [{ id: "a", label: "+1", kind: "add", var: "contador", delta: 1 }, { id: "b", label: "+10", kind: "add", var: "contador", delta: 10 }, { id: "c", label: "+100", kind: "add", var: "contador", delta: 100 }, { id: "d", label: "−1", kind: "add", var: "contador", delta: -1 }],
  }),
  S({
    galleryId: "estadistica-duelo",
    name: "Estadística · cara a cara",
    description: "Una estadística de dos equipos (tiros, esquinas, faltas…) con sus dos cifras.",
    category: "estadistica",
    elements: [box("bg", 0, 0, 100, 100, "#14142b", { radius: 10, opacity: 0.94 }), text("a", 4, 12, 28, 76, "{{estad.a}}", 50), text("label", 32, 12, 36, 76, "{{p.etiqueta}}", 22, { color: "#ffd666" }), text("b", 68, 12, 28, 76, "{{estad.b}}", 50)],
    motions: { in: { durationMs: 600, tracks: [track("bg", "y", key(0, 60, "out"), key(500, 0)), ...allIn(["bg", "a", "label", "b"], 600)] }, out: { durationMs: 400, tracks: allOut(["bg", "a", "label", "b"], 400) }, loop: null, events: { cambia: { durationMs: 500, tracks: [track("a", "scale", key(0, 1), key(150, 1.2, "inout"), key(500, 1)), track("b", "scale", key(0, 1), key(150, 1.2, "inout"), key(500, 1))] } } },
    rules: [{ var: "estad.a", when: "increase", event: "cambia" }, { var: "estad.b", when: "increase", event: "cambia" }],
    vars: { "estad.a": 0, "estad.b": 0 },
    params: [{ id: "etiqueta", label: "Estadística", type: "text", default: "TIROS A PUERTA" }],
    controls: [{ id: "a", label: "+1 izquierda", kind: "add", var: "estad.a", delta: 1 }, { id: "b", label: "+1 derecha", kind: "add", var: "estad.b", delta: 1 }, { id: "am", label: "−1 izquierda", kind: "add", var: "estad.a", delta: -1 }, { id: "bm", label: "−1 derecha", kind: "add", var: "estad.b", delta: -1 }],
  }),
  S({
    galleryId: "logo-entrada",
    name: "Logo · entrada con giro",
    description: "Tu logo entra con un giro y un rebote, y respira mientras está en pantalla.",
    category: "logo",
    elements: [el("logo", "image", 0, 0, 100, 100, { imageParam: "logo", fit: "contain" })],
    motions: { in: { durationMs: 900, tracks: [track("logo", "scale", key(0, 0.2, "back"), key(700, 1)), track("logo", "rotate", key(0, -180, "out"), key(900, 0)), track("logo", "opacity", key(0, 0), key(300, 1))] }, out: { durationMs: 450, tracks: [track("logo", "scale", key(0, 1, "in"), key(450, 0.3)), track("logo", "opacity", key(0, 1), key(450, 0))] }, loop: { durationMs: 4000, tracks: [track("logo", "scale", key(0, 1, "inout"), key(2000, 1.05, "inout"), key(4000, 1))] }, events: {} },
    params: [{ id: "logo", label: "Logo", type: "image", default: null }],
  }),
  S({
    galleryId: "logo-esquina",
    name: "Logo · en la esquina",
    description: "El logo fijo en una esquina, con un fundido suave. Para tenerlo siempre.",
    category: "logo",
    elements: [el("logo", "image", 0, 0, 100, 100, { imageParam: "logo", fit: "contain", opacity: 0.9 })],
    motions: { in: { durationMs: 700, tracks: [track("logo", "opacity", key(0, 0), key(700, 1)), track("logo", "y", key(0, -20, "out"), key(700, 0))] }, out: { durationMs: 500, tracks: [track("logo", "opacity", key(0, 1), key(500, 0))] }, loop: null, events: {} },
    params: [{ id: "logo", label: "Logo", type: "image", default: null }],
  }),
];
