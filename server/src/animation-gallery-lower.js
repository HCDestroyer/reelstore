/**
 * Lower thirds for the gallery: names, titles, headlines, and the ones for big events (fashion, runway, exhibitions, concerts, ceremonies, public activities).
 * Text only for now: the designs that need a photo or a logo (round photo, channel logo, big guest portrait, song cover, sponsor logos) wait for image
 * parameters. A text's size is a percent of the height of the zone it is drawn in. Shapes follow general conventions, no brand is copied.
 */
const el = (id, type, x, y, w, h, extra = {}) => ({ id, type, x, y, w, h, bg: null, radius: 0, opacity: 1, ...extra });
const box = (id, x, y, w, h, bg, extra = {}) => el(id, "box", x, y, w, h, { bg, ...extra });
const text = (id, x, y, w, h, t, size, style = {}, extra = {}) => el(id, "text", x, y, w, h, { text: t, style: { color: "#ffffff", size, weight: "bold", align: "left", font: "sans", ...style }, ...extra });
const key = (t, v, ease) => (ease ? { t, v, ease } : { t, v });
const track = (elId, prop, ...keys) => ({ el: elId, prop, keys });
const fadeIn = (ids, from, to) => ids.map((id) => track(id, "opacity", key(0, 0), key(from, 0), key(to, 1)));
const fadeOut = (ids, ms) => ids.map((id) => track(id, "opacity", key(0, 1), key(ms, 0)));

const TWO = [{ id: "nombre", label: "Nombre", type: "text", default: "María Gómez" }, { id: "cargo", label: "Cargo o segunda línea", type: "text", default: "Presentadora" }, { id: "color", label: "Color", type: "color", default: "#5b4bf0" }];
const withColor = (e) => ({ ...e, bgParam: "color" });

function third({ galleryId, name, description, category = "tercio", elements, enter, leave, params = TWO, loop = null, aspect = "wide" }) {
  return { galleryId, name, description, category, weight: "light", aspect, elements, motions: { in: enter, out: leave, loop, events: {} }, rules: [], vars: {}, clocks: [], params, controls: [] };
}

const sweepIn = (bar, ids, ms = 650, from = -110) => ({ durationMs: ms, tracks: [track(bar, "x", key(0, from, "out"), key(ms, 0)), ...fadeIn(ids, Math.round(ms * 0.4), ms)] });
const sweepOut = (bar, ids, ms = 450, to = -110) => ({ durationMs: ms, tracks: [track(bar, "x", key(0, 0, "in"), key(ms, to)), ...fadeOut(ids, Math.round(ms * 0.5))] });
const growIn = (line, ids, ms = 600) => ({ durationMs: ms, tracks: [track(line, "scaleX", key(0, 0, "out"), key(ms, 1)), ...fadeIn(ids, 200, ms)] });
const plainOut = (ids, ms = 400) => ({ durationMs: ms, tracks: fadeOut(ids, ms) });

