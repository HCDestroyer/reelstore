import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.js";
import { parseAnimationDoc } from "../src/animation-model.js";
import { GALLERY } from "../src/animation-gallery.js";

const STATIC = "static-admin-token";
let dir, app, base, root;

const bearer = (token) => ({ Authorization: `Bearer ${token}` });
const api = async (token, path, method = "GET", body) => {
  const res = await fetch(`${base}/api/admin/${path}`, { method, headers: { ...bearer(token), ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: res.status === 204 ? null : await res.json().catch(() => null) };
};
const login = async (username, password) => (await (await fetch(`${base}/api/admin/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password }) })).json()).token;
const newUser = async (username) => {
  const created = await api(root, "users", "POST", { username, name: username, role: "user", password: `password-${username}` });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  return { id: created.body.id, token: await login(username, `password-${username}`) };
};
const getJson = async (path) => {
  const res = await fetch(`${base}${path}`);
  return { status: res.status, body: await res.json().catch(() => null) };
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "reelstore-anim-"));
  app = await createApp({ dataDir: dir, adminToken: STATIC, adminUser: "root", adminPassword: "root password", playerToken: "player" });
  const { port } = await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${port}`;
  root = await login("root", "root password");
});
afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const simple = (extra = {}) => ({
  name: "Mi etiqueta",
  category: "logo",
  elements: [{ id: "a", type: "box", x: 0, y: 0, w: 100, h: 100, bg: "#ff0000" }, { id: "t", type: "text", x: 0, y: 0, w: 100, h: 100, text: "{{p.texto}}" }],
  motions: { in: { durationMs: 500, tracks: [{ el: "a", prop: "opacity", keys: [{ t: 0, v: 0 }, { t: 500, v: 1 }] }] }, events: { gol: { durationMs: 300, tracks: [{ el: "t", prop: "scale", keys: [{ t: 0, v: 1 }, { t: 150, v: 1.4 }, { t: 300, v: 1 }] }] } } },
  rules: [{ var: "local.goles", when: "increase", event: "gol" }],
  params: [{ id: "texto", label: "Texto", type: "text", default: "HOLA" }],
  controls: [{ id: "c1", label: "Gol", kind: "add", var: "local.goles", delta: 1 }, { id: "c2", label: "Animar", kind: "event", event: "gol" }],
  ...extra,
});

test("every animation of the gallery is valid and stays valid after a round trip", () => {
  assert.ok(GALLERY.length >= 20, "the gallery has the scoreboards and the match events");
  const ids = new Set();
  for (const g of GALLERY) {
    assert.ok(!ids.has(g.galleryId), "unique gallery ids");
    ids.add(g.galleryId);
    const once = parseAnimationDoc(g);
    assert.deepEqual(parseAnimationDoc(once), once, g.galleryId);
  }
});

test("a fill can come from a colour parameter, and only from one", () => {
  const ok = parseAnimationDoc(simple({ params: [{ id: "texto", label: "T", type: "text", default: "x" }, { id: "c", label: "C", type: "color", default: "#112233" }], elements: [{ id: "a", type: "box", x: 0, y: 0, w: 10, h: 10, bg: "#ff0000", bgParam: "c" }], motions: { events: {} }, rules: [], controls: [] }));
  assert.equal(ok.elements[0].bgParam, "c");
});

test("the gallery is readable by any user, and 'use' copies it into their own list", async () => {
  const ana = await newUser("ana");
  const gallery = await api(ana.token, "animations/gallery");
  assert.equal(gallery.status, 200);
  assert.ok(gallery.body.length >= 20);
  const made = await api(ana.token, "animations", "POST", { galleryId: "marcador-barra", name: "Mi marcador" });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(made.body.name, "Mi marcador");
  assert.equal(made.body.ownerId, ana.id);
  assert.equal(made.body.canManage, true);
  assert.equal((await api(ana.token, "animations", "POST", { galleryId: "nope" })).status, 404);
  assert.equal((await api(ana.token, "animations")).body.length, 1);
});

test("create, read, change, copy and delete an animation", async () => {
  const made = await api(root, "animations", "POST", simple());
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const id = made.body.id;
  assert.equal((await api(root, `animations/${id}`)).body.params[0].default, "HOLA");
  const changed = await api(root, `animations/${id}`, "PUT", simple({ name: "Otro nombre" }));
  assert.equal(changed.status, 200);
  assert.equal(changed.body.rev, 2, "the revision goes up");
  const copy = await api(root, `animations/${id}/duplicate`, "POST");
  assert.equal(copy.status, 201);
  assert.match(copy.body.name, /copia/);
  assert.notEqual(copy.body.id, id);
  assert.equal((await api(root, `animations/${id}`, "DELETE")).status, 204);
  assert.equal((await api(root, `animations/${id}`)).status, 404);
});

test("what is stored is validated: limits, unknown tracks, rules and controls that point at nothing, hostile names", async () => {
  const bad = async (mut, pattern) => {
    const r = await api(root, "animations", "POST", mut(simple()));
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.match(r.body.error, pattern);
  };
  await bad((a) => ({ ...a, name: "" }), /name/);
  await bad((a) => ({ ...a, category: "x" }), /category/);
  await bad((a) => ({ ...a, weight: "huge" }), /weight/);
  await bad((a) => ({ ...a, elements: [...a.elements, { ...a.elements[0] }] }), /repeated/);
  await bad((a) => { a.elements[0].type = "iframe"; return a; }, /type/);
  await bad((a) => { a.elements[0].bg = "red"; return a; }, /colour/);
  await bad((a) => { a.elements = new Array(41).fill(0).map((_, i) => ({ id: `e${i}`, type: "box", x: 0, y: 0, w: 1, h: 1 })); return a; }, /elements/);
  await bad((a) => { a.motions.in.tracks[0].el = "ghost"; return a; }, /does not exist/);
  await bad((a) => { a.motions.in.tracks[0].prop = "background"; return a; }, /property/);
  await bad((a) => { a.motions.events.__proto__ = a.motions.events.gol; return { ...a, motions: { ...a.motions, events: JSON.parse('{"__proto__": {"durationMs": 1, "tracks": []}}') } }; }, /event name/);
  await bad((a) => { a.rules[0].event = "nope"; return a; }, /events/);
  await bad((a) => { a.rules[0].var = "a b"; return a; }, /var/);
  await bad((a) => { a.controls[0].var = "constructor"; return a; }, /var/);
  await bad((a) => { a.controls[1].event = "nope"; return a; }, /events/);
  await bad((a) => { a.controls[0].kind = "run"; return a; }, /kind/);
  await bad((a) => { a.elements[0].bgParam = "texto"; return a; }, /colour parameters/);
  await bad((a) => { a.elements[0].bgParam = "nope"; return a; }, /colour parameters/);
  await bad((a) => { a.params[0].default = "x".repeat(101); return a; }, /default/);
  await bad((a) => { a.params[0].type = "file"; return a; }, /type/);
  await bad((a) => { a.elements[1].text = "x".repeat(201); return a; }, /text/);
});

test("another user cannot see, change, delete or copy an animation that is not shared with them; a group can", async () => {
  const ana = await newUser("ana");
  const bob = await newUser("bob");
  const mine = (await api(ana.token, "animations", "POST", simple())).body;
  assert.deepEqual((await api(bob.token, "animations")).body, [], "not in the list");
  for (const [method, path, body] of [["GET", `animations/${mine.id}`], ["PUT", `animations/${mine.id}`, simple()], ["DELETE", `animations/${mine.id}`], ["POST", `animations/${mine.id}/duplicate`]]) {
    assert.equal((await api(bob.token, path, method, body)).status, 404, `${method} ${path}`);
  }
  assert.equal((await api(root, `animations/${mine.id}`)).status, 200, "an administrator sees everything");

  const group = (await api(root, "groups", "POST", { name: "Tienda", memberIds: [ana.id, bob.id] })).body;
  assert.equal((await api(ana.token, `animations/${mine.id}`, "PUT", simple({ groupIds: [group.id] }))).status, 200);
  assert.equal((await api(bob.token, `animations/${mine.id}`)).status, 200, "shared with the group");
  assert.equal((await api(bob.token, `animations/${mine.id}`, "DELETE")).status, 403, "a member cannot delete it");
  assert.equal((await api(bob.token, `animations/${mine.id}`, "PUT", simple({ groupIds: [] }))).status, 403, "a member cannot un-share it");
  assert.equal((await api(bob.token, `animations/${mine.id}`, "PUT", simple({ groupIds: [group.id], name: "Editada por Bob" }))).status, 200, "a member may edit it");
  assert.equal((await api(bob.token, `animations/${mine.id}/duplicate`, "POST")).body.ownerId, bob.id, "a copy belongs to who copies it");
});

const overlayWith = (animationId, params) => ({
  name: "Partido",
  layers: [{ id: "L", name: "L", format: "custom", zones: [{ id: "z", role: "animation", x: 5, y: 5, w: 40, h: 20, content: { type: "animation", animationId, params } }], slides: [{ id: "s", durationMs: 5000, contents: {} }], timing: { mode: "always", delayMs: 0, everyMs: 60000, gapMs: 0 } }],
});

test("an animation in an overlay zone: the output state carries its design and parameters (defaults filled in), nothing private", async () => {
  const a = (await api(root, "animations", "POST", simple())).body;
  const o = await api(root, "overlays", "POST", overlayWith(a.id, { texto: "GOL", nope: "ignored" }));
  assert.equal(o.status, 201, JSON.stringify(o.body));
  assert.deepEqual(o.body.layers[0].zones[0].content.params, { texto: "GOL" }, "unknown parameters are dropped");
  const out = (await getJson(`/o/${o.body.outKey}/state`)).body;
  const content = out.layers[0].slides[0].contents.z;
  assert.equal(content.type, "animation");
  assert.deepEqual(content.params, { "p.texto": "GOL" });
  assert.equal(content.elements.length, 2);
  assert.ok(content.motions.events.gol);
  assert.equal(JSON.stringify(out).includes(root), false);
  assert.equal(content.ownerId, undefined, "no owner in the output");
  // changing the animation redraws the overlay
  const rev = out.rev;
  await api(root, `animations/${a.id}`, "PUT", simple({ name: "Otro" }));
  assert.ok((await getJson(`/o/${o.body.outKey}/state`)).body.rev > rev, "the overlay revision goes up when its animation changes");
  // an unset parameter takes the default
  const o2 = await api(root, "overlays", "POST", overlayWith(a.id, {}));
  assert.deepEqual((await getJson(`/o/${o2.body.outKey}/state`)).body.layers[0].slides[0].contents.z.params, { "p.texto": "HOLA" });
});

test("an overlay can only use animations its editor can see, and deleting an animation empties the zones that used it", async () => {
  const ana = await newUser("ana");
  const bob = await newUser("bob");
  const secret = (await api(ana.token, "animations", "POST", simple())).body;
  const refused = await api(bob.token, "overlays", "POST", overlayWith(secret.id, {}));
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /animation/);
  const o = await api(ana.token, "overlays", "POST", overlayWith(secret.id, {}));
  assert.equal(o.status, 201);
  // a copy of the overlay by someone who cannot see the animation drops it instead of keeping a window onto it
  const group = (await api(root, "groups", "POST", { name: "G", memberIds: [ana.id, bob.id] })).body;
  await api(ana.token, `overlays/${o.body.id}`, "PUT", { ...overlayWith(secret.id, {}), groupIds: [group.id] });
  const copy = await api(bob.token, `overlays/${o.body.id}/duplicate`, "POST", {});
  assert.equal(copy.status, 201, JSON.stringify(copy.body));
  assert.equal(copy.body.layers[0].zones[0].content, null);
  assert.equal(copy.body.droppedContent, 1);
  // deleting
  assert.equal((await api(ana.token, `animations/${secret.id}`, "DELETE")).status, 204);
  assert.equal((await api(ana.token, `overlays/${o.body.id}`)).body.layers[0].zones[0].content, null);
});

const upload = async (token, name) => {
  const res = await fetch(`${base}/api/admin/media?name=${name}`, { method: "PUT", headers: bearer(token), body: Buffer.from(`data-${name}-${Math.random()}`) });
  return res.json();
};
const withPicture = (extra = {}) => simple({
  elements: [{ id: "pic", type: "image", x: 0, y: 0, w: 30, h: 100, imageParam: "foto" }, { id: "t", type: "text", x: 30, y: 0, w: 70, h: 100, text: "{{p.texto}}" }],
  motions: { events: {} },
  rules: [],
  controls: [],
  params: [{ id: "texto", label: "Texto", type: "text", default: "HOLA" }, { id: "foto", label: "Foto", type: "image", default: null }],
  ...extra,
});

test("an image parameter: the design never names a picture, the person picks one from the library", async () => {
  const bad = async (mut, pattern) => {
    const r = await api(root, "animations", "POST", mut(withPicture()));
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.match(r.body.error, pattern);
  };
  await bad((a) => { a.params[1].default = "m1"; return a; }, /default/);
  await bad((a) => { a.elements[0].imageParam = "texto"; return a; }, /image parameters/);
  await bad((a) => { delete a.elements[0].imageParam; return a; }, /imageParam/);
  assert.equal((await api(root, "animations", "POST", withPicture())).status, 201);
});

test("a picture chosen for an animation reaches the output page through the overlay's link, and only for pictures the editor can use", async () => {
  const ana = await newUser("ana");
  const bob = await newUser("bob");
  const secret = await upload(ana.token, "secreta.png");
  const open = await upload(root, "abierta.png");
  const clip = await upload(root, "clip.mp4");
  const a = (await api(root, "animations", "POST", withPicture())).body;
  const body = (photo) => ({ name: "P", layers: [{ id: "L", name: "L", format: "custom", zones: [{ id: "z", role: "animation", x: 5, y: 5, w: 40, h: 20, content: { type: "animation", animationId: a.id, params: { foto: photo } } }], slides: [{ id: "s", durationMs: 5000, contents: {} }], timing: { mode: "always", delayMs: 0, everyMs: 60000, gapMs: 0 } }] });
  assert.equal((await api(root, "overlays", "POST", body("nope"))).status, 400, "an unknown picture");
  assert.equal((await api(root, "overlays", "POST", body(clip.id))).status, 400, "a video is not a picture");
  // bob cannot see ana's picture; the animation is shared with nobody, so he cannot even use it
  const shared = (await api(root, "groups", "POST", { name: "G", memberIds: [ana.id, bob.id] })).body;
  await api(root, `animations/${a.id}`, "PUT", withPicture({ groupIds: [shared.id] }));
  assert.equal((await api(bob.token, "overlays", "POST", body(secret.id))).status, 400, "a picture of someone else that is not shared");
  const o = await api(root, "overlays", "POST", body(open.id));
  assert.equal(o.status, 201, JSON.stringify(o.body));
  const out = (await getJson(`/o/${o.body.outKey}/state`)).body;
  const content = out.layers[0].slides[0].contents.z;
  const url = content.images["p.foto"];
  assert.match(url, /^\/media\/.+\?ov=/, "the picture is served with the overlay's link");
  assert.equal(content.params["p.foto"], undefined, "no media id in the texts' variables");
  assert.equal((await fetch(`${base}${url}`)).status, 200, "the link serves it");
  assert.equal((await fetch(`${base}/media/${secret.id}.png?ov=${o.body.outKey}`)).status, 404, "but not other files");
  // the copier who cannot see the picture gets the overlay without it
  await api(root, `overlays/${o.body.id}`, "PUT", { ...body(open.id), groupIds: [shared.id] });
  const copy = await api(bob.token, `overlays/${o.body.id}/duplicate`, "POST", {});
  assert.equal(copy.status, 201, JSON.stringify(copy.body));
  assert.deepEqual(copy.body.layers[0].zones[0].content.params, {}, "the picture was taken out of the copy's settings");
  assert.equal(copy.body.droppedContent, 1);
});

test("a +1 on a variable nobody has touched starts from the value the design shows, so the screen and the button agree", async () => {
  const a = (await api(root, "animations", "POST", { galleryId: "marcador-baloncesto" })).body;
  const o = await api(root, "overlays", "POST", overlayWith(a.id, {}));
  const cmd = (body) => fetch(`${base}/c/${o.body.ctlKey}/cmd`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  assert.equal((await cmd({ cmd: "var", name: "periodo", delta: 1 })).status, 200);
  assert.equal((await getJson(`/o/${o.body.outKey}/state`)).body.vars.periodo, 2, "the quarter shown as 1 goes to 2");
  assert.equal((await cmd({ cmd: "var", name: "otra.cosa", delta: 1 })).status, 200);
  assert.equal((await getJson(`/o/${o.body.outKey}/state`)).body.vars["otra.cosa"], 1, "an undeclared variable starts from 0");
});

test("set controls: a fixed text or number, validated", () => {
  const base = simple({ controls: [{ id: "s", label: "Aviso", kind: "set", var: "aviso", value: "FALTA" }, { id: "n", label: "Cero", kind: "set", var: "x", value: 0 }] });
  assert.equal(parseAnimationDoc(base).controls.length, 2);
  for (const bad of [{ value: { a: 1 } }, { value: "x".repeat(101) }, { value: Infinity }, { var: "a b" }]) {
    assert.throws(() => parseAnimationDoc(simple({ controls: [{ id: "s", label: "Aviso", kind: "set", var: "aviso", value: "x", ...bad }] })), /value|var/);
  }
});

test("a bar that fills with a variable or a clock: one source, a range, only on a box", () => {
  const el = (extra) => ({ id: "b", type: "box", x: 0, y: 0, w: 50, h: 10, ...extra });
  const ok = parseAnimationDoc(simple({ elements: [el({ fill: { var: "local.posesion", min: 0, max: 100 } })], motions: { events: {} }, rules: [], controls: [], params: [] }));
  assert.deepEqual(ok.elements[0].fill, { var: "local.posesion", min: 0, max: 100 });
  const clock = parseAnimationDoc(simple({ elements: [el({ fill: { clock: "reloj", max: 5400 } })], motions: { events: {} }, rules: [], controls: [], params: [] }));
  assert.deepEqual(clock.elements[0].fill, { clock: "reloj", min: 0, max: 5400 });
  for (const fill of [{ var: "a", clock: "b" }, {}, { var: "a", min: 5, max: 5 }, { var: "__proto__" }, { var: "a b" }]) {
    assert.throws(() => parseAnimationDoc(simple({ elements: [el({ fill })], motions: { events: {} }, rules: [], controls: [], params: [] })), /fill|name|a-z|letters/i, JSON.stringify(fill));
  }
  assert.throws(() => parseAnimationDoc(simple({ elements: [{ id: "t", type: "text", x: 0, y: 0, w: 5, h: 5, text: "x", fill: { var: "a" } }], motions: { events: {} }, rules: [], controls: [], params: [] })), /only for a box/);
});

test("box looks: a gradient, a slant and a cut shape, each validated", () => {
  const el = (extra) => ({ id: "b", type: "box", x: 0, y: 0, w: 50, h: 10, bg: "#112233", ...extra });
  const doc = (e) => simple({ elements: [e], motions: { events: {} }, rules: [], controls: [], params: [] });
  const ok = parseAnimationDoc(doc(el({ gradient: { to: "#445566", angle: 90 }, skew: -10, clip: "arrowR" })));
  assert.deepEqual(ok.elements[0].gradient, { to: "#445566", angle: 90 });
  assert.equal(ok.elements[0].skew, -10);
  assert.equal(ok.elements[0].clip, "arrowR");
  assert.equal(parseAnimationDoc(doc(el({ clip: "none" }))).elements[0].clip, undefined, "none is the same as nothing");
  for (const bad of [{ clip: "star" }, { clip: "polygon(0 0)" }, { skew: 90 }, { gradient: { to: "red" } }, { gradient: {} }, { bg: null, gradient: { to: "#445566" } }]) {
    assert.throws(() => parseAnimationDoc(doc(el(bad))), /clip|skew|gradient|colour|fill/i, JSON.stringify(bad));
  }
  assert.throws(() => parseAnimationDoc(doc({ id: "t", type: "text", x: 0, y: 0, w: 5, h: 5, text: "x", bg: "#112233", gradient: { to: "#445566" } })), /gradient/);
});

test("an animation zone may be zoomed (0.1 to 5) and other zones never carry a zoom", async () => {
  const a = (await api(root, "animations", "POST", { galleryId: "marcador-barra" })).body;
  const layer = (zoom, role = "animation") => ({ id: "L", name: "L", format: "custom", zones: [{ id: "z", role, x: 5, y: 5, w: 50, h: 14, ...(role === "animation" ? { content: { type: "animation", animationId: a.id, params: {} } } : { bg: "#112233" }), ...(zoom === undefined ? {} : { zoom }) }], slides: [{ id: "s", durationMs: 5000, contents: {} }], timing: { mode: "manual", delayMs: 0, everyMs: 60000, gapMs: 0 }, transition: { in: { type: "none", durationMs: 0 }, out: { type: "none", durationMs: 0 } } });
  const make = (l) => api(root, "overlays", "POST", { name: "Z", layers: [l] });
  assert.equal((await make(layer(undefined))).body.layers[0].zones[0].zoom, 1);
  assert.equal((await make(layer(2.5))).body.layers[0].zones[0].zoom, 2.5);
  assert.equal((await make(layer(0.01))).status, 400);
  assert.equal((await make(layer(9))).status, 400);
  assert.equal((await make(layer(2, "box"))).body.layers[0].zones[0].zoom, undefined);
});
