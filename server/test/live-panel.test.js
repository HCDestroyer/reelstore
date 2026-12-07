import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { createApp } from "../src/app.js";

const A = createRequire(import.meta.url)("../src/overlay-anim.cjs");
const STATIC = "static-admin-token";
let dir, app, base, root;

const bearer = (token) => ({ Authorization: `Bearer ${token}` });
const api = async (token, path, method = "GET", body) => {
  const res = await fetch(`${base}/api/admin/${path}`, { method, headers: { ...bearer(token), ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: res.status === 204 ? null : await res.json().catch(() => null) };
};
const login = async (u, p) => (await (await fetch(`${base}/api/admin/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: u, password: p }) })).json()).token;
const newUser = async (username) => {
  const created = await api(root, "users", "POST", { username, name: username, role: "user", password: `password-${username}` });
  assert.equal(created.status, 201);
  return { id: created.body.id, token: await login(username, `password-${username}`) };
};
const upload = async (token, name) => (await fetch(`${base}/api/admin/media?name=${name}`, { method: "PUT", headers: bearer(token), body: Buffer.from(`d-${name}-${Math.random()}`) })).json();
const state = async (path) => (await (await fetch(`${base}${path}`)).json());
const start = async () => {
  app = await createApp({ dataDir: dir, adminToken: STATIC, adminUser: "root", adminPassword: "root password", playerToken: "player" });
  const { port } = await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${port}`;
};
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "reelstore-livepanel-"));
  await start();
  root = await login("root", "root password");
});
afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const team = (name, extra = {}) => ({ name, short: name.slice(0, 3), color: "#112233", color2: "#ffffff", players: [], ...extra });
const board = async (token = root) => (await api(token, "animations", "POST", { galleryId: "marcador-barra" })).body;
const overlayWith = (a, extra = {}) => ({
  name: "Partido",
  layers: [{ id: "L", name: "M", format: "custom", zones: [{ id: "z", role: "animation", x: 5, y: 5, w: 50, h: 14, content: { type: "animation", animationId: a.id, params: { local: "LOCAL" } } }], slides: [{ id: "s", durationMs: 5000, contents: {} }], timing: { mode: "always", delayMs: 0, everyMs: 60000, gapMs: 0 } }],
  ...extra,
});
const cmd = (o, body) => fetch(`${base}/c/${o.ctlKey}/cmd`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const param = (o, params, extra = {}) => cmd(o, { cmd: "param", layerId: "L", zoneId: "z", params, ...extra });
const outParams = async (o) => (await state(`/o/${o.outKey}/state`)).layers[0].slides[0].contents.z.params;

test("the clock: +/- time as it reads now, kept inside 0 and the limit, a running clock keeps running (against a step-by-step simulation)", () => {
  let c = A.freshClock(-1, 30 * 60000, 30 * 60000);
  c = A.clockCommand(c, { cmd: "start" }, 1000);
  const added = A.clockCommand(c, { cmd: "add", ms: -60000 }, 11_000); // 10 s have passed: 29:50 -> 28:50
  assert.equal(A.clockValue(added, 11_000), 30 * 60000 - 10_000 - 60_000);
  assert.equal(added.running, true);
  assert.equal(A.clockValue(added, 21_000), 30 * 60000 - 10_000 - 60_000 - 10_000, "still counting down");
  assert.equal(A.clockValue(A.clockCommand(c, { cmd: "add", ms: 10 * 60000 }, 1000), 1000), 30 * 60000, "never above the limit");
  assert.equal(A.clockValue(A.clockCommand(c, { cmd: "add", ms: -99 * 60000 }, 1000), 1000), 0, "never below zero");
  assert.equal(A.clockCommand(c, { cmd: "add", ms: NaN }, 0), null);
  assert.equal(A.clockCommand(c, { cmd: "add", ms: 1e12 }, 0), null);
  // a random script of start/stop/set/add against a millisecond-by-millisecond oracle
  let seed = 5;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  for (let round = 0; round < 30; round++) {
    const up = rnd() < 0.5, limit = 5000 + Math.floor(rnd() * 3000);
    let clock = A.freshClock(up ? 1 : -1, limit, up ? 0 : limit);
    let value = clock.baseMs, running = false;
    const at = new Map();
    let t = 3;
    for (let i = 0; i < 8; i++) { t += 1 + Math.floor(rnd() * 600); const k = rnd(); at.set(t, k < 0.3 ? { cmd: "start" } : k < 0.5 ? { cmd: "stop" } : k < 0.75 ? { cmd: "add", ms: Math.floor((rnd() - 0.5) * 4000) } : { cmd: "set", ms: Math.floor(rnd() * limit) }); }
    for (let ms = 0; ms <= t + 800; ms++) {
      const c2 = at.get(ms);
      if (c2) {
        clock = A.clockCommand(clock, c2, 100000 + ms);
        if (c2.cmd === "start") running = true;
        else if (c2.cmd === "stop") running = false;
        else if (c2.cmd === "add") value = Math.max(0, Math.min(limit, value + c2.ms));
        else value = c2.ms;
      }
      assert.equal(A.clockValue(clock, 100000 + ms), value, `round ${round} ms ${ms}`);
      if (running) value = Math.max(0, Math.min(limit, value + (up ? 1 : -1)));
    }
  }
});

test("live settings: names and colours change on air without touching the design; the output shows them; they survive a restart", async () => {
  const a = await board();
  const o = (await api(root, "overlays", "POST", overlayWith(a))).body;
  assert.equal((await param(o, { local: "TIGRES", acento: "#ff0000" })).status, 200);
  const p = await outParams(o);
  assert.equal(p["p.local"], "TIGRES");
  assert.equal(p["p.acento"], "#ff0000");
  assert.equal((await api(root, `overlays/${o.id}`)).body.layers[0].zones[0].content.params.local, "LOCAL", "the saved design is untouched");
  await app.close();
  await start();
  root = await login("root", "root password");
  assert.equal((await outParams(o))["p.local"], "TIGRES", "kept over a restart");
  assert.equal((await param(o, {}, { reset: true })).status, 200);
  assert.equal((await outParams(o))["p.local"], "LOCAL", "reset brings the design back");
});

test("live settings are validated like the design's: kind, length, unknown parameters, pictures, unknown layers", async () => {
  const a = await board();
  const o = (await api(root, "overlays", "POST", overlayWith(a))).body;
  for (const bad of [{ local: 5 }, { local: "x".repeat(101) }, { acento: "red" }, { local: { a: 1 } }]) assert.equal((await param(o, bad)).status, 400, JSON.stringify(bad));
  assert.equal((await param(o, { nope: "x" })).status, 400, "nothing declared to change");
  assert.equal((await cmd(o, { cmd: "param", layerId: "L", zoneId: "nope", params: { local: "x" } })).status, 400);
  assert.equal((await cmd(o, { cmd: "param", layerId: "nope", zoneId: "z", params: { local: "x" } })).status, 400);
  assert.equal((await cmd(o, { cmd: "param", layerId: "L", zoneId: "z", params: [] })).status, 400);
  assert.equal((await post(`/c/${o.outKey}/cmd`, { cmd: "param", layerId: "L", zoneId: "z", params: { local: "x" } })).status, 404, "the output link cannot change anything");
});
const post = async (path, body) => fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

test("teams in the control: only the short list chosen by the editor, with their crest served through the link; picking one gives name, colours and crest", async () => {
  const crest = await upload(root, "tigres.png");
  const listed = (await api(root, "teams", "POST", team("Tigres FC", { logoMediaId: crest.id, color: "#ff8800" }))).body;
  const hidden = (await api(root, "teams", "POST", team("Secreto FC"))).body;
  const a = await board();
  const o = (await api(root, "overlays", "POST", overlayWith(a, { controlTeams: [listed.id] }))).body;
  const view = await state(`/c/${o.ctlKey}/state`);
  assert.deepEqual(view.teams.map((t) => t.name), ["Tigres FC"], "only the listed team reaches the control");
  assert.equal(JSON.stringify(view).includes("Secreto"), false);
  assert.equal((await fetch(`${base}${view.teams[0].logo}`)).status, 200, "its crest is served through the link");
  assert.equal((await param(o, { localTeam: listed.id })).status, 200);
  const p = await outParams(o);
  assert.equal(p["p.local"], "Tigres FC");
  assert.equal(p["p.local.color"], "#ff8800");
  assert.equal((await param(o, { localTeam: hidden.id })).status, 400, "a team that is not on the short list cannot be picked");
  assert.equal((await param(o, { localTeam: null })).status, 200, "null takes the team away");
  assert.equal((await outParams(o))["p.local"], "LOCAL");
});

test("the short list of teams: an editor can only list teams they can see; a copy keeps only what the copier can see; deleting a team takes it off every list", async () => {
  const ana = await newUser("ana");
  const bob = await newUser("bob");
  const secret = (await api(ana.token, "teams", "POST", team("Secreto FC"))).body;
  const a = (await api(bob.token, "animations", "POST", { galleryId: "marcador-barra" })).body;
  const refused = await api(bob.token, "overlays", "POST", overlayWith(a, { controlTeams: [secret.id] }));
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /controlTeams/);
  const own = (await api(bob.token, "teams", "POST", team("Mi equipo"))).body;
  assert.equal((await api(bob.token, "overlays", "POST", overlayWith(a, { controlTeams: new Array(21).fill(own.id).map((x, i) => (i === 0 ? x : `${x}${i}`)) }))).status, 400, "at most 20");
  const o = (await api(bob.token, "overlays", "POST", overlayWith(a, { controlTeams: [own.id] }))).body;
  const group = (await api(root, "groups", "POST", { name: "G", memberIds: [ana.id, bob.id] })).body;
  await api(bob.token, `overlays/${o.id}`, "PUT", { ...overlayWith(a, { controlTeams: [own.id] }), groupIds: [group.id] });
  const copy = await api(ana.token, `overlays/${o.id}/duplicate`, "POST", {});
  assert.equal(copy.status, 201, JSON.stringify(copy.body));
  assert.deepEqual(copy.body.controlTeams, [], "ana cannot see bob's team, so the copy does not list it");
  await cmd({ ctlKey: o.ctlKey }, { cmd: "param", layerId: "L", zoneId: "z", params: { localTeam: own.id } });
  assert.equal((await api(bob.token, `teams/${own.id}`, "DELETE")).status, 204);
  assert.deepEqual((await api(bob.token, `overlays/${o.id}`)).body.controlTeams, []);
  assert.equal((await outParams({ outKey: o.outKey }))["p.local"], "LOCAL", "the team is gone from the screen too");
});

