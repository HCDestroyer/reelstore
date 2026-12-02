import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { createApp } from "../src/app.js";

const ADMIN = "admin-secret";
const SHARED = "shared-player-token";
let dir, app, base, media, wide, tall, promo;

const bearer = (token) => ({ Authorization: `Bearer ${token}` });
const json = (body) => ({ headers: { ...bearer(ADMIN), "Content-Type": "application/json" }, body: JSON.stringify(body) });
const admin = async (path, init = {}) => {
  const res = await fetch(`${base}/api/admin/${path}`, { headers: bearer(ADMIN), ...init });
  return { res, body: res.status === 204 ? null : await res.json() };
};
const manifest = async (token, query = "orientation=landscape") => {
  const res = await fetch(`${base}/api/v1/manifest?${query}`, { headers: bearer(token) });
  return { res, body: await res.json() };
};
const names = async (token, query) => (await manifest(token, query)).body.carousels?.map((c) => c.name);
const makeToken = async (name, carouselIds) => (await admin("tokens", { method: "POST", ...json({ name, carouselIds }) })).body;

async function start(options = {}) {
  app = await createApp({ dataDir: dir, adminToken: ADMIN, playerToken: SHARED, ...options });
  const { port } = await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${port}`;
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "reelstore-tokens-"));
  await start();
  const up = await fetch(`${base}/api/admin/media?name=a.png`, { method: "PUT", headers: bearer(ADMIN), body: Buffer.from("png") });
  media = await up.json();
  const carousel = async (name, orientation) =>
    (await admin("carousels", { method: "POST", ...json({ name, orientation, items: [{ mediaId: media.id }] }) })).body;
  wide = await carousel("Wide", "landscape");
  tall = await carousel("Tall", "portrait");
  promo = await carousel("Promo", "any");
});
afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

test("a token is created with a secret and can be listed, renamed and re-assigned without changing its secret", async () => {
  const token = await makeToken("Entrada", [wide.id]);
  assert.match(token.token, /^rs_[\w-]{20,}$/);
  assert.deepEqual(token.carouselIds, [wide.id]);

  const list = (await admin("tokens")).body;
  assert.deepEqual(list.map((t) => t.name), ["Entrada"]);

  const { body: updated } = await admin(`tokens/${token.id}`, { method: "PUT", ...json({ name: "Entrada principal", carouselIds: [wide.id, promo.id] }) });
  assert.equal(updated.name, "Entrada principal");
  assert.equal(updated.token, token.token, "the secret does not change when editing");
  assert.deepEqual(updated.carouselIds, [wide.id, promo.id]);
});

test("token input is validated", async () => {
  for (const [body, pattern] of [
    [{ name: "  " }, /name/],
    [{ name: "x".repeat(61) }, /60/],
    [{ name: "x", carouselIds: "all" }, /null or an array/],
    [{ name: "x", carouselIds: ["nope"] }, /does not match/],
  ]) {
    const { res, body: error } = await admin("tokens", { method: "POST", ...json(body) });
    assert.equal(res.status, 400);
    assert.match(error.error, pattern);
  }
  assert.equal((await admin("tokens/missing", { method: "DELETE" })).res.status, 404);
});

test("a screen with a token only gets the carousels assigned to it", async () => {
  const entrance = await makeToken("Entrada", [wide.id]);
  assert.deepEqual(await names(entrance.token), ["Wide"]);
  assert.deepEqual(await names(entrance.token, "orientation=portrait"), [], "its own orientation rule still applies");
  assert.deepEqual(await names(SHARED), ["Wide", "Promo"], "the shared token sees everything for its orientation");
});

test("carouselIds null means all, and an empty list means none", async () => {
  const all = await makeToken("Todas", null);
  const none = await makeToken("Ninguna", []);
  assert.deepEqual(await names(all.token), ["Wide", "Promo"]);
  assert.deepEqual(await names(none.token), []);
});

test("the screen can narrow its playlist with ?carousels=, but never widen what its token allows", async () => {
  const two = await makeToken("Dos", [wide.id, promo.id]);
  assert.deepEqual(await names(two.token, `orientation=landscape&carousels=${promo.id}`), ["Promo"]);
  assert.deepEqual(await names(two.token, `orientation=landscape&carousels=${wide.id},${tall.id}`), ["Wide"], "a carousel outside the token is ignored");
  assert.deepEqual(await names(SHARED, `orientation=landscape&carousels=${wide.id}`), ["Wide"], "also with the shared token");
  assert.deepEqual(await names(SHARED, "orientation=landscape&carousels="), ["Wide", "Promo"], "empty selection = no preference");
});

test("the playlists a screen can choose from are listed per token and orientation, active ones only", async () => {
  const list = async (token, orientation = "landscape") =>
    (await (await fetch(`${base}/api/v1/carousels?orientation=${orientation}`, { headers: bearer(token) })).json()).map((c) => c.name);
  const two = await makeToken("Dos", [wide.id, tall.id]);
  assert.deepEqual(await list(two.token), ["Wide"]);
  assert.deepEqual(await list(two.token, "portrait"), ["Tall"]);
  assert.deepEqual(await list(SHARED), ["Wide", "Promo"]);
  await admin(`carousels/${wide.id}`, { method: "PUT", ...json({ ...wide, active: false }) });
  assert.deepEqual(await list(two.token), []);
  assert.equal((await fetch(`${base}/api/v1/carousels`)).status, 401);
});

test("deleting a carousel removes it from tokens without turning a limited token into an unlimited one", async () => {
  const only = await makeToken("Solo ancha", [wide.id]);
  await admin(`carousels/${wide.id}`, { method: "DELETE" });
  const after = (await admin("tokens")).body.find((t) => t.id === only.id);
  assert.deepEqual(after.carouselIds, [], "empty, not null");
  assert.deepEqual(await names(only.token), [], "it plays nothing rather than everything");
});

test("a deleted token stops working everywhere and its screen is disconnected", async () => {
  const token = await makeToken("Temporal", [wide.id]);
  const ws = new WebSocket(`${base.replace("http", "ws")}/ws?orientation=landscape&token=${token.token}`);
  const closed = new Promise((resolve) => ws.on("close", (code) => resolve(code)));
  await new Promise((resolve) => ws.on("open", resolve));

  assert.equal((await fetch(`${base}/media/${media.id}.png`, { headers: bearer(token.token) })).status, 200);
  assert.equal((await admin(`tokens/${token.id}`, { method: "DELETE" })).res.status, 204);
  assert.equal(await closed, 1008);
  assert.equal((await manifest(token.token)).res.status, 401);
  assert.equal((await fetch(`${base}/media/${media.id}.png`, { headers: bearer(token.token) })).status, 401);
});

test("changing a token's assignment is pushed to that screen only", async () => {
  const mine = await makeToken("Mia", [wide.id]);
  const other = await makeToken("Otra", [promo.id]);
  const open = (token) =>
    new Promise((resolve) => {
      const ws = new WebSocket(`${base.replace("http", "ws")}/ws?orientation=landscape&token=${token}`);
      const messages = [];
      ws.on("message", (m) => messages.push(JSON.parse(m.toString())));
      ws.on("open", () => resolve({ ws, messages }));
    });
  const a = await open(mine.token);
  const b = await open(other.token);
  await new Promise((r) => setTimeout(r, 50));

  await admin(`tokens/${mine.id}`, { method: "PUT", ...json({ name: "Mia", carouselIds: [wide.id, promo.id] }) });
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(a.messages.map((m) => m.type), ["hello", "update"]);
  assert.equal(b.messages.length, 1, "the other screen's content did not change, so it is not told");
  a.ws.close();
  b.ws.close();
});

test("a screen's token is not an admin credential", async () => {
  const token = await makeToken("Pantalla", null);
  assert.equal((await fetch(`${base}/api/admin/tokens`, { headers: bearer(token.token) })).status, 401);
  assert.equal((await fetch(`${base}/api/admin/media`, { headers: bearer(token.token) })).status, 401);
});

test("the status names the token each connected screen uses", async () => {
  const token = await makeToken("Escaparate", null);
  const ws = new WebSocket(`${base.replace("http", "ws")}/ws?orientation=landscape&token=${token.token}`);
  await new Promise((resolve) => ws.on("open", resolve));
  await new Promise((r) => setTimeout(r, 50));
  const { body: status } = await admin("status");
  assert.equal(status.tokens, 1);
  assert.equal(status.players[0].tokenName, "Escaparate");
  assert.equal(status.players[0].tokenId, token.id);
  ws.close();
});

test("tokens survive a restart and still limit the screen", async () => {
  const token = await makeToken("Persistente", [promo.id]);
  await app.close();
  await start();
  assert.deepEqual(await names(token.token), ["Promo"]);
});

test("on a server with no shared token, a device token still limits its screen", async () => {
  const token = await makeToken("Limitada", [promo.id]);
  await app.close();
  await start({ playerToken: "" });
  assert.deepEqual(await names(token.token), ["Promo"]);
  const open = await fetch(`${base}/api/v1/manifest?orientation=landscape`);
  assert.equal(open.status, 200, "a screen without a token is still allowed on an open server");
});