const THIRDS = [
  third({ galleryId: "tercio-linea", name: "Tercio · línea fina", description: "Solo texto con una línea. Lo más ligero.",
    elements: [box("rule", 0, 0, 40, 5, "#ffd666", { bgParam: "color" }), text("name", 0, 12, 100, 48, "{{p.nombre}}", 40), text("role", 0, 62, 100, 34, "{{p.cargo}}", 24, { weight: "normal", color: "#e5e1ff" })],
    enter: growIn("rule", ["name", "role"]), leave: plainOut(["rule", "name", "role"]) }),
  third({ galleryId: "tercio-banda", name: "Tercio · banda completa", description: "De borde a borde, con una marca de color a la izquierda.",
    elements: [box("bg", 0, 0, 100, 100, "#14142b", { opacity: 0.92 }), withColor(box("mark", 0, 0, 2.5, 100, "#5b4bf0")), text("name", 5, 10, 70, 50, "{{p.nombre}}", 40), text("role", 5, 60, 70, 32, "{{p.cargo}}", 24, { weight: "normal", color: "#cfcce8" })],
    enter: { durationMs: 600, tracks: [track("bg", "y", key(0, 120, "out"), key(600, 0)), ...fadeIn(["mark", "name", "role"], 250, 600)] }, leave: { durationMs: 450, tracks: [track("bg", "y", key(0, 0, "in"), key(450, 120)), ...fadeOut(["mark", "name", "role"], 200)] } }),
  third({ galleryId: "tercio-etiqueta", name: "Tercio · etiqueta flotante", description: "Una etiqueta pequeña con el nombre. Entra con rebote.",
    elements: [box("tag", 0, 0, 100, 100, "#ffffff", { radius: 50 }), text("name", 0, 8, 100, 84, "{{p.nombre}}", 46, { align: "center", color: "#111111" })],
    enter: { durationMs: 600, tracks: [track("tag", "scale", key(0, 0.3, "back"), key(600, 1)), ...fadeIn(["tag", "name"], 80, 300)] }, leave: { durationMs: 300, tracks: [track("tag", "scale", key(0, 1, "in"), key(300, 0.3)), ...fadeOut(["tag", "name"], 300)] },
    params: [TWO[0]] }),
  third({ galleryId: "tercio-doscolores", name: "Tercio · dos colores", description: "Nombre y cargo en cajas de colores distintos.",
    elements: [withColor(box("a", 0, 0, 70, 52, "#ec4899")), text("name", 3, 4, 64, 44, "{{p.nombre}}", 40, {}), box("b", 8, 52, 62, 44, "#111111"), text("role", 11, 56, 56, 36, "{{p.cargo}}", 28, { weight: "normal" })],
    enter: { durationMs: 650, tracks: [track("a", "x", key(0, -110, "out"), key(500, 0)), track("b", "x", key(0, -110), key(150, -110, "out"), key(650, 0)), ...fadeIn(["name"], 250, 600), ...fadeIn(["role"], 400, 650)] },
    leave: { durationMs: 450, tracks: [track("b", "x", key(0, 0, "in"), key(300, -110)), track("a", "x", key(0, 0), key(100, 0, "in"), key(450, -110)), ...fadeOut(["name", "role"], 200)] } }),
  third({ galleryId: "tercio-cristal", name: "Tercio · cristal", description: "Fondo translúcido sobre la imagen.",
    elements: [box("glass", 0, 0, 100, 100, "#ffffff", { radius: 18, opacity: 0.22 }), text("name", 6, 10, 88, 50, "{{p.nombre}}", 40), text("role", 6, 60, 88, 32, "{{p.cargo}}", 24, { weight: "normal" })],
    enter: { durationMs: 700, tracks: [track("glass", "scale", key(0, 0.94, "out"), key(700, 1)), ...fadeIn(["glass", "name", "role"], 100, 700)] }, leave: plainOut(["glass", "name", "role"], 450) }),
  third({ galleryId: "tercio-ultimahora", name: "Tercio · última hora", description: "Etiqueta roja y titular.", category: "tercio",
    elements: [box("bg", 0, 0, 100, 100, "#14142b", { opacity: 0.94 }), box("tag", 0, 0, 22, 100, "#e11d48"), text("label", 0, 25, 22, 50, "ÚLTIMA HORA", 20, { align: "center" }), text("head", 25, 10, 72, 80, "{{p.nombre}}", 30, { weight: "bold" })],
    enter: { durationMs: 650, tracks: [track("bg", "scaleX", key(0, 0, "out"), key(450, 1)), track("tag", "x", key(0, -100, "out"), key(450, 0)), ...fadeIn(["label"], 300, 500), ...fadeIn(["head"], 400, 650)] }, leave: plainOut(["bg", "tag", "label", "head"], 400),
    params: [{ id: "nombre", label: "Titular", type: "text", default: "Abren la nueva sede en el centro de la ciudad" }] }),
  third({ galleryId: "tercio-cita", name: "Tercio · cita", description: "Una frase entre comillas con su autor.",
    elements: [box("bg", 0, 0, 100, 100, "#14142b", { radius: 8, opacity: 0.9 }), text("q", 2, 0, 8, 70, "“", 100, { color: "#ffd666" }), text("quote", 10, 12, 86, 50, "{{p.nombre}}", 30, { weight: "normal" }), text("by", 10, 66, 86, 28, "— {{p.cargo}}", 20, { color: "#cfcce8" })],
    enter: { durationMs: 650, tracks: [track("bg", "scale", key(0, 0.96, "out"), key(650, 1)), ...fadeIn(["bg", "q", "quote", "by"], 100, 650)] }, leave: plainOut(["bg", "q", "quote", "by"], 450),
    params: [{ id: "nombre", label: "Frase", type: "text", default: "Lo importante es empezar." }, { id: "cargo", label: "Autor", type: "text", default: "María Gómez" }] }),
  third({ galleryId: "tercio-enlinea", name: "Tercio · en vivo y lugar", description: "Etiqueta de directo y la ubicación, arriba.",
    elements: [box("live", 0, 0, 34, 46, "#e11d48", { radius: 14 }), text("lt", 0, 4, 34, 38, "● EN VIVO", 30, { align: "center" }), box("place", 0, 52, 100, 46, "#14142b", { radius: 14, opacity: 0.92 }), text("pt", 4, 56, 92, 38, "{{p.nombre}}", 30)],
    enter: { durationMs: 550, tracks: [track("live", "scale", key(0, 0.5, "back"), key(400, 1)), track("place", "x", key(0, -40), key(100, -40, "out"), key(550, 0)), ...fadeIn(["live", "lt", "place", "pt"], 100, 400)] }, leave: plainOut(["live", "lt", "place", "pt"], 350),
    loop: { durationMs: 1600, tracks: [track("lt", "opacity", key(0, 1), key(800, 0.45), key(1600, 1))] }, params: [{ id: "nombre", label: "Lugar", type: "text", default: "Guatemala · Zona 10" }] }),
  third({ galleryId: "tercio-patrocinio", name: "Tercio · con el apoyo de", description: "«Con el apoyo de» y el nombre del patrocinador.",
    elements: [box("bg", 0, 0, 100, 100, "#ffffff", { radius: 12, opacity: 0.94 }), text("pre", 5, 10, 90, 28, "Con el apoyo de", 20, { weight: "normal", color: "#555555" }), text("name", 5, 40, 90, 52, "{{p.nombre}}", 44, { color: "#111111" })],
    enter: { durationMs: 600, tracks: [track("bg", "x", key(0, -110, "out"), key(600, 0)), ...fadeIn(["pre", "name"], 250, 600)] }, leave: { durationMs: 450, tracks: [track("bg", "x", key(0, 0, "in"), key(450, -110)), ...fadeOut(["pre", "name"], 200)] },
    params: [{ id: "nombre", label: "Patrocinador", type: "text", default: "ACME" }], loop: { durationMs: 3000, tracks: [track("bg", "scale", key(0, 1, "inout"), key(1500, 1.02, "inout"), key(3000, 1))] } }),
  // ---- big events
  third({ galleryId: "evento-moda", name: "Moda · colección y diseñador", description: "Fondo blanco, letra fina y espaciada: colección y diseñador.", category: "evento",
    elements: [box("bg", 0, 0, 100, 100, "#ffffff", { opacity: 0.95 }), text("kicker", 5, 8, 90, 20, "{{p.cargo}}", 14, { color: "#888888", weight: "normal" }), text("brand", 5, 28, 90, 44, "{{p.nombre}}", 36, { color: "#111111", weight: "normal" }), text("designer", 5, 74, 90, 20, "Diseño: {{p.diseno}}", 15, { color: "#555555", weight: "normal" })],
    enter: { durationMs: 800, tracks: [track("bg", "scaleX", key(0, 0, "inout"), key(700, 1)), ...fadeIn(["kicker", "brand", "designer"], 400, 800)] }, leave: plainOut(["bg", "kicker", "brand", "designer"], 450),
    params: [{ id: "nombre", label: "Marca", type: "text", default: "ATELIER NOIR" }, { id: "cargo", label: "Colección", type: "text", default: "COLECCIÓN OTOÑO" }, { id: "diseno", label: "Diseñador", type: "text", default: "Camila Reyes" }] }),
  third({ galleryId: "evento-look", name: "Desfile · número de look", description: "Etiqueta «LOOK» con el número, y el modelo abajo.", category: "evento",
    elements: [box("tag", 0, 0, 22, 56, "#ffffff", { radius: 6 }), text("lk", 0, 4, 22, 20, "LOOK", 16, { align: "center", color: "#111111" }), text("num", 0, 22, 22, 30, "{{p.look}}", 24, { align: "center", color: "#111111" }), box("bar", 0, 62, 100, 38, "#14142b", { opacity: 0.88 }), text("name", 3, 66, 94, 30, "{{p.nombre}}", 24)],
    enter: { durationMs: 650, tracks: [track("tag", "y", key(0, -120, "out"), key(500, 0)), track("bar", "x", key(0, -110, "out"), key(650, 0)), ...fadeIn(["tag", "lk", "num", "bar", "name"], 100, 450)] }, leave: plainOut(["tag", "lk", "num", "bar", "name"], 400),
    params: [{ id: "look", label: "Número de look", type: "number", default: 14 }, { id: "nombre", label: "Modelo y marca", type: "text", default: "Valeria Montes · Atelier Noir" }], aspect: "wide" }),
  third({ galleryId: "evento-obra", name: "Exposición · ficha de obra", description: "Título, artista, técnica, año y sala, como la cédula de un museo.", category: "evento",
    elements: [box("bg", 0, 0, 100, 100, "#faf7f0", { opacity: 0.96 }), box("edge", 0, 0, 1.5, 100, "#b8860b"), text("title", 4, 6, 92, 34, "{{p.nombre}}", 30, { color: "#222222", weight: "bold" }), text("artist", 4, 42, 92, 24, "{{p.cargo}}", 20, { color: "#555555", weight: "normal" }), text("room", 4, 70, 92, 22, "{{p.sala}}", 15, { color: "#8a6d1f" })],
    enter: { durationMs: 700, tracks: [track("bg", "opacity", key(0, 0), key(500, 1)), track("edge", "scaleY", key(0, 0, "out"), key(500, 1)), ...fadeIn(["title", "artist", "room"], 300, 700)] }, leave: plainOut(["bg", "edge", "title", "artist", "room"], 450),
    params: [{ id: "nombre", label: "Título de la obra", type: "text", default: "Noche en el lago" }, { id: "cargo", label: "Artista, técnica y año", type: "text", default: "Elena Soto · óleo sobre tela, 2021" }, { id: "sala", label: "Sala", type: "text", default: "SALA 3 · COLECCIÓN PERMANENTE" }] }),
  third({ galleryId: "evento-artista", name: "Concierto · artista y gira", description: "Nombre grande y la gira, directo sobre la imagen.", category: "evento",
    elements: [withColor(box("mark", 0, 4, 1.5, 92, "#ec4899")), text("artist", 4, 4, 96, 56, "{{p.nombre}}", 46, {}), text("tour", 4, 62, 96, 34, "{{p.cargo}}", 22, { weight: "normal", color: "#ffd1f0" })],
    enter: { durationMs: 750, tracks: [track("mark", "scaleY", key(0, 0, "out"), key(450, 1)), track("artist", "x", key(0, -8, "out"), key(750, 0)), ...fadeIn(["artist", "tour"], 250, 750)] }, leave: plainOut(["mark", "artist", "tour"], 450),
    params: [{ id: "nombre", label: "Artista", type: "text", default: "LOS TRAVESÍAS" }, { id: "cargo", label: "Gira", type: "text", default: "GIRA CIUDAD VIVA · 2026" }, TWO[2]] }),
  third({ galleryId: "evento-inauguracion", name: "Inauguración · autoridad", description: "Dorado sobrio para ceremonias: acto, nombre y lugar.", category: "evento",
    elements: [box("bg", 0, 0, 100, 100, "#14142b", { opacity: 0.93 }), box("gold", 0, 0, 100, 3, "#d4af37"), text("kicker", 4, 10, 92, 18, "{{p.acto}}", 14, { color: "#d4af37", weight: "normal" }), text("name", 4, 30, 92, 36, "{{p.nombre}}", 32, {}), text("place", 4, 68, 92, 26, "{{p.cargo}}", 17, { weight: "normal", color: "#e5e1ff" })],
    enter: { durationMs: 750, tracks: [track("bg", "opacity", key(0, 0), key(400, 1)), track("gold", "scaleX", key(0, 0, "out"), key(700, 1)), ...fadeIn(["kicker", "name", "place"], 350, 750)] }, leave: plainOut(["bg", "gold", "kicker", "name", "place"], 450),
    params: [{ id: "acto", label: "Acto", type: "text", default: "INAUGURACIÓN" }, { id: "nombre", label: "Nombre", type: "text", default: "Alcaldesa Rosa Villatoro" }, { id: "cargo", label: "Cargo o lugar", type: "text", default: "Corte de listón · Parque Central" }] }),
  third({ galleryId: "evento-actividad", name: "Actividad pública · fecha y lugar", description: "Fecha, nombre, lugar, horario y entrada libre.", category: "evento",
    elements: [box("bg", 0, 0, 100, 100, "#ffffff", { radius: 12, opacity: 0.96 }), box("date", 3, 12, 20, 76, "#16a34a", { radius: 12, bgParam: "color" }), text("d", 3, 18, 20, 64, "{{p.fecha}}", 24, { align: "center" }), text("name", 27, 8, 70, 38, "{{p.nombre}}", 32, { color: "#111111" }), text("when", 27, 48, 70, 26, "{{p.cargo}}", 20, { color: "#555555", weight: "normal" }), text("free", 27, 76, 70, 20, "{{p.nota}}", 15, { color: "#16a34a" })],
    enter: { durationMs: 700, tracks: [track("bg", "scale", key(0, 0.9, "back"), key(600, 1)), track("date", "rotate", key(0, -8, "out"), key(700, 0)), ...fadeIn(["bg", "date", "d", "name", "when", "free"], 100, 600)] }, leave: plainOut(["bg", "date", "d", "name", "when", "free"], 400),
    params: [{ id: "fecha", label: "Fecha", type: "text", default: "12 JUN" }, { id: "nombre", label: "Actividad", type: "text", default: "Feria de la comunidad" }, { id: "cargo", label: "Lugar y horario", type: "text", default: "Plaza Mayor · 10:00 a 18:00" }, { id: "nota", label: "Nota", type: "text", default: "ENTRADA LIBRE" }, { id: "color", label: "Color", type: "color", default: "#16a34a" }] }),
  third({ galleryId: "evento-ahoraluego", name: "Programa · ahora y luego", description: "Qué pasa ahora y qué sigue, con la hora.", category: "evento",
    elements: [box("bg", 0, 0, 100, 100, "#14142b", { radius: 10, opacity: 0.92 }), box("n", 3, 10, 18, 36, "#e11d48", { radius: 6 }), text("nl", 3, 10, 18, 36, "AHORA", 20, { align: "center" }), text("nt", 24, 10, 72, 36, "{{p.nombre}}", 28), box("l", 3, 54, 18, 36, "#3b3f55", { radius: 6 }), text("ll", 3, 54, 18, 36, "LUEGO", 20, { align: "center" }), text("lt", 24, 54, 72, 36, "{{p.cargo}}", 24, { weight: "normal", color: "#cfcce8" })],
    enter: { durationMs: 750, tracks: [track("bg", "x", key(0, -110, "out"), key(600, 0)), ...fadeIn(["n", "nl", "nt"], 250, 550), ...fadeIn(["l", "ll", "lt"], 450, 750)] }, leave: plainOut(["bg", "n", "nl", "nt", "l", "ll", "lt"], 400),
    params: [{ id: "nombre", label: "Ahora", type: "text", default: "Desfile de gala" }, { id: "cargo", label: "Luego (con la hora)", type: "text", default: "Concierto · 21:00" }] }),
  third({ galleryId: "evento-premio", name: "Premio · ganador", description: "Marco dorado, categoría y nombre grande.", category: "evento",
    elements: [box("bg", 0, 0, 100, 100, "#0d0d1f", { radius: 6, opacity: 0.94 }), box("frame", 0, 0, 100, 100, "#d4af37", { radius: 6, opacity: 0.0 }), text("cat", 0, 8, 100, 22, "GANADOR · {{p.cargo}}", 15, { align: "center", color: "#d4af37", weight: "normal" }), text("name", 0, 34, 100, 42, "{{p.nombre}}", 40, { align: "center" }), text("sub", 0, 78, 100, 16, "{{p.detalle}}", 15, { align: "center", color: "#cfcce8", weight: "normal" })],
    enter: { durationMs: 900, tracks: [track("bg", "scale", key(0, 0.92, "out"), key(700, 1)), track("frame", "opacity", key(0, 0), key(400, 0.9), key(900, 0.35)), ...fadeIn(["bg", "cat", "name", "sub"], 100, 600)] }, leave: plainOut(["bg", "frame", "cat", "name", "sub"], 450),
    params: [{ id: "nombre", label: "Ganador", type: "text", default: "Atelier Noir" }, { id: "cargo", label: "Categoría", type: "text", default: "MEJOR DISEÑO" }, { id: "detalle", label: "Detalle", type: "text", default: "Camila Reyes" }] }),
  third({ galleryId: "evento-hashtag", name: "Etiqueta de redes del evento", description: "#etiqueta grande con una invitación a compartir.", category: "evento",
    elements: [box("bg", 0, 0, 56, 100, "#7c3aed", { radius: 50, bgParam: "color" }), text("tag", 0, 8, 56, 84, "{{p.nombre}}", 46, { align: "center" }), text("cta", 60, 10, 40, 80, "{{p.cargo}}", 22, { weight: "normal" })],
    enter: { durationMs: 650, tracks: [track("bg", "scale", key(0, 0.4, "back"), key(600, 1)), ...fadeIn(["bg", "tag"], 80, 350), ...fadeIn(["cta"], 350, 650)] }, leave: plainOut(["bg", "tag", "cta"], 350),
    params: [{ id: "nombre", label: "Etiqueta", type: "text", default: "#CiudadViva26" }, { id: "cargo", label: "Invitación", type: "text", default: "Comparte tus fotos y videos" }, { id: "color", label: "Color", type: "color", default: "#7c3aed" }] }),
];