test("undo: the last 10 changes of variables, clocks and settings come back one by one", async () => {
  const a = await board();
  const o = (await api(root, "overlays", "POST", overlayWith(a))).body;
  await cmd(o, { cmd: "var", name: "local.goles", delta: 1 });
  await cmd(o, { cmd: "var", name: "local.goles", delta: 1 });
  await cmd(o, { cmd: "clock", name: "reloj", action: "start" });
  await param(o, { local: "TIGRES" });
  assert.deepEqual((await state(`/c/${o.ctlKey}/state`)).undo, ["local.goles", "local.goles", "reloj", "ajustes"]);
  const out = () => state(`/o/${o.outKey}/state`);
  assert.equal((await cmd(o, { cmd: "undo" })).status, 200);
  assert.equal((await outParams(o))["p.local"], "LOCAL", "the setting is back");
  await cmd(o, { cmd: "undo" });
  assert.equal((await out()).clocks.reloj, undefined, "the clock never started");
  await cmd(o, { cmd: "undo" });
  assert.equal((await out()).vars["local.goles"], 1);
  await cmd(o, { cmd: "undo" });
  assert.equal((await out()).vars["local.goles"], 0, "back at the design's starting 0");
  assert.equal((await cmd(o, { cmd: "undo" })).status, 400, "nothing left to undo");
  for (let i = 0; i < 15; i++) await cmd(o, { cmd: "var", name: "x", delta: 1 });
  assert.equal((await state(`/c/${o.ctlKey}/state`)).undo.length, 10, "only the last 10 are kept");
  assert.equal((await post(`/c/${o.outKey}/cmd`, { cmd: "undo" })).status, 404);
});

