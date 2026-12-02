import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { createApp } from "../src/app.js";

const STATIC = "static-admin-token";
let dir, app, base;

const bearer = (token) => ({ Authorization: `Bearer ${token}` });
const jsonInit = (token, method, body) => ({ method, headers: { ...bearer(token), "Content-Type": "application/json" }, body: JSON.stringify(body) });
const api = async (token, path, method = "GET", body) => {
  const res = await fetch(`${base}/api/admin/${path}`, body === undefined ? { method, headers: bearer(token) } : jsonInit(token, method, body));
  return { status: res.status, body: res.status === 204 ? null : await res.json().catch(() => null) };
};
const login = async (username, password) => {
  const res = await fetch(`${base}/api/admin/login`, jsonInit("", "POST", { username, password }));
  return { status: res.status, body: await res.json() };
};
const upload = async (token, name, query = "") =>
  api(token, `media?name=${name}${query}`, "PUT").then(async () => {
    const res = await fetch(`${base}/api/admin/media?name=${name}${query}`, { method: "PUT", headers: bearer(token), body: Buffer.from(`data-${name}-${Math.random()}`) });
    return { status: res.status, body: await res.json() };
  });

async function start(options = {}) {
  app = await createApp({ dataDir: dir, adminToken: STATIC, adminUser: "root", adminPassword: "root password", playerToken: "player", ...options });
  const { port } = await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${port}`;
}

/** A logged-in user's session token. */
async function newUser(username, role = "user", password = "password-" + username) {
  const root = (await login("root", "root password")).body.token;
  const created = await api(root, "users", "POST", { username, name: username.toUpperCase(), role, password });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  return { id: created.body.id, token: (await login(username, password)).body.token, password };
}

let root;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "reelstore-users-"));
  await start();
  root = (await login("root", "root password")).body.token;
});
afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

test("the first start creates the administrator; later the database wins over the setting", async () => {
  assert.equal(app.bootstrapped, true);
  await app.close();
  await start({ adminPassword: "a different one" });
  assert.equal(app.bootstrapped, false);
  assert.equal((await login("root", "root password")).status, 200, "the saved password still works");
  assert.equal((await login("root", "a different one")).status, 401, "the setting is not read again");
});

test("data written before users existed is adopted by the administrator", async () => {
  await app.close();
  const legacy = await mkdtemp(join(tmpdir(), "reelstore-legacy-"));
  await mkdir(join(legacy, "media"), { recursive: true });
  await writeFile(
    join(legacy, "db.json"),
    JSON.stringify({
      media: [{ id: "m1", filename: "old.mp4", type: "video", size: 3, sha256: "a".repeat(64), uploadedAt: "2026-01-01T00:00:00Z" }],
      carousels: [{ id: "c1", name: "Old", active: true, orientation: "any", transition: { type: "fade", durationMs: 600 }, items: [{ mediaId: "m1" }] }],
      tokens: [{ id: "t1", name: "Old screen", token: "rs_old", carouselIds: null, createdAt: "2026-01-01T00:00:00Z" }],
    }),
  );
  dir = legacy;
  await start();
  root = (await login("root", "root password")).body.token;
  const media = (await api(root, "media")).body;
  assert.equal(media.length, 1);
  assert.equal(media[0].name, "old", "gets a display name from the file name");
  assert.equal(media[0].ownerName, "root");
  assert.deepEqual(media[0].groupIds, []);
  assert.equal((await api(root, "carousels")).body[0].ownerName, "root");
  assert.equal((await api(root, "tokens")).body[0].ownerName, "root");
});

test("changing your password: needs the current one, ends other sessions, returns a fresh one", async () => {
  const ana = await newUser("ana");
  const other = (await login("ana", ana.password)).body.token;

  assert.equal((await api(ana.token, "me/password", "POST", { current: "wrong", password: "new password 1" })).status, 403);
  assert.equal((await api(ana.token, "me/password", "POST", { current: ana.password, password: "short" })).status, 400);
  assert.equal((await api(STATIC, "me/password", "POST", { current: "x", password: "new password 1" })).status, 400, "the scripts' token has no password to change");

  const changed = await api(ana.token, "me/password", "POST", { current: ana.password, password: "new password 1" });
  assert.equal(changed.status, 200);
  assert.equal((await api(changed.body.token, "me")).status, 200, "the session returned keeps working");
  assert.equal((await api(ana.token, "me")).status, 401, "the old session ended");
  assert.equal((await api(other, "me")).status, 401, "so did the other device's");
  assert.equal((await login("ana", ana.password)).status, 401, "the old password no longer works");
  assert.equal((await login("ana", "new password 1")).status, 200);
});

test("administrators create users; names are unique, passwords are checked, normal users cannot manage users", async () => {
  const ana = await newUser("ana");
  assert.equal((await api(root, "users", "POST", { username: "ANA", password: "password long" })).status, 409, "user names are case-insensitive");
  assert.equal((await api(root, "users", "POST", { username: "x", password: "password long" })).status, 400);
  assert.equal((await api(root, "users", "POST", { username: "bob", password: "short" })).status, 400);
  assert.equal((await api(root, "users", "POST", { username: "bob", password: "password long", role: "god" })).status, 400);

  assert.equal((await api(ana.token, "users")).status, 403);
  assert.equal((await api(ana.token, "users", "POST", { username: "eve", password: "password long" })).status, 403);
  assert.equal((await api(ana.token, `users/${ana.id}`, "PUT", { role: "admin" })).status, 403, "nobody promotes themselves");
  assert.equal((await api(ana.token, "groups", "POST", { name: "G" })).status, 403);
  const list = (await api(root, "users")).body;
  assert.deepEqual(list.map((u) => u.username), ["root", "ana"]);
  assert.ok(list.every((u) => u.passHash === undefined));
});

test("a disabled user cannot sign in and their session ends; an admin resets passwords", async () => {
  const ana = await newUser("ana");
  await api(root, `users/${ana.id}`, "PUT", { disabled: true });
  assert.equal((await api(ana.token, "me")).status, 401);
  assert.equal((await login("ana", ana.password)).status, 401);
  await api(root, `users/${ana.id}`, "PUT", { disabled: false });
  assert.equal((await login("ana", ana.password)).status, 200);

  assert.equal((await api(root, `users/${ana.id}/password`, "POST", { password: "reset by admin" })).status, 204);
  assert.equal((await login("ana", ana.password)).status, 401);
  assert.equal((await login("ana", "reset by admin")).status, 200);
});

test("there is always an active administrator, and nobody deletes or disables themselves", async () => {
  const rootId = (await api(root, "me")).body.id;
  assert.equal((await api(root, `users/${rootId}`, "PUT", { role: "user" })).status, 400);
  assert.equal((await api(root, `users/${rootId}`, "PUT", { disabled: true })).status, 400);
  assert.equal((await api(root, `users/${rootId}`, "DELETE")).status, 400);

  const second = await newUser("boss2", "admin");
  assert.equal((await api(root, `users/${second.id}`, "PUT", { role: "user" })).status, 200, "with two admins one can step down");
  assert.equal((await api(root, `users/${second.id}`, "PUT", { role: "admin" })).status, 200);
  assert.equal((await api(second.token, `users/${rootId}`, "DELETE")).status, 204, "an admin can delete another admin");
  assert.equal((await api(STATIC, `users/${second.id}`, "DELETE")).status, 400, "but never the last one");
});

test("each user only sees their own library; administrators see everything", async () => {
  const ana = await newUser("ana");
  const bob = await newUser("bob");
  const a = (await upload(ana.token, "ana.png")).body;
  const b = (await upload(bob.token, "bob.png")).body;

  assert.deepEqual((await api(ana.token, "media")).body.map((m) => m.id), [a.id]);
  assert.deepEqual((await api(bob.token, "media")).body.map((m) => m.id), [b.id]);
  assert.deepEqual((await api(root, "media")).body.map((m) => m.id).sort(), [a.id, b.id].sort());

  assert.equal((await api(bob.token, `media/${a.id}`, "PUT", { name: "mine now" })).status, 404, "other people's files do not even exist for you");
  assert.equal((await api(bob.token, `media/${a.id}`, "DELETE")).status, 404);
  assert.equal((await fetch(`${base}/media/${a.id}.png?token=${bob.token}`)).status, 404, "nor can you open them by address");
  assert.equal((await fetch(`${base}/media/${a.id}.png?token=${ana.token}`)).status, 200);
  assert.equal((await fetch(`${base}/media/${a.id}.png?token=${root}`)).status, 200);

  const status = (await api(ana.token, "status")).body;
  assert.equal(status.media.count, 1);
  assert.equal(status.playerToken, null, "the shared token is for administrators");
  assert.equal(status.users, null);
  assert.equal(status.version, null, "the installed version is shown to administrators only");
  assert.equal((await api(root, "status")).body.version.ref, "dev", "running from a checkout, there is no installer stamp");
  assert.equal((await api(root, "status")).body.media.count, 2);
  assert.equal((await api(root, "status")).body.playerToken, "player");
});

test("categories are per user; media can be renamed and moved between them", async () => {
  const ana = await newUser("ana");
  const bob = await newUser("bob");
  const cat = (await api(ana.token, "categories", "POST", { name: "Ofertas" })).body;
  assert.equal((await api(ana.token, "categories", "POST", { name: "ofertas" })).status, 409, "no duplicates, ignoring case");
  assert.equal((await api(bob.token, "categories", "POST", { name: "Ofertas" })).status, 201, "another user may use the same name");
  assert.deepEqual((await api(ana.token, "categories")).body.map((c) => c.name), ["Ofertas"]);
  assert.equal((await api(bob.token, `categories/${cat.id}`, "PUT", { name: "robada" })).status, 404);

  const m = (await upload(ana.token, "promo.final.mp4", `&category=${cat.id}`)).body;
  assert.equal(m.categoryId, cat.id, "an upload can go straight into a category");
  assert.equal(m.name, "promo.final", "the display name drops the extension");
  assert.equal((await upload(ana.token, "x.png", "&category=nope")).status, 400);
  assert.equal((await upload(bob.token, "x.png", `&category=${cat.id}`)).status, 400, "not into someone else's category");

  const renamed = await api(ana.token, `media/${m.id}`, "PUT", { name: "Promo de verano", categoryId: null });
  assert.equal(renamed.body.name, "Promo de verano");
  assert.equal(renamed.body.categoryId, null);
  assert.equal(renamed.body.filename, "promo.final.mp4", "the stored file name never changes");
  assert.equal((await api(ana.token, `media/${m.id}`, "PUT", { name: "  " })).status, 400);
  assert.equal((await api(ana.token, `media/${m.id}`, "PUT", { categoryId: "nope" })).status, 400);

  await api(ana.token, `media/${m.id}`, "PUT", { categoryId: cat.id });
  assert.equal((await api(ana.token, "categories")).body[0].media, 1);
  assert.equal((await api(ana.token, `categories/${cat.id}`, "PUT", { name: "Promos" })).body.name, "Promos");
  assert.equal((await api(ana.token, `categories/${cat.id}`, "DELETE")).status, 204);
  const after = (await api(ana.token, "media")).body[0];
  assert.equal(after.categoryId, null, "deleting a category keeps the files");
  assert.equal(after.categoryName, null);
});

test("groups: administrators manage them, members see them", async () => {
  const ana = await newUser("ana");
  const bob = await newUser("bob");
  const eve = await newUser("eve");
  const group = (await api(root, "groups", "POST", { name: "Tienda norte", memberIds: [ana.id, bob.id] })).body;
  assert.deepEqual(group.members.map((m) => m.username).sort(), ["ana", "bob"]);
  assert.equal((await api(root, "groups", "POST", { name: "Mala", memberIds: ["nope"] })).status, 400);
  assert.equal((await api(root, "groups", "POST", { name: " " })).status, 400);

  assert.equal((await api(ana.token, "groups")).body.length, 1);
  assert.equal((await api(eve.token, "groups")).body.length, 0, "you only see the groups you belong to");
  assert.equal((await api(root, "users")).body.find((u) => u.id === ana.id).groupIds[0], group.id);

  const renamed = await api(root, `groups/${group.id}`, "PUT", { name: "Tienda norte 2", memberIds: [ana.id] });
  assert.equal(renamed.body.members.length, 1);
  assert.equal((await api(bob.token, "groups")).body.length, 0, "removed from the group");
});

test("sharing media with a group: members can use it, only the owner manages it", async () => {
  const ana = await newUser("ana");
  const bob = await newUser("bob");
  const eve = await newUser("eve");
  const mine = (await api(root, "groups", "POST", { name: "Equipo", memberIds: [ana.id, bob.id] })).body;
  const other = (await api(root, "groups", "POST", { name: "Otro", memberIds: [eve.id] })).body;
  const m = (await upload(ana.token, "shared.png")).body;

  assert.equal((await api(ana.token, `media/${m.id}`, "PUT", { groupIds: [other.id] })).status, 400, "you can only share with groups you are in");
  assert.equal((await api(ana.token, `media/${m.id}`, "PUT", { groupIds: [mine.id] })).status, 200);

  const seen = (await api(bob.token, "media")).body[0];
  assert.equal(seen.id, m.id);
  assert.equal(seen.mine, false);
  assert.equal(seen.canManage, false);
  assert.equal(seen.ownerName, "ANA");
  assert.equal((await api(eve.token, "media")).body.length, 0, "a group that was not chosen sees nothing");
  assert.equal((await fetch(`${base}/media/${m.id}.png?token=${bob.token}`)).status, 200);

  assert.equal((await api(bob.token, `media/${m.id}`, "PUT", { name: "mine" })).status, 403);
  assert.equal((await api(bob.token, `media/${m.id}`, "PUT", { groupIds: [] })).status, 403);
  assert.equal((await api(bob.token, `media/${m.id}`, "DELETE")).status, 403);

  await api(root, `groups/${mine.id}`, "DELETE");
  assert.equal((await api(bob.token, "media")).body.length, 0, "deleting the group un-shares what was in it");
  assert.deepEqual((await api(ana.token, "media")).body[0].groupIds, []);
});

test("sharing a playlist: members edit it, only the owner shares or deletes it, and private media stays private", async () => {
  const ana = await newUser("ana");
  const bob = await newUser("bob");
  const group = (await api(root, "groups", "POST", { name: "Equipo", memberIds: [ana.id, bob.id] })).body;
  const open = (await upload(ana.token, "open.png")).body;
  const secret = (await upload(ana.token, "secret.png")).body;
  const bobs = (await upload(bob.token, "bobs.png")).body;
  await api(ana.token, `media/${open.id}`, "PUT", { groupIds: [group.id] });

  const created = await api(ana.token, "carousels", "POST", { name: "Compartida", orientation: "landscape", groupIds: [group.id], items: [{ mediaId: open.id }, { mediaId: secret.id }] });
  assert.equal(created.status, 201);
  const pl = created.body;
  assert.equal(pl.items[1].media.name, "secret", "item details come with the playlist");

  const seen = (await api(bob.token, "carousels")).body;
  assert.equal(seen.length, 1);
  assert.equal(seen[0].canManage, false);
  assert.equal((await fetch(`${base}/media/${secret.id}.png?token=${bob.token}`)).status, 200, "he can preview it: it is in a playlist he sees");
  assert.equal((await api(bob.token, "media")).body.some((m) => m.id === secret.id), false, "but it is not in his library");

  assert.equal((await api(bob.token, "carousels", "POST", { name: "x", items: [{ mediaId: secret.id }] })).status, 400, "he cannot add media he cannot see to his own playlists");

  // Edit: reorder, add his own file, keep ana's private one (it was already there).
  const edited = await api(bob.token, `carousels/${pl.id}`, "PUT", { ...pl, name: "Editada por bob", items: [{ mediaId: bobs.id }, { mediaId: secret.id }, { mediaId: open.id }] });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.equal(edited.body.items.length, 3);
  assert.equal((await api(bob.token, `carousels/${pl.id}`, "PUT", { ...pl, items: [{ mediaId: bobs.id }, { mediaId: secret.id }], groupIds: [] })).status, 403, "members cannot change the sharing");
  assert.equal((await api(bob.token, `carousels/${pl.id}`, "PUT", { ...pl, items: [{ mediaId: bobs.id }, { mediaId: secret.id }], groupIds: [group.id] })).status, 200, "sending the same sharing is fine");
  assert.equal((await api(bob.token, `carousels/${pl.id}`, "DELETE")).status, 403);

  // His copy contains only what he can see.
  const copy = await api(bob.token, `carousels/${pl.id}/duplicate`, "POST", { name: "Mi copia" });
  assert.equal(copy.status, 201);
  assert.equal(copy.body.name, "Mi copia");
  assert.equal(copy.body.ownerId, (await api(bob.token, "me")).body.id);
  assert.deepEqual(copy.body.items.map((i) => i.mediaId), [bobs.id], "ana's private file is not copied");
});

test("un-sharing a playlist removes it from the screens of people who lose access", async () => {
  const ana = await newUser("ana");
  const bob = await newUser("bob");
  const group = (await api(root, "groups", "POST", { name: "Equipo", memberIds: [ana.id, bob.id] })).body;
  const m = (await upload(ana.token, "a.png")).body;
  const pl = (await api(ana.token, "carousels", "POST", { name: "P", orientation: "any", groupIds: [group.id], items: [{ mediaId: m.id }] })).body;

  const token = (await api(bob.token, "tokens", "POST", { name: "Pantalla de bob", carouselIds: [pl.id] }));
  assert.equal(token.status, 201);
  assert.deepEqual(token.body.carouselIds, [pl.id]);
  const manifest = async () => (await (await fetch(`${base}/api/v1/manifest?orientation=landscape`, { headers: bearer(token.body.token) })).json()).carousels.map((c) => c.name);
  assert.deepEqual(await manifest(), ["P"]);

  await api(ana.token, `carousels/${pl.id}`, "PUT", { ...pl, groupIds: [] });
  assert.deepEqual((await api(bob.token, "tokens")).body[0].carouselIds, [], "bob's screen no longer has it");
  assert.deepEqual(await manifest(), []);
});

test("screen tokens belong to their creator; they can only point at playlists the creator sees", async () => {
  const ana = await newUser("ana");
  const bob = await newUser("bob");
  const m = (await upload(ana.token, "a.png")).body;
  const pl = (await api(ana.token, "carousels", "POST", { name: "Privada", items: [{ mediaId: m.id }] })).body;

  assert.equal((await api(bob.token, "tokens", "POST", { name: "T", carouselIds: [pl.id] })).status, 400, "a playlist bob cannot see");
  const t = (await api(ana.token, "tokens", "POST", { name: "Entrada", carouselIds: [pl.id] })).body;
  assert.equal((await api(bob.token, "tokens")).body.length, 0);
  assert.equal((await api(bob.token, `tokens/${t.id}`, "DELETE")).status, 404);
  assert.equal((await api(root, "tokens")).body.length, 1, "administrators see every token");
  assert.equal((await api(root, "tokens")).body[0].ownerName, "ANA");
  assert.equal((await api(ana.token, `tokens/${t.id}`, "DELETE")).status, 204);
});

test("a user only sees their own screens connected in the status", async () => {
  const ana = await newUser("ana");
  const bob = await newUser("bob");
  const tok = (await api(ana.token, "tokens", "POST", { name: "Ana 1", carouselIds: null })).body;
  const ws = new WebSocket(`${base.replace("http", "ws")}/ws?orientation=landscape&token=${tok.token}`);
  await new Promise((resolve) => ws.on("open", resolve));
  const shared = new WebSocket(`${base.replace("http", "ws")}/ws?orientation=landscape&token=player`);
  await new Promise((resolve) => shared.on("open", resolve));
  await new Promise((r) => setTimeout(r, 50));

  assert.equal((await api(ana.token, "status")).body.players.length, 1, "ana sees her screen, not the shared-token one");
  assert.equal((await api(bob.token, "status")).body.players.length, 0);
  assert.equal((await api(root, "status")).body.players.length, 2);
  ws.close();
  shared.close();
});

test("deleting a user passes what they owned to the administrator and ends their access", async () => {
  const ana = await newUser("ana");
  const m = (await upload(ana.token, "a.png")).body;
  const pl = (await api(ana.token, "carousels", "POST", { name: "P", items: [{ mediaId: m.id }] })).body;
  const t = (await api(ana.token, "tokens", "POST", { name: "T", carouselIds: [pl.id] })).body;
  const cat = (await api(ana.token, "categories", "POST", { name: "C" })).body;

  assert.equal((await api(root, `users/${ana.id}`, "DELETE")).status, 204);
  assert.equal((await api(ana.token, "me")).status, 401);
  const rootId = (await api(root, "me")).body.id;
  assert.equal((await api(root, "media")).body[0].ownerId, rootId);
  assert.equal((await api(root, "carousels")).body[0].ownerId, rootId);
  assert.equal((await api(root, "tokens")).body[0].ownerId, rootId);
  assert.equal((await api(root, "categories")).body.find((c) => c.id === cat.id).ownerId, rootId);
  assert.equal((await fetch(`${base}/api/v1/manifest?orientation=landscape`, { headers: bearer(t.token) })).status, 200, "the screen keeps working");
});

test("media shows how many playlists use it, and deleting it removes it from all of them", async () => {
  const ana = await newUser("ana");
  const m = (await upload(ana.token, "a.png")).body;
  await api(ana.token, "carousels", "POST", { name: "P1", items: [{ mediaId: m.id }] });
  await api(ana.token, "carousels", "POST", { name: "P2", items: [{ mediaId: m.id }] });
  assert.equal((await api(ana.token, "media")).body[0].usedIn, 2);
  assert.equal((await api(ana.token, `media/${m.id}`, "DELETE")).status, 204);
  assert.deepEqual((await api(ana.token, "carousels")).body.map((c) => c.items.length), [0, 0]);
});

test("a playlist can be duplicated; the original is untouched", async () => {
  const ana = await newUser("ana");
  const m = (await upload(ana.token, "a.png")).body;
  const pl = (await api(ana.token, "carousels", "POST", { name: "Original", orientation: "portrait", items: [{ mediaId: m.id, durationMs: 4000 }] })).body;
  const copy = (await api(ana.token, `carousels/${pl.id}/duplicate`, "POST", {})).body;
  assert.equal(copy.name, "Original (copy)");
  assert.equal(copy.orientation, "portrait");
  assert.equal(copy.items[0].durationMs, 4000);
  assert.notEqual(copy.id, pl.id);
  assert.equal((await api(ana.token, "carousels")).body.length, 2);
});
