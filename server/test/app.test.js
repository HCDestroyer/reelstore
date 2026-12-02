import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { WebSocket } from "ws";
import { createApp } from "../src/app.js";

const ADMIN = "admin-secret";
const PLAYER = "player-secret";
let dir, app, base;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "reelstore-"));
  app = await createApp({ dataDir: dir, adminToken: ADMIN, playerToken: PLAYER, maxUploadBytes: 1024 });
  const { port } = await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${port}`;
});
afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const as = (token) => ({ Authorization: `Bearer ${token}` });
async function upload(name, bytes = Buffer.from("hello world")) {
  const res = await fetch(`${base}/api/admin/media?name=${name}`, { method: "PUT", headers: as(ADMIN), body: bytes });
  return { res, body: await res.json() };
}
async function createCarousel(body) {
  const res = await fetch(`${base}/api/admin/carousels`, {
    method: "POST",
    headers: { ...as(ADMIN), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { res, body: await res.json() };
}
const manifest = async (orientation, token = PLAYER) =>
  (await fetch(`${base}/api/v1/manifest?orientation=${orientation}`, { headers: as(token) })).json();

test("upload stores the file and records size and sha256", async () => {
  const { res, body } = await upload("a.mp4");
  assert.equal(res.status, 201);
  assert.equal(body.type, "video");
  assert.equal(body.size, 11);
  assert.equal(body.sha256, createHash("sha256").update("hello world").digest("hex"));
});

test("upload rejects unsupported names, empty bodies and files over the limit", async () => {
  assert.equal((await upload("notes.txt")).res.status, 400);
  assert.equal((await upload("a.png", Buffer.alloc(0))).res.status, 400);
  assert.equal((await upload("a.png", Buffer.alloc(2048))).res.status, 413);
  assert.equal(app.db.media.length, 0);
});

test("admin routes need the admin token; the player token is not enough", async () => {
  const res = await fetch(`${base}/api/admin/media`, { headers: as(PLAYER) });
  assert.equal(res.status, 401);
  assert.equal((await fetch(`${base}/api/admin/media`)).status, 401);
});

test("the manifest needs the player token but the admin token also works", async () => {
  assert.equal((await fetch(`${base}/api/v1/manifest`)).status, 401);
  assert.equal((await fetch(`${base}/api/v1/manifest`, { headers: as("wrong") })).status, 401);
  assert.equal((await fetch(`${base}/api/v1/manifest`, { headers: as(ADMIN) })).status, 200);
  assert.equal((await fetch(`${base}/api/v1/manifest?token=${PLAYER}`)).status, 200);
});

test("only active carousels of the requested orientation reach the manifest", async () => {
  const wide = (await upload("wide.mp4")).body;
  const tall = (await upload("tall.png", Buffer.from("png"))).body;
  await createCarousel({ name: "Wide", orientation: "landscape", items: [{ mediaId: wide.id }] });
  await createCarousel({ name: "Tall", orientation: "portrait", items: [{ mediaId: tall.id, durationMs: 5000 }] });
  await createCarousel({ name: "Off", orientation: "any", active: false, items: [{ mediaId: wide.id }] });
  await createCarousel({ name: "Both", orientation: "any", transition: { type: "slide-left", durationMs: 400 }, items: [{ mediaId: tall.id }] });

  const landscape = await manifest("landscape");
  assert.deepEqual(landscape.carousels.map((c) => c.name), ["Wide", "Both"]);
  const portrait = await manifest("portrait");
  assert.deepEqual(portrait.carousels.map((c) => c.name), ["Tall", "Both"]);
  assert.equal(portrait.carousels[0].items[0].durationMs, 5000);
  assert.deepEqual(portrait.carousels[1].transition, { type: "slide-left", durationMs: 400 });
  assert.equal((await fetch(`${base}/api/v1/manifest?orientation=diagonal`, { headers: as(PLAYER) })).status, 400);
});

test("the manifest version changes with content and stays put otherwise", async () => {
  const media = (await upload("a.mp4")).body;
  const { body: carousel } = await createCarousel({ name: "C", items: [{ mediaId: media.id }] });
  const v1 = (await manifest("landscape")).version;
  assert.equal((await manifest("landscape")).version, v1);
  await fetch(`${base}/api/admin/carousels/${carousel.id}`, {
    method: "PUT",
    headers: { ...as(ADMIN), "Content-Type": "application/json" },
    body: JSON.stringify({ ...carousel, active: false }),
  });
  assert.notEqual((await manifest("landscape")).version, v1);
});

test("carousel validation explains what is wrong", async () => {
  const media = (await upload("a.mp4")).body;
  const cases = [
    [{ name: "", items: [] }, /name/],
    [{ name: "x", items: [{ mediaId: "nope" }] }, /mediaId/],
    [{ name: "x", orientation: "square", items: [] }, /orientation/],
    [{ name: "x", transition: { type: "spin", durationMs: 1 }, items: [] }, /transition\.type/],
    [{ name: "x", items: [{ mediaId: media.id, durationMs: 5 }] }, /durationMs/],
  ];
  for (const [body, pattern] of cases) {
    const { res, body: error } = await createCarousel(body);
    assert.equal(res.status, 400);
    assert.match(error.error, pattern);
  }
});

test("deleting media removes it from carousels and from disk", async () => {
  const a = (await upload("a.mp4")).body;
  const b = (await upload("b.mp4")).body;
  const { body: carousel } = await createCarousel({ name: "C", items: [{ mediaId: a.id }, { mediaId: b.id }] });
  assert.equal((await fetch(`${base}/api/admin/media/${a.id}`, { method: "DELETE", headers: as(ADMIN) })).status, 204);
  const left = await (await fetch(`${base}/api/admin/carousels/${carousel.id}`, { headers: as(ADMIN) })).json();
  assert.deepEqual(left.items.map((i) => i.mediaId), [b.id]);
  assert.equal((await fetch(`${base}/media/${a.id}.mp4`, { headers: as(PLAYER) })).status, 404);
});

test("media is served whole, by range, and with a validator", async () => {
  const media = (await upload("a.mp4", Buffer.from("0123456789"))).body;
  const url = `${base}/media/${media.id}.mp4`;
  const full = await fetch(url, { headers: as(PLAYER) });
  assert.equal(full.status, 200);
  assert.equal(full.headers.get("content-type"), "video/mp4");
  assert.equal(await full.text(), "0123456789");

  const part = await fetch(url, { headers: { ...as(PLAYER), Range: "bytes=2-5" } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("content-range"), "bytes 2-5/10");
  assert.equal(await part.text(), "2345");

  const tail = await fetch(url, { headers: { ...as(PLAYER), Range: "bytes=-3" } });
  assert.equal(await tail.text(), "789");
  assert.equal((await fetch(url, { headers: { ...as(PLAYER), Range: "bytes=50-" } })).status, 416);
  assert.equal((await fetch(url, { headers: { ...as(PLAYER), "If-None-Match": full.headers.get("etag") } })).status, 304);
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await fetch(`${url}?token=${PLAYER}`)).status, 200); // <video src> cannot send headers
  assert.equal((await fetch(`${base}/media/${media.id}.png`, { headers: as(PLAYER) })).status, 404);
});

test("WebSocket: hello on connect, update only to players the change affects", async () => {
  const media = (await upload("a.mp4")).body;
  const open = (orientation) =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(`${base.replace("http", "ws")}/ws?orientation=${orientation}&token=${PLAYER}`);
      const messages = [];
      ws.on("message", (m) => messages.push(JSON.parse(m.toString())));
      ws.on("open", () => resolve({ ws, messages }));
      ws.on("error", reject);
    });
  const wide = await open("landscape");
  const tall = await open("portrait");
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(wide.messages[0].type, "hello");

  await createCarousel({ name: "Wide", orientation: "landscape", items: [{ mediaId: media.id }] });
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(wide.messages.slice(1).map((m) => m.type), ["update"]);
  assert.equal(wide.messages[1].version, (await manifest("landscape")).version);
  assert.equal(tall.messages.length, 1, "a portrait player is not told about a landscape carousel");
  wide.ws.close();
  tall.ws.close();
});

test("WebSocket refuses a wrong token", async () => {
  const outcome = await new Promise((resolve) => {
    const ws = new WebSocket(`${base.replace("http", "ws")}/ws?orientation=landscape&token=bad`);
    ws.on("unexpected-response", (_req, res) => resolve(res.statusCode));
    ws.on("error", () => {});
  });
  assert.equal(outcome, 401);
});

test("data survives a restart", async () => {
  const media = (await upload("a.mp4")).body;
  await createCarousel({ name: "C", items: [{ mediaId: media.id }] });
  await app.close();
  app = await createApp({ dataDir: dir, adminToken: ADMIN, playerToken: PLAYER });
  const { port } = await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${port}`;
  assert.equal((await manifest("landscape")).carousels.length, 1);
});