test("'save as default' moves what the control changed into the design, and clears the live layer", async () => {
  const a = await board();
  const o = (await api(root, "overlays", "POST", overlayWith(a))).body;
  assert.equal((await cmd(o, { cmd: "paramsave", layerId: "L", zoneId: "z" })).status, 400, "nothing to save yet");
  await param(o, { local: "TIGRES", acento: "#00ff00" });
  assert.equal((await cmd(o, { cmd: "paramsave", layerId: "L", zoneId: "z" })).status, 200);
  const saved = (await api(root, `overlays/${o.id}`)).body;
  assert.deepEqual(saved.layers[0].zones[0].content.params, { local: "TIGRES", acento: "#00ff00" });
  assert.deepEqual((await state(`/c/${o.ctlKey}/state`)).uses, {}, "the live layer is empty again");
  assert.equal((await outParams(o))["p.local"], "TIGRES");
});

test("the control view carries what a panel needs: the declared settings of each animation and where they are used", async () => {
  const a = await board();
  const o = (await api(root, "overlays", "POST", overlayWith(a))).body;
  const widget = (await state(`/c/${o.ctlKey}/state`)).layers[0].widgets[0];
  assert.deepEqual(widget.params.map((p) => p.id), ["local", "visita", "acento"]);
  assert.deepEqual(widget.uses, ["L:z"]);
  assert.ok(widget.controls.length > 0);
});

