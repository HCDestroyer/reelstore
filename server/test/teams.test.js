import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.js";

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
const upload = async (token, name) => (await fetch(`${base}/api/admin/media?name=${name}`, { method: "PUT", headers: bearer(token), body: Buffer.from(`data-${name}-${Math.random()}`) })).json();
const getJson = async (path) => {
  const res = await fetch(`${base}${path}`);
  return { status: res.status, body: await res.json().catch(() => null) };
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "reelstore-teams-"));
  app = await createApp({ dataDir: dir, adminToken: STATIC, adminUser: "root", adminPassword: "root password", playerToken: "player" });
  const { port } = await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${port}`;
  root = await login("root", "root password");
});
afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const team = (extra = {}) => ({ name: "Tigres FC", short: "tig", color: "#ff8800", color2: "#000000", players: [{ number: 9, name: "Ana Ruiz", position: "Delantera" }, { number: 1, name: "Bea Soto", position: "Portera" }], ...extra });

test("create, read, change and delete a team; the short name is made if missing and colours default", async () => {
  const made = await api(root, "teams", "POST", { name: "Leones del Norte", players: [] });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(made.body.short, "LEO");
  assert.equal(made.body.color, "#5b4bf0");
  const full = await api(root, "teams", "POST", team());
  assert.equal(full.body.short, "TIG");
  assert.equal(full.body.players.length, 2);
  assert.ok(full.body.players[0].id, "players get ids");
  const changed = await api(root, `teams/${full.body.id}`, "PUT", team({ name: "Tigres" }));
  assert.equal(changed.body.name, "Tigres");
  assert.equal((await api(root, `teams/${full.body.id}`, "DELETE")).status, 204);
  assert.equal((await api(root, "teams")).body.length, 1);
});

test("a team is validated: names, colours, players and pictures", async () => {
  const bad = async (body, pattern) => {
    const r = await api(root, "teams", "POST", body);
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.match(r.body.error, pattern);
  };
  await bad({ name: "" }, /name/);
  await bad(team({ short: "TOOLONGX" }), /short/);
  await bad(team({ color: "orange" }), /colour/);
  await bad(team({ players: new Array(41).fill({ number: 1, name: "x" }) }), /players/);
  await bad(team({ players: [{ number: -1, name: "x" }] }), /number/);
  await bad(team({ players: [{ number: 1, name: "" }] }), /name/);
  await bad(team({ logoMediaId: "nope" }), /picture/);
  const clip = await upload(root, "clip.mp4");
  await bad(team({ logoMediaId: clip.id }), /must be a picture/);
});

test("another user cannot see, change or delete a team that is not shared; a group can see it and edit it, not delete it", async () => {
  const ana = await newUser("ana");
  const bob = await newUser("bob");
  const mine = (await api(ana.token, "teams", "POST", team())).body;
  assert.deepEqual((await api(bob.token, "teams")).body, []);
  for (const [method, body] of [["GET"], ["PUT", team()], ["DELETE"]]) assert.equal((await api(bob.token, `teams/${mine.id}`, method, body)).status, 404, method);
  const group = (await api(root, "groups", "POST", { name: "Liga", memberIds: [ana.id, bob.id] })).body;
  assert.equal((await api(ana.token, `teams/${mine.id}`, "PUT", team({ groupIds: [group.id] }))).status, 200);
  assert.equal((await api(bob.token, `teams/${mine.id}`)).status, 200);
  assert.equal((await api(bob.token, `teams/${mine.id}`, "PUT", team({ groupIds: [group.id], name: "Editado" }))).status, 200);
  assert.equal((await api(bob.token, `teams/${mine.id}`, "DELETE")).status, 403);
  assert.equal((await api(bob.token, `teams/${mine.id}`, "PUT", team({ groupIds: [] }))).status, 403, "cannot un-share");
});

const scoreboardOverlay = (animationId, params) => ({
  name: "Partido",
  layers: [{ id: "L", name: "L", format: "custom", zones: [{ id: "z", role: "animation", x: 5, y: 5, w: 50, h: 14, content: { type: "animation", animationId, params } }], slides: [{ id: "s", durationMs: 5000, contents: {} }], timing: { mode: "always", delayMs: 0, everyMs: 60000, gapMs: 0 } }],
});

test("a scoreboard filled in with teams: names, short names, colours and the crest reach the output; without a team the typed name is used", async () => {
  const logo = await upload(root, "tigres.png");
  const t = (await api(root, "teams", "POST", team({ logoMediaId: logo.id }))).body;
  const board = (await api(root, "animations", "POST", { galleryId: "marcador-inferior" })).body;
  const tv = (await api(root, "animations", "POST", { galleryId: "marcador-tv" })).body;
  const o = await api(root, "overlays", "POST", scoreboardOverlay(board.id, { localTeam: t.id, visita: "LEONES" }));
  assert.equal(o.status, 201, JSON.stringify(o.body));
  const content = (await getJson(`/o/${o.body.outKey}/state`)).body.layers[0].slides[0].contents.z;
  assert.equal(content.params["p.local"], "Tigres FC");
  assert.equal(content.params["p.local.short"], "TIG");
  assert.equal(content.params["p.local.color"], "#ff8800");
  assert.match(content.images["p.local.logo"], /^\/media\/.+\?ov=/);
  assert.equal(content.params["p.visita"], "LEONES", "no team: the typed name");
  assert.equal(content.params["p.visita.short"], "LEO");
  assert.equal(content.params["p.visita.color"], "#e11d48", "and the colour the design gives it");
  assert.equal(content.images["p.visita.logo"], undefined);
  assert.equal((await fetch(`${base}${content.images["p.local.logo"]}`)).status, 200, "the crest is served through the overlay's link");
  // a team's colour reaches the design that uses it
  const o2 = await api(root, "overlays", "POST", scoreboardOverlay(tv.id, { localTeam: t.id }));
  assert.equal((await getJson(`/o/${o2.body.outKey}/state`)).body.layers[0].slides[0].contents.z.params["p.local.color"], "#ff8800");
  // editing the team redraws the overlays that use it
  const rev = (await getJson(`/o/${o.body.outKey}/state`)).body.rev;
  await api(root, `teams/${t.id}`, "PUT", team({ name: "Tigres 2", logoMediaId: logo.id }));
  const after = (await getJson(`/o/${o.body.outKey}/state`)).body;
  assert.ok(after.rev > rev);
  assert.equal(after.layers[0].slides[0].contents.z.params["p.local"], "Tigres 2");
  // deleting the team brings back the typed name
  assert.equal((await api(root, `teams/${t.id}`, "DELETE")).status, 204);
  assert.equal((await getJson(`/o/${o.body.outKey}/state`)).body.layers[0].slides[0].contents.z.params["p.local"], "LOCAL");
});

test("an overlay can only use teams its editor can see, and a copy drops a team the copier cannot see", async () => {
  const ana = await newUser("ana");
  const bob = await newUser("bob");
  const secret = (await api(ana.token, "teams", "POST", team())).body;
  const board = (await api(root, "animations", "POST", { galleryId: "marcador-barra", groupIds: [] })).body;
  const group = (await api(root, "groups", "POST", { name: "G", memberIds: [ana.id, bob.id] })).body;
  await api(root, `animations/${board.id}`, "PUT", { ...board, groupIds: [group.id] });
  const refused = await api(bob.token, "overlays", "POST", scoreboardOverlay(board.id, { localTeam: secret.id }));
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /team/);
  const mine = await api(ana.token, "overlays", "POST", scoreboardOverlay(board.id, { localTeam: secret.id }));
  assert.equal(mine.status, 201, JSON.stringify(mine.body));
  await api(ana.token, `overlays/${mine.body.id}`, "PUT", { ...scoreboardOverlay(board.id, { localTeam: secret.id }), groupIds: [group.id] });
  const copy = await api(bob.token, `overlays/${mine.body.id}/duplicate`, "POST", {});
  assert.equal(copy.status, 201, JSON.stringify(copy.body));
  assert.equal(copy.body.layers[0].zones[0].content.params.localTeam, undefined);
  assert.equal(copy.body.droppedContent, 1);
});
