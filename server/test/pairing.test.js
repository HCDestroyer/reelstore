import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.js";
import { createPairing } from "../src/pairing.js";

const STATIC = "static-admin-token";
let dir, app, base, root;

const bearer = (token) => ({ Authorization: `Bearer ${token}` });
const jsonInit = (token, method, body) => ({ method, headers: { ...bearer(token), "Content-Type": "application/json" }, body: JSON.stringify(body) });
const api = async (token, path, method = "GET", body) => {
  const res = await fetch(`${base}/api/admin/${path}`, body === undefined ? { method, headers: bearer(token) } : jsonInit(token, method, body));
  return { status: res.status, body: res.status === 204 ? null : await res.json().catch(() => null) };
};
const login = async (username, password) => (await (await fetch(`${base}/api/admin/login`, jsonInit("", "POST", { username, password }))).json());
const startPairing = async (body = { name: "Android TV" }) => {
  const res = await fetch(`${base}/api/v1/pair`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const poll = async (p, secret = p.secret) => (await (await fetch(`${base}/api/v1/pair/${p.id}`, { headers: bearer(secret) })).json());

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "reelstore-pair-"));
  app = await createApp({ dataDir: dir, adminToken: STATIC, adminUser: "root", adminPassword: "root password", playerToken: "player" });
  base = `http://127.0.0.1:${(await app.listen(0, "127.0.0.1")).port}`;
  root = (await login("root", "root password")).token;
});
afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

test("a screen asks for a code with no credentials, and waits", async () => {
  const { status, body } = await startPairing();
  assert.equal(status, 201);
  assert.match(body.code, /^\d{6}$/);
  assert.ok(body.secret.length >= 20);
  assert.equal((await poll(body)).status, "pending");
});

test("linking from the panel gives the screen a working token, once", async () => {
  const media = await (await fetch(`${base}/api/admin/media?name=a.png`, { method: "PUT", headers: bearer(root), body: Buffer.from("png") })).json();
  const carousel = (await api(root, "carousels", "POST", { name: "Sala", orientation: "any", items: [{ mediaId: media.id }] })).body;
  const other = (await api(root, "carousels", "POST", { name: "Otra", orientation: "any", items: [{ mediaId: media.id }] })).body;

  const p = (await startPairing()).body;
  const shown = `${p.code.slice(0, 3)} ${p.code.slice(3)}`;
  const info = await api(root, `pairing/${p.code}`);
  assert.equal(info.body.name, "Android TV");

  const linked = await api(root, "pairing", "POST", { code: shown, name: "Sala de espera", carouselIds: [carousel.id] });
  assert.equal(linked.status, 201);
  assert.equal(linked.body.name, "Sala de espera");

  const done = await poll(p);
  assert.equal(done.status, "linked");
  assert.equal(done.token, linked.body.token);
  assert.equal((await poll(p)).status, "expired", "the token is handed over only once");

  const res = await fetch(`${base}/api/v1/manifest?orientation=landscape`, { headers: bearer(done.token) });
  assert.deepEqual((await res.json()).carousels.map((c) => c.name), ["Sala"]);
  assert.ok(other.id);
  assert.equal((await api(root, "pairing", "POST", { code: p.code })).status, 404, "a code works once");
});

test("only the screen's secret collects the token", async () => {
  const p = (await startPairing()).body;
  await api(root, "pairing", "POST", { code: p.code });
  assert.equal((await poll(p, "nope")).status, "expired");
  assert.equal((await poll(p, p.code)).status, "expired", "the visible code is not the secret");
  assert.equal((await poll(p)).status, "linked");
});

test("linking needs a panel session", async () => {
  const p = (await startPairing()).body;
  const res = await fetch(`${base}/api/admin/pairing`, jsonInit("", "POST", { code: p.code }));
  assert.equal(res.status, 401);
  const asScreen = await fetch(`${base}/api/admin/pairing`, jsonInit("player", "POST", { code: p.code }));
  assert.equal(asScreen.status, 401);
  assert.equal((await poll(p)).status, "pending");
});

test("wrong codes are throttled per user, and a user only sees the token they made", async () => {
  const bob = await api(root, "users", "POST", { username: "bob", name: "Bob", role: "user", password: "bob password 1" });
  assert.equal(bob.status, 201);
  const bobToken = (await login("bob", "bob password 1")).token;
  for (let i = 0; i < 8; i += 1) assert.equal((await api(bobToken, "pairing", "POST", { code: "000000" })).status, 404);
  const p = (await startPairing()).body;
  assert.equal((await api(bobToken, "pairing", "POST", { code: p.code })).status, 429, "locked even with a right code");
  assert.equal((await api(root, "pairing", "POST", { code: p.code, name: "Root screen" })).status, 201, "other users are not affected");
  assert.deepEqual((await api(bobToken, "tokens")).body, [], "bob does not see the administrator's screen token");
});

test("a user links a screen and owns the token", async () => {
  await api(root, "users", "POST", { username: "ana", name: "Ana", role: "user", password: "ana password 1" });
  const ana = (await login("ana", "ana password 1")).token;
  const p = (await startPairing()).body;
  assert.equal((await api(ana, "pairing", "POST", { code: p.code })).status, 201);
  const mine = (await api(ana, "tokens")).body;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].name, "Android TV", "the screen's own name is used when none is given");
  assert.deepEqual((await api(root, "tokens")).body.map((t) => t.id), [mine[0].id]);
});

test("pending screens are capped, in total and per address", async () => {
  for (let i = 0; i < 5; i += 1) assert.equal((await startPairing()).status, 201);
  assert.equal((await startPairing()).status, 429);
});

test("codes expire, are unique, and strange names are cleaned", () => {
  let t = 1000;
  const pairing = createPairing({ ttlMs: 500, now: () => t });
  const a = pairing.start({ name: "TV\u0000\nSala  ".repeat(30), address: "1" });
  assert.ok(!/[\u0000-\u001f]/.test(pairing.find("u", a.code).name));
  assert.ok(pairing.find("u", a.code).name.length <= 60);
  assert.equal(pairing.status(a.id, a.secret).status, "pending");
  t += 501;
  assert.equal(pairing.status(a.id, a.secret).status, "expired");
  assert.equal(pairing.find("u", a.code), null);
  assert.equal(pairing.size, 0);
  const codes = new Set();
  const many = createPairing({ maxPending: 400, maxPerAddress: 400 });
  for (let i = 0; i < 300; i += 1) codes.add(many.start({ address: "x" }).code);
  assert.equal(codes.size, 300);
});