test("the clock actions reach the clock through the control: set from a typed time, add minutes", async () => {
  const a = await board();
  const o = (await api(root, "overlays", "POST", overlayWith(a))).body;
  await cmd(o, { cmd: "clock", name: "reloj", action: "config", dir: -1, limitMs: 20 * 60000 });
  await cmd(o, { cmd: "clock", name: "reloj", action: "set", ms: 20 * 60000 });
  await cmd(o, { cmd: "clock", name: "reloj", action: "add", ms: -60000 });
  const c = (await state(`/o/${o.outKey}/state`)).clocks.reloj;
  assert.equal(c.baseMs, 19 * 60000);
  assert.equal(c.limitMs, 20 * 60000);
  assert.equal((await cmd(o, { cmd: "clock", name: "reloj", action: "add", ms: "x" })).status, 400);
});

test("saving from the designer (which does not send them) keeps the order of the control's buttons and the short list of teams", async () => {
  const t = (await api(root, "teams", "POST", team("Tigres FC"))).body;
  const a = await board();
  const body = overlayWith(a, { controlTeams: [t.id] });
  body.layers.push({ ...structuredClone(body.layers[0]), id: "M", name: "Otra" });
  const o = (await api(root, "overlays", "POST", body)).body;
  await cmd(o, { cmd: "pad", kind: "layer", id: "M", move: -1 });
  const before = (await api(root, `overlays/${o.id}`)).body;
  assert.deepEqual(before.controlOrder.layers, ["M", "L"], "the control page moved a button");
  const { controlOrder, controlTeams, ...designerBody } = before;
  const saved = await api(root, `overlays/${o.id}`, "PUT", { name: designerBody.name, canvas: designerBody.canvas, layers: designerBody.layers, scenes: designerBody.scenes });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.controlTeams, [t.id], "the short list stays");
  assert.deepEqual(saved.body.controlOrder, controlOrder, "the order of the buttons stays");
  const cleared = await api(root, `overlays/${o.id}`, "PUT", { name: "Partido", canvas: designerBody.canvas, layers: designerBody.layers, scenes: [], controlTeams: [] });
  assert.deepEqual(cleared.body.controlTeams, [], "but a list sent empty is empty");
});