const image = (id, x, y, w, h, param, extra = {}) => el(id, "image", x, y, w, h, { imageParam: param, fit: "cover", ...extra });
const IMG = (id, label) => ({ id, label, type: "image", default: null });

// ---- the ones with a picture: the person chooses it from the library when using the animation
const WITH_PICTURES = [
  third({ galleryId: "tercio-foto", name: "Tercio · con foto redonda", description: "Cápsula con la foto del invitado.",
    elements: [box("pill", 0, 6, 100, 88, "#14142b", { radius: 50, opacity: 0.92 }), box("ring", 2, 12, 14, 76, "#ffffff", { radius: 50, opacity: 0.0 }), image("photo", 2, 12, 14, 76, "foto", { radius: 50 }), text("name", 19, 14, 78, 44, "{{p.nombre}}", 34), text("role", 19, 58, 78, 28, "{{p.cargo}}", 20, { weight: "normal", color: "#cfcce8" })],
    enter: { durationMs: 750, tracks: [track("pill", "scaleX", key(0, 0.15, "out"), key(550, 1)), track("photo", "scale", key(0, 0.2, "back"), key(500, 1)), ...fadeIn(["pill", "photo", "name", "role"], 150, 550)] }, leave: plainOut(["pill", "photo", "name", "role", "ring"], 400),
    params: [...TWO.slice(0, 2), IMG("foto", "Foto")] }),
  third({ galleryId: "tercio-logo", name: "Tercio · con logo del canal", description: "El logo a la izquierda y los datos a la derecha.",
    elements: [box("bg", 0, 0, 100, 100, "#14142b", { radius: 8, opacity: 0.94 }), image("logo", 2, 10, 16, 80, "logo", { fit: "contain" }), box("sep", 19.5, 15, 0.4, 70, "#ffffff", { opacity: 0.35 }), text("name", 22, 10, 76, 50, "{{p.nombre}}", 38), text("role", 22, 60, 76, 30, "{{p.cargo}}", 22, { weight: "normal", color: "#cfcce8" })],
    enter: { durationMs: 700, tracks: [track("bg", "x", key(0, -110, "out"), key(550, 0)), track("logo", "rotate", key(0, -180, "out"), key(700, 0)), ...fadeIn(["bg", "logo", "sep", "name", "role"], 200, 600)] }, leave: { durationMs: 450, tracks: [track("bg", "x", key(0, 0, "in"), key(450, -110)), ...fadeOut(["logo", "sep", "name", "role"], 200)] },
    params: [...TWO.slice(0, 2), IMG("logo", "Logo")] }),
  third({ galleryId: "tercio-invitado", name: "Tercio · invitado grande", description: "Retrato vertical con el nombre y el cargo.",
    elements: [box("frame", 0, 0, 100, 100, "#566180", { radius: 8 }), image("photo", 0, 0, 100, 100, "foto", { radius: 8 }), box("band", 0, 70, 100, 30, "#14142b", { radius: 8, opacity: 0.92, bgParam: "color" }), text("name", 4, 72, 92, 14, "{{p.nombre}}", 10), text("role", 4, 86, 92, 10, "{{p.cargo}}", 7, { weight: "normal" })],
    enter: { durationMs: 700, tracks: [track("frame", "x", key(0, -30, "out"), key(600, 0)), track("band", "y", key(0, 40), key(300, 40, "out"), key(700, 0)), ...fadeIn(["frame", "photo", "band", "name", "role"], 100, 500)] }, leave: plainOut(["frame", "photo", "band", "name", "role"], 400),
    params: [...TWO, IMG("foto", "Retrato")], aspect: "tall" }),
  third({ galleryId: "evento-ponente", name: "Conferencia · ponente", description: "Foto redonda, nombre, cargo y el bloque del programa.", category: "evento",
    elements: [image("photo", 0, 4, 20, 92, "foto", { radius: 50 }), text("name", 23, 6, 75, 34, "{{p.nombre}}", 30, {}), text("role", 23, 42, 75, 24, "{{p.cargo}}", 19, { weight: "normal", color: "#e5e1ff" }), text("slot", 23, 70, 75, 22, "{{p.bloque}}", 15, { color: "#ffd666" })],
    enter: { durationMs: 700, tracks: [track("photo", "scale", key(0, 0.3, "back"), key(500, 1)), track("name", "x", key(0, -6, "out"), key(700, 0)), ...fadeIn(["photo", "name", "role", "slot"], 200, 700)] }, leave: plainOut(["photo", "name", "role", "slot"], 400),
    params: [{ id: "nombre", label: "Ponente", type: "text", default: "Dra. Paula Herrera" }, { id: "cargo", label: "Cargo", type: "text", default: "Directora de innovación" }, { id: "bloque", label: "Bloque", type: "text", default: "CONFERENCIA MAGISTRAL · 11:30" }, IMG("foto", "Foto")] }),
  third({ galleryId: "evento-cancion", name: "Concierto · canción en curso", description: "Portada, título y disco, con una línea de avance.", category: "evento",
    elements: [box("bg", 0, 0, 100, 100, "#14142b", { radius: 10, opacity: 0.9 }), image("cover", 2, 10, 20, 80, "portada", { radius: 8 }), text("song", 25, 12, 72, 42, "{{p.nombre}}", 32), text("album", 25, 54, 72, 26, "{{p.cargo}}", 18, { weight: "normal", color: "#cfcce8" }), box("track", 25, 86, 72, 3, "#ffffff", { opacity: 0.25 }), withColor(box("progress", 25, 86, 72, 3, "#ec4899"))],
    enter: { durationMs: 700, tracks: [track("bg", "y", key(0, 40, "out"), key(600, 0)), ...fadeIn(["bg", "cover", "song", "album", "track", "progress"], 100, 600)] }, leave: plainOut(["bg", "cover", "song", "album", "track", "progress"], 400),
    loop: { durationMs: 20000, tracks: [track("progress", "scaleX", key(0, 0.02), key(20000, 1))] },
    params: [{ id: "nombre", label: "Canción", type: "text", default: "Cielo de papel" }, { id: "cargo", label: "Artista y disco", type: "text", default: "Los Travesías · álbum Mareas" }, { id: "color", label: "Color", type: "color", default: "#ec4899" }, IMG("portada", "Portada")] }),
  third({ galleryId: "evento-aliados", name: "Gracias a los aliados", description: "Tarjeta central con los logos de quienes apoyan el evento.", category: "evento",
    elements: [box("bg", 0, 0, 100, 100, "#ffffff", { radius: 8, opacity: 0.96 }), text("title", 0, 6, 100, 22, "GRACIAS A NUESTROS ALIADOS", 12, { align: "center", color: "#666666", weight: "normal" }), image("a", 4, 34, 28, 58, "logoA", { fit: "contain" }), image("b", 36, 34, 28, 58, "logoB", { fit: "contain" }), image("c", 68, 34, 28, 58, "logoC", { fit: "contain" })],
    enter: { durationMs: 900, tracks: [track("bg", "scale", key(0, 0.94, "out"), key(500, 1)), ...fadeIn(["bg", "title"], 100, 500), ...fadeIn(["a"], 300, 600), ...fadeIn(["b"], 450, 750), ...fadeIn(["c"], 600, 900)] }, leave: plainOut(["bg", "title", "a", "b", "c"], 400),
    params: [IMG("logoA", "Logo 1"), IMG("logoB", "Logo 2"), IMG("logoC", "Logo 3")] }),
];

export const LOWER_GALLERY = [...THIRDS, ...WITH_PICTURES];
