/**
 * Line-ups (alineaciones): the first 18 players of a team of the library, shown as a list, a squad sheet or on a pitch with the formation.
 * The team parameter gives p.<id>.n<k> (number), .p<k> (name) and .pos<k> (position) for k = 1..18 (see resolve() in overlays.js): the order of the
 * list is the order of the lines, so the first 11 are the starting players (goalkeeper first, then defenders, midfielders and forwards).
 * A text's size is a percent of the height of the zone it is drawn in.
 */
const el = (id, type, x, y, w, h, extra = {}) => ({ id, type, x, y, w, h, bg: null, radius: 0, opacity: 1, ...extra });
const box = (id, x, y, w, h, bg, extra = {}) => el(id, "box", x, y, w, h, { bg, ...extra });
const text = (id, x, y, w, h, t, size, style = {}, extra = {}) => el(id, "text", x, y, w, h, { text: t, style: { color: "#ffffff", size, weight: "bold", align: "left", font: "sans", ...style }, ...extra });
const key = (t, v, ease) => (ease ? { t, v, ease } : { t, v });
const track = (elId, prop, ...keys) => ({ el: elId, prop, keys });
const allIn = (ids, from, to) => ids.map((id) => track(id, "opacity", key(0, 0), key(from, 0), key(to, 1)));
const allOut = (ids, ms) => ids.map((id) => track(id, "opacity", key(0, 1), key(ms, 0)));
const TEAM = { id: "equipo", label: "Equipo", type: "team", default: "EQUIPO", color: "#5b4bf0" };
const T = (extra = {}) => ({ category: "estadistica", weight: "light", aspect: "wide", rules: [], vars: {}, clocks: [], controls: [], ...extra });

function listBoard({ galleryId, name, description, count, columns, title }) {
  const per = Math.ceil(count / columns);
  const elements = [box("bg", 0, 0, 100, 100, "#14142b", { radius: 6, opacity: 0.94 }), box("head", 0, 0, 100, 13, "#5b4bf0", { radius: 6, bgParam: "equipo.color" }), el("lg", "image", 1.5, 1.2, 6, 10.6, { imageParam: "equipo.logo", fit: "contain" }), text("title", 9, 1, 62, 11, "{{p.equipo}}", 5.4, {}), text("form", 72, 1, 26, 11, "{{p.formacion}}", 4.4, { align: "right", weight: "normal" })];
  const ids = ["bg", "head", "lg", "title", "form"];
  for (let k = 1; k <= count; k++) {
    const col = Math.floor((k - 1) / per), row = (k - 1) % per;
    const x = 3 + col * (94 / columns), w = 94 / columns - 2;
    const y = 16 + row * (82 / per);
    const h = Math.min(8, 82 / per - 0.6);
    elements.push(text(`n${k}`, x, y, 8 / columns * 1.1, h, `{{p.equipo.n${k}}}`, h * 0.78, { align: "center", color: "#ffd666" }), text(`p${k}`, x + 8 / columns * 1.1 + 1, y, w - 8 / columns * 1.1 - 1, h, `{{p.equipo.p${k}}}`, h * 0.78, { weight: "normal" }));
    ids.push(`n${k}`, `p${k}`);
  }
  return T({
    galleryId, name, description, aspect: "tall", elements,
    motions: {
      in: { durationMs: 1400, tracks: [track("bg", "scaleY", key(0, 0.2, "out"), key(500, 1)), ...allIn(["bg", "head", "lg", "title", "form"], 0, 500), ...ids.slice(5).map((id, i) => track(id, "opacity", key(0, 0), key(400 + (i >> 1) * 40, 0), key(560 + (i >> 1) * 40, 1)))] },
      out: { durationMs: 400, tracks: allOut(ids, 400) },
      loop: null, events: {},
    },
    params: [TEAM, { id: "formacion", label: "Formación o nota", type: "text", default: "ALINEACIÓN" }],
  });
}

// The positions of the eleven on a pitch seen from the side (the goalkeeper on the left), in percent of the zone.
const FORMATIONS = {
  "4-4-2": [[7, 50], [27, 14], [27, 38], [27, 62], [27, 86], [52, 14], [52, 38], [52, 62], [52, 86], [78, 33], [78, 67]],
  "4-3-3": [[7, 50], [27, 14], [27, 38], [27, 62], [27, 86], [52, 25], [52, 50], [52, 75], [78, 18], [78, 50], [78, 82]],
};

function pitchBoard(formation) {
  const elements = [box("grass", 0, 0, 100, 100, "#1f7a3d", { radius: 3 }), box("mid", 49.8, 4, 0.4, 92, "#ffffff", { opacity: 0.5 }), box("boxL", 0, 22, 14, 56, "#ffffff", { opacity: 0.12 }), box("boxR", 86, 22, 14, 56, "#ffffff", { opacity: 0.12 })];
  const tracks = [track("grass", "opacity", key(0, 0), key(400, 1))];
  const ids = [];
  FORMATIONS[formation].forEach(([x, y], i) => {
    const k = i + 1;
    elements.push(box(`d${k}`, x - 3, y - 7.5, 6, 11, "#5b4bf0", { radius: 50, bgParam: "equipo.color" }), text(`n${k}`, x - 3, y - 7.5, 6, 11, `{{p.equipo.n${k}}}`, 7, { align: "center" }), text(`p${k}`, x - 12, y + 4.2, 24, 8, `{{p.equipo.p${k}}}`, 4.8, { align: "center" }));
    const at = 350 + i * 70;
    tracks.push(track(`d${k}`, "scale", key(0, 0), key(at, 0), key(at + 280, 1, "back")), track(`n${k}`, "opacity", key(0, 0), key(at + 100, 0), key(at + 280, 1)), track(`p${k}`, "opacity", key(0, 0), key(at + 150, 0), key(at + 380, 1)));
  });
  const all = elements.map((e) => e.id);
  return T({
    galleryId: `alineacion-campo-${formation.replace(/-/g, "")}`,
    name: `Alineación · en el campo ${formation}`,
    description: `Los once titulares sobre el campo, con la formación ${formation}. El orden de la lista del equipo manda: portero, defensas, medios y delanteros.`,
    elements,
    motions: { in: { durationMs: 1600, tracks }, out: { durationMs: 450, tracks: allOut(all, 450) }, loop: null, events: {} },
    params: [TEAM],
  });
}

export const LINEUP_GALLERY = [
  listBoard({ galleryId: "alineacion-lista", name: "Alineación · lista de titulares", description: "Los once titulares en una columna, con número y nombre.", count: 11, columns: 1, title: "" }),
  listBoard({ galleryId: "alineacion-plantel", name: "Alineación · plantel completo", description: "Los primeros 16 jugadores del equipo en dos columnas.", count: 16, columns: 2, title: "" }),
  pitchBoard("4-4-2"),
  pitchBoard("4-3-3"),
];