test("the panel layout of an animation is validated and reaches the control view", async () => {
  const { parseAnimationDoc } = await import("../src/animation-model.js");
  const base = { name: "X", elements: [{ id: "a", type: "box", x: 0, y: 0, w: 10, h: 10, bg: "#ffffff" }], clocks: ["reloj"], controls: [] };
  const ok = parseAnimationDoc({ ...base, panel: { presets: [20, 45], periods: [{ label: "1T", clock: "reloj", dir: "up", limitMin: 45 }] } });
  assert.deepEqual(ok.panel.presets, [20, 45]);
  assert.equal(ok.panel.periods[0].startMin, 0);
  assert.equal(parseAnimationDoc(base).panel, null);
  const kept = parseAnimationDoc({ ...base, panel: { periods: [{ label: "C1", clock: "reloj", dir: "down", limitMin: 12, keepLimit: true, var: "periodo", text: "1" }] } });
  assert.equal(kept.panel.periods[0].keepLimit, true);
  assert.equal(kept.panel.periods[0].text, "1");
  // the two basketball boards and the football ones of the gallery carry their panel
  const { SPORTS_GALLERY } = await import("../src/animation-gallery-sports.js");
  assert.deepEqual(SPORTS_GALLERY.find((g) => g.galleryId === "marcador-baloncesto").panel.presets, [10, 12, 5]);
  assert.equal(SPORTS_GALLERY.find((g) => g.galleryId === "marcador-reloj-tiro").panel.periods.length, 5);
  assert.equal(SPORTS_GALLERY.find((g) => g.galleryId === "marcador-esquina").panel.periods.length, 4);
  for (const bad of [{ presets: [0] }, { presets: [1, 2, 3, 4, 5, 6, 7, 8, 9] }, { periods: [{ label: "x", clock: "nope", dir: "up", limitMin: 5 }] }, { periods: [{ label: "x", clock: "reloj", dir: "sideways", limitMin: 5 }] }, { periods: [{ label: "x", clock: "reloj", dir: "up", limitMin: 5, startMin: 9 }] }, { periods: [{ label: "", clock: "reloj", dir: "up", limitMin: 5 }] }, "x"]) {
    assert.throws(() => parseAnimationDoc({ ...base, panel: bad }), /panel/);
  }
});

test("the scorer's link keeps the score and nothing else", async () => {
  const a = await board();
  const t = (await api(root, "teams", "POST", team("Tigres"))).body;
  const o = (await api(root, "overlays", "POST", overlayWith(a, { controlTeams: [t.id] }))).body;
  assert.match(o.scoreKey, /^os_/);
  assert.notEqual(o.scoreKey, o.ctlKey);
  const send = (key, body, kind = "m") => fetch(`${base}/${kind}/${key}/cmd`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  // allowed: numbers, clocks, events, settings, undo
  for (const body of [{ cmd: "var", name: "local.goles", delta: 1 }, { cmd: "clock", name: "reloj", action: "start" }, { cmd: "event", name: "gol" }, { cmd: "undo" }, { cmd: "var", name: "local.goles", delta: 1 }, { cmd: "param", layerId: "L", zoneId: "z", params: { local: "LEONES" } }]) {
    assert.equal((await send(o.scoreKey, body)).status, 200, JSON.stringify(body));
  }
  // refused: everything that changes what is on air or the look of the control
  for (const body of [{ cmd: "show", layerId: "L" }, { cmd: "hide", layerId: "L" }, { cmd: "toggle", layerId: "L", enabled: false }, { cmd: "next", layerId: "L" }, { cmd: "reset", layerId: "L" }, { cmd: "text", layerId: "L", zoneId: "z", text: "x" }, { cmd: "scene", sceneId: "s" }, { cmd: "pad", kind: "layer", id: "L", label: "x" }, { cmd: "paramsave", layerId: "L", zoneId: "z" }]) {
    assert.equal((await send(o.scoreKey, body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await outParams(o))["p.local"], "LEONES");
  // the state it sees has the widgets and its own role; the control link still does everything
  const view = await state(`/m/${o.scoreKey}/state`);
  assert.equal(view.role, "score");
  assert.equal(view.layers[0].widgets.length, 1);
  assert.equal(view.vars["local.goles"], 2, "the first goal stayed, the second was added after the undo");
  assert.equal((await send(o.ctlKey, { cmd: "show", layerId: "L" }, "c")).status, 200);
  // the keys do not cross: the score key is no control link and no output, and the other links are no score link
  assert.equal((await fetch(`${base}/c/${o.scoreKey}/state`)).status, 404);
  assert.equal((await fetch(`${base}/o/${o.scoreKey}/state`)).status, 404);
  assert.equal((await fetch(`${base}/m/${o.ctlKey}/state`)).status, 404);
  assert.equal((await fetch(`${base}/m/${o.outKey}/state`)).status, 404);
  assert.equal((await fetch(`${base}/m/${o.scoreKey}`)).status, 200, "the page");
  // trigger links are the control link's
  assert.equal((await fetch(`${base}/m/${o.scoreKey}/do/layer/L/show`)).status, 404);
});

test("the scorer's link: only whoever manages the overlay sees it, it can be regenerated alone, and old overlays get one", async () => {
  const a = await board();
  const o = (await api(root, "overlays", "POST", overlayWith(a))).body;
  const other = await newUser("ana");
  const shared = await api(root, "groups", "POST", { name: "g", memberIds: [other.id] });
  await api(root, `overlays/${o.id}`, "PUT", { ...overlayWith(a), groupIds: [shared.body.id] });
  const seen = (await api(other.token, `overlays/${o.id}`)).body;
  assert.equal(seen.scoreKey, undefined, "a member of a shared overlay does not get the links");
  assert.equal(seen.ctlKey, undefined);
  // regenerate only the scorer's link
  const before = (await api(root, `overlays/${o.id}`)).body;
  const re = await api(root, `overlays/${o.id}/regenerate`, "POST", { which: "score" });
  assert.equal(re.status, 200);
  assert.notEqual(re.body.scoreKey, before.scoreKey);
  assert.equal(re.body.ctlKey, before.ctlKey);
  assert.equal(re.body.outKey, before.outKey);
  assert.equal((await fetch(`${base}/m/${before.scoreKey}/state`)).status, 404);
  assert.equal((await fetch(`${base}/m/${re.body.scoreKey}/state`)).status, 200);
  assert.equal((await api(other.token, `overlays/${o.id}/regenerate`, "POST", { which: "score" })).status, 403);
  // a copy has its own key; the key survives a restart
  const copy = (await api(root, `overlays/${o.id}/duplicate`, "POST", {})).body;
  assert.notEqual(copy.scoreKey, re.body.scoreKey);
  await app.close();
  await start();
  assert.equal((await fetch(`${base}/m/${re.body.scoreKey}/state`)).status, 200);
});

test("a scorer's link serves the crests of the short list of teams", async () => {
  const logo = await upload(root, "crest.png");
  const t = (await api(root, "teams", "POST", team("Tigres", { logoMediaId: logo.id }))).body;
  const a = await board();
  const o = (await api(root, "overlays", "POST", overlayWith(a, { controlTeams: [t.id] }))).body;
  const view = await state(`/m/${o.scoreKey}/state`);
  assert.match(view.teams[0].logo, /ov=os_/);
  assert.equal((await fetch(`${base}${view.teams[0].logo}`)).status, 200);
});

test("two scoreboards keep scores, clocks and events of their own (scoped commands), and nothing else is shared", async () => {
  const a = await board();
  const mk = (id) => ({ id, name: `Marcador ${id}`, format: "custom", zones: [{ id: "z", role: "animation", x: 5, y: 5, w: 50, h: 14, content: { type: "animation", animationId: a.id, params: {} } }], slides: [{ id: "s", durationMs: 5000, contents: {} }], timing: { mode: "manual", delayMs: 0, everyMs: 60000, gapMs: 0 }, transition: { in: { type: "none", durationMs: 0 }, out: { type: "none", durationMs: 0 } } });
  const o = (await api(root, "overlays", "POST", { name: "Dos", layers: [mk("A"), mk("B")] })).body;
  const send = (body) => cmd(o, body);
  assert.equal((await send({ cmd: "var", scope: "A:z", name: "local.goles", delta: 1 })).status, 200);
  assert.equal((await send({ cmd: "var", scope: "A:z", name: "local.goles", delta: 1 })).status, 200);
  assert.equal((await send({ cmd: "var", scope: "B:z", name: "local.goles", delta: 1 })).status, 200);
  assert.equal((await send({ cmd: "clock", scope: "A:z", name: "reloj", action: "start" })).status, 200);
  assert.equal((await send({ cmd: "event", scope: "B:z", name: "gol" })).status, 200);
  const view = await state(`/c/${o.ctlKey}/state`);
  assert.equal(view.vars["A:z|local.goles"], 2);
  assert.equal(view.vars["B:z|local.goles"], 1);
  assert.equal(view.vars["local.goles"], undefined, "nothing was written to the shared value");
  assert.equal(view.clocks["A:z|reloj"].running, true);
  assert.equal(view.clocks["B:z|reloj"], undefined, "the other scoreboard's clock was not touched");
  assert.ok(view.events["B:z|gol"] && !view.events["A:z|gol"]);
  // the panel of each one is its own widget with its own scope
  assert.deepEqual(view.layers.map((l) => l.widgets.map((w) => [w.scope, w.uses])), [[["A:z", ["A:z"]]], [["B:z", ["B:z"]]]]);
  // a scope that is not an animation of this overlay is refused, and so are malformed ones
  for (const scope of ["A:nope", "C:z", "x", "A:z|y", 5]) assert.equal((await send({ cmd: "var", scope, name: "local.goles", delta: 1 })).status, 400, String(scope));
  // undo puts back only that scoreboard's last change
  await send({ cmd: "undo" });
  assert.equal((await state(`/c/${o.ctlKey}/state`)).vars["B:z|local.goles"] ?? 0, 1);
  // trigger links can point at one scoreboard with ?layer=
  const hit = (path) => fetch(`${base}/c/${o.ctlKey}/do/${path}`);
  assert.equal((await hit("var/local.goles?delta=5&layer=B")).status, 200);
  assert.equal((await state(`/c/${o.ctlKey}/state`)).vars["B:z|local.goles"], 6);
  assert.equal((await hit("var/local.goles?delta=1&layer=nope")).status, 404);
  // removing a layer takes its scores with it
  await api(root, `overlays/${o.id}`, "PUT", { name: "Dos", layers: [mk("A")] });
  const after = await state(`/c/${o.ctlKey}/state`);
  assert.equal(Object.keys(after.vars).some((k) => k.startsWith("B:z|")), false);
  assert.equal(after.vars["A:z|local.goles"], 2);
});

test("the same design in several overlays (and several times in one) never shares a score: every use has its own", async () => {
  const a = await board();
  const layerOf = (id) => ({ id, name: `M${id}`, format: "custom", zones: [{ id: "z", role: "animation", x: 5, y: 5, w: 50, h: 14, content: { type: "animation", animationId: a.id, params: {} } }], slides: [{ id: "s", durationMs: 5000, contents: {} }], timing: { mode: "manual", delayMs: 0, everyMs: 60000, gapMs: 0 }, transition: { in: { type: "none", durationMs: 0 }, out: { type: "none", durationMs: 0 } } });
  const overlays = [];
  for (let i = 0; i < 4; i++) overlays.push((await api(root, "overlays", "POST", { name: `O${i}`, layers: i === 3 ? [layerOf("A"), layerOf("B")] : [layerOf("A")] })).body);
  const score = async (o, scope) => (await state(`/c/${o.ctlKey}/state`)).vars[`${scope}|local.goles`] ?? 0;
  for (let n = 0; n < 3; n++) await cmd(overlays[0], { cmd: "var", scope: "A:z", name: "local.goles", delta: 1 });
  await cmd(overlays[2], { cmd: "var", scope: "A:z", name: "local.goles", delta: 1 });
  await cmd(overlays[3], { cmd: "var", scope: "B:z", name: "local.goles", delta: 5 });
  assert.deepEqual([await score(overlays[0], "A:z"), await score(overlays[1], "A:z"), await score(overlays[2], "A:z"), await score(overlays[3], "A:z"), await score(overlays[3], "B:z")], [3, 0, 1, 0, 5]);
  // a copy of an overlay starts with scores of its own, at zero
  const copy = (await api(root, `overlays/${overlays[0].id}/duplicate`, "POST", {})).body;
  assert.equal(await score(copy, "A:z"), 0);
  assert.equal(await score(overlays[0], "A:z"), 3);
});
