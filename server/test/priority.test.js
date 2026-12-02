import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chmodSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { createApp } from "../src/app.js";
import { createPriorityWatcher } from "../src/priority-watch.js";
import { appliesTo, pickPriority } from "../src/priority.js";

const FAKE = fileURLToPath(new URL("./fake-ffmpeg.mjs", import.meta.url));
chmodSync(FAKE, 0o755);
const ADMIN = "static-admin";
const PLAYER = "shared-player";
const bearer = (t) => ({ Authorization: `Bearer ${t}` });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------------------------------------ the rules, as pure functions

const stream = (id, priority, createdAt = "2026-01-01T00:00:00Z") => ({ id, createdAt, url: "rtmp://h/a", mode: "auto", priority: { enabled: true, mode: "always", interrupt: "now", rank: 5, target: "all", tokenIds: [], ...priority } });

test("a priority reaches every screen, or only the screens of the tokens it names", () => {
  assert.equal(appliesTo(stream("a", {}), null), true, "target all includes the shared token");
  assert.equal(appliesTo(stream("a", { target: "tokens", tokenIds: ["t1"] }), "t1"), true);
  assert.equal(appliesTo(stream("a", { target: "tokens", tokenIds: ["t1"] }), "t2"), false);
  assert.equal(appliesTo(stream("a", { target: "tokens", tokenIds: ["t1"] }), null), false, "the shared token has no id to be listed");
  assert.equal(appliesTo(stream("a", { enabled: false }), "t1"), false);
  assert.equal(appliesTo({ id: "x", url: "rtmp://h/a" }, null), false, "streams from before priorities have none");
});

test("the highest rank wins; a tie goes to the oldest; 'live' ones count only while live", () => {
  const list = [stream("low", { rank: 2 }), stream("high", { rank: 8 }), stream("same-new", { rank: 8 }, "2026-02-01T00:00:00Z")];
  assert.equal(pickPriority(list, {}).id, "high");
  const liveOnly = [stream("quiet", { mode: "live", rank: 9 }), stream("always", { rank: 1 })];
  assert.equal(pickPriority(liveOnly, { isLive: () => false }).id, "always", "a 'live' priority that is not live does not take over");
  assert.equal(pickPriority(liveOnly, { isLive: (id) => id === "quiet" }).id, "quiet");
  assert.equal(pickPriority([stream("off", { enabled: false })], {}), null);
});

// ------------------------------------------------------------------------------------------------ the watcher, with a fake clock and probe

function watcherHarness({ failuresToDrop = 2, converting = false, demand = true } = {}) {
  let clock = 1_000_000;
  const db = { streams: [{ id: "s1", url: "https://cam.example/a.m3u8", mode: "auto", priority: { enabled: true, mode: "live" } }] };
  const calls = [];
  let answer = { ok: true };
  const changes = [];
  const watcher = createPriorityWatcher({
    db,
    live: { status: () => ({ running: converting, error: null }) },
    probe: async (s) => (calls.push(s.id), answer),
    onChange: () => changes.push(clock),
    hasDemand: () => demand,
    intervalMs: 1000,
    failuresToDrop,
    now: () => clock,
  });
  return { watcher, db, calls, changes, set: (a) => (answer = a), advance: (ms) => (clock += ms), close: () => watcher.close() };
}

test("a source becomes live after one good check and stops after two bad ones in a row", async () => {
  const h = watcherHarness();
  assert.equal(h.watcher.isLive("s1"), false, "unknown is not live");
  await h.watcher.tick();
  assert.equal(h.watcher.isLive("s1"), true);
  assert.equal(h.changes.length, 1);

  h.set({ ok: false, error: "refused" });
  h.advance(1000);
  await h.watcher.tick();
  assert.equal(h.watcher.isLive("s1"), true, "one failure is a hiccup, not the end");
  assert.equal(h.changes.length, 1, "nobody is told about a hiccup");
  h.advance(1000);
  await h.watcher.tick();
  assert.equal(h.watcher.isLive("s1"), false);
  assert.equal(h.watcher.state("s1").error, "refused");
  assert.equal(h.changes.length, 2);

  h.set({ ok: true });
  h.advance(1000);
  await h.watcher.tick();
  assert.equal(h.watcher.isLive("s1"), true, "and it comes back after a single good check");
  h.close();
});

test("a good check between failures resets the count", async () => {
  const h = watcherHarness();
  await h.watcher.tick();
  for (const ok of [false, true, false, true, false]) {
    h.set({ ok });
    h.advance(1000);
    await h.watcher.tick();
  }
  assert.equal(h.watcher.isLive("s1"), true, "never two bad checks in a row");
  h.close();
});

test("nothing is probed while nobody is watching, and requests make it check", async () => {
  const h = watcherHarness({ demand: false });
  await h.watcher.tick();
  assert.equal(h.calls.length, 0, "an idle server never probes cameras");
  h.watcher.markDemand();
  await h.watcher.tick();
  assert.equal(h.calls.length, 1);
  h.advance(100);
  await h.watcher.tick();
  assert.equal(h.calls.length, 1, "kicked too soon: the last answer is recent enough");
  h.advance(1000);
  await h.watcher.tick();
  assert.equal(h.calls.length, 2);
  h.advance(91_000); // the demand expired
  await h.watcher.tick();
  assert.equal(h.calls.length, 2);
  h.close();
});

test("a source already being converted for a screen is live without a second connection", async () => {
  const h = watcherHarness({ converting: true });
  h.db.streams[0].url = "rtmp://h/a";
  await h.watcher.tick();
  assert.equal(h.calls.length, 0, "many sources accept only one reader");
  assert.equal(h.watcher.isLive("s1"), true);
  h.close();
});

test("only 'live' priorities are watched, a failing probe is just 'not live', and forgetting resets what was known", async () => {
  const h = watcherHarness();
  h.db.streams.push({ id: "s2", url: "rtmp://h/b", mode: "auto", priority: { enabled: true, mode: "always" } }, { id: "s3", url: "rtmp://h/c", mode: "auto" });
  await h.watcher.tick();
  assert.deepEqual(h.calls, ["s1"], "'always' and no-priority streams are never probed");
  h.watcher.forget("s1");
  assert.equal(h.watcher.isLive("s1"), false);
  h.close();
});

// ------------------------------------------------------------------------------------------------ the server

let dir, app, base, log, camera, cameraUp;
const call = async (token, path, method = "GET", body) => {
  const res = await fetch(`${base}${path}`, { method, headers: { ...bearer(token), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: res.status, body: res.status === 204 ? null : await res.json().catch(() => null) };
};
const admin = (path, method, body) => call(ADMIN, `/api/admin/${path}`, method, body);
const manifest = async (token, caps) => (await call(token, `/api/v1/manifest?orientation=landscape${caps ? `&caps=${caps}` : ""}`)).body;
let cameraPort;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "reelstore-priority-"));
  log = join(dir, "ffmpeg.log");
  process.env.FAKE_FFMPEG_LOG = log;
  cameraUp = true;
  // A "camera": a web server with an HLS playlist that can be switched off.
  camera = createServer((req, res) => (cameraUp ? res.writeHead(200).end("#EXTM3U\n#EXT-X-VERSION:3\n") : res.writeHead(503).end("down")));
  await new Promise((r) => camera.listen(0, "127.0.0.1", r));
  cameraPort = camera.address().port;
  app = await createApp({ dataDir: dir, adminToken: ADMIN, playerToken: PLAYER, adminUser: "root", adminPassword: "root password", ffmpegPath: FAKE, priorityCheckSeconds: 0.2, priorityFailuresToDrop: 2 });
  const { port } = await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${port}`;
});
afterEach(async () => {
  camera.close();
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const cameraUrl = () => `http://127.0.0.1:${cameraPort}/cam.m3u8`;
const newStream = async (name, extra = {}) => (await admin("streams", "POST", { name, url: cameraUrl(), ...extra })).body;
const setPriority = (s, priority) => admin(`streams/${s.id}`, "PUT", { name: s.name, url: s.url, priority });

test("a stream starts without priority, and the setting is validated", async () => {
  const s = await newStream("Evento");
  assert.deepEqual(s.priority, { enabled: false, mode: "live", interrupt: "now", rank: 5, target: "all", tokenIds: [] });
  const bad = [
    [{ enabled: "yes" }, /enabled/],
    [{ mode: "sometimes" }, /mode/],
    [{ interrupt: "never" }, /interrupt/],
    [{ rank: 0 }, /rank/],
    [{ rank: 10 }, /rank/],
    [{ rank: 2.5 }, /rank/],
    [{ target: "everyone" }, /target/],
    [{ target: "tokens", tokenIds: ["nope"] }, /tokenIds/],
  ];
  for (const [priority, pattern] of bad) {
    const r = await setPriority(s, priority);
    assert.equal(r.status, 400, JSON.stringify(priority));
    assert.match(r.body.error, pattern);
  }
  const ok = await setPriority(s, { enabled: true, mode: "always", interrupt: "after-item", rank: 8 });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body.priority, { enabled: true, mode: "always", interrupt: "after-item", rank: 8, target: "all", tokenIds: [] });
  // Editing the stream without sending a priority keeps it.
  const renamed = await admin(`streams/${s.id}`, "PUT", { name: "Evento 2", url: s.url });
  assert.equal(renamed.body.priority.enabled, true);
  assert.equal(renamed.body.priority.rank, 8);
});

test("only apps that ask for priorities get one; older apps see exactly what they always saw", async () => {
  const s = await newStream("Evento");
  await setPriority(s, { enabled: true, mode: "always" });
  const plain = await manifest(PLAYER, "");
  const streamsOnly = await manifest(PLAYER, "stream");
  const modern = await manifest(PLAYER, "stream,priority");
  assert.equal("priority" in plain, false);
  assert.equal("priority" in streamsOnly, false, "an app that knows streams but not priorities is not given one");
  assert.equal(modern.priority.id, s.id);
  assert.equal(plain.version, (await manifest(PLAYER, "")).version);
  // The version an old app sees does not change just because a priority exists.
  const before = (await manifest(PLAYER, "")).version;
  await setPriority(s, { enabled: false });
  assert.equal((await manifest(PLAYER, "")).version, before);
});

test("the manifest says how to open the priority stream and how it takes the screen", async () => {
  const direct = await newStream("Directa");
  await setPriority(direct, { enabled: true, mode: "always", interrupt: "after-item", rank: 7 });
  const p = (await manifest(PLAYER, "stream,priority")).priority;
  assert.equal(p.via, "direct");
  assert.equal(p.url, cameraUrl());
  assert.equal(p.interrupt, "after-item");
  assert.equal(p.rank, 7);
  assert.equal(p.type, "stream");

  const converted = (await admin("streams", "POST", { name: "RTMP", url: "rtmp://source.example/live/k" })).body;
  await setPriority(converted, { enabled: true, mode: "always", rank: 9 });
  const q = (await manifest(PLAYER, "stream,priority")).priority;
  assert.equal(q.id, converted.id, "the higher rank wins");
  assert.equal(q.via, "server");
  assert.equal(q.url, `/live/${converted.id}/index.m3u8`, "through the server the source's own address is never revealed");
});

test("with no priority the field is null, so the app can tell 'none' from 'old server'", async () => {
  assert.equal((await manifest(PLAYER, "stream,priority")).priority, null);
});

test("a priority aimed at some screens only reaches those", async () => {
  const a = (await admin("tokens", "POST", { name: "A", carouselIds: null })).body;
  const b = (await admin("tokens", "POST", { name: "B", carouselIds: null })).body;
  const s = await newStream("Solo A");
  await setPriority(s, { enabled: true, mode: "always", target: "tokens", tokenIds: [a.id] });
  const seenBy = async (t) => (await manifest(t, "stream,priority")).priority?.id ?? null;
  assert.equal(await seenBy(a.token), s.id);
  assert.equal(await seenBy(b.token), null);
  assert.equal(await seenBy(PLAYER), null, "nor the shared token");
  await setPriority(s, { enabled: true, mode: "always", target: "all" });
  assert.equal(await seenBy(b.token), s.id);
  assert.equal(await seenBy(PLAYER), s.id);
});

test("deleting a screen token removes it from the priority targets", async () => {
  const a = (await admin("tokens", "POST", { name: "A", carouselIds: null })).body;
  const s = await newStream("Solo A");
  await setPriority(s, { enabled: true, target: "tokens", tokenIds: [a.id] });
  await admin(`tokens/${a.id}`, "DELETE");
  assert.deepEqual((await admin("streams")).body[0].priority.tokenIds, []);
});

test("a screen can watch the priority stream it is told about, even if it is in none of its playlists", async () => {
  const a = (await admin("tokens", "POST", { name: "A", carouselIds: [] })).body; // plays nothing from playlists
  const converted = (await admin("streams", "POST", { name: "RTMP", url: "rtmp://source.example/live/k" })).body;
  assert.equal((await fetch(`${base}/live/${converted.id}/index.m3u8`, { headers: bearer(a.token) })).status, 404, "not a priority yet");
  await setPriority(converted, { enabled: true, mode: "always" });
  assert.equal((await fetch(`${base}/live/${converted.id}/index.m3u8`, { headers: bearer(a.token) })).status, 200);
  await setPriority(converted, { enabled: true, mode: "always", target: "tokens", tokenIds: [] });
  assert.equal((await fetch(`${base}/live/${converted.id}/index.m3u8`, { headers: bearer(a.token) })).status, 404, "aimed at nobody: back to not allowed");
});

test("a 'when live' priority takes over once the source is up, and gives the screen back when it goes down", async () => {
  const s = await newStream("En vivo");
  await setPriority(s, { enabled: true, mode: "live" });
  cameraUp = false;
  assert.equal((await manifest(PLAYER, "stream,priority")).priority, null, "the source is down");
  await sleep(700);
  assert.equal((await manifest(PLAYER, "stream,priority")).priority, null, "and stays ignored");
  assert.equal((await admin("streams")).body[0].priorityState.live, false);

  cameraUp = true;
  await sleep(700);
  assert.equal((await manifest(PLAYER, "stream,priority")).priority?.id, s.id, "the source came up");
  assert.equal((await admin("streams")).body[0].priorityState.live, true);

  cameraUp = false;
  await sleep(1000); // two bad checks in a row
  assert.equal((await manifest(PLAYER, "stream,priority")).priority, null, "the source went down: the screen is free again");
});

test("connected screens are told the moment a priority starts or ends", async () => {
  const s = await newStream("En vivo");
  cameraUp = false;
  await setPriority(s, { enabled: true, mode: "live" });
  const ws = new WebSocket(`${base.replace("http", "ws")}/ws?orientation=landscape&caps=stream,priority&token=${PLAYER}`);
  const messages = [];
  ws.on("message", (m) => messages.push(JSON.parse(m.toString())));
  await new Promise((resolve) => ws.on("open", resolve));
  await sleep(500);
  assert.deepEqual(messages.map((m) => m.type), ["hello"]);

  cameraUp = true;
  await sleep(900);
  assert.deepEqual(messages.map((m) => m.type), ["hello", "update"], "the source came up");
  cameraUp = false;
  await sleep(1200);
  assert.deepEqual(messages.map((m) => m.type), ["hello", "update", "update"], "and went down");
  const versions = new Set(messages.filter((m) => m.version).map((m) => m.version));
  assert.equal(versions.size, 2, "with the priority and without it; when it ends the screen is back on the very first version");
  const [hello, up, down] = messages.map((m) => m.version);
  assert.notEqual(hello, up);
  assert.equal(down, hello);
  ws.close();
});

test("an old app connected by WebSocket is not bothered by priorities", async () => {
  const s = await newStream("En vivo");
  await setPriority(s, { enabled: true, mode: "always" });
  const ws = new WebSocket(`${base.replace("http", "ws")}/ws?orientation=landscape&token=${PLAYER}`);
  const messages = [];
  ws.on("message", (m) => messages.push(JSON.parse(m.toString())));
  await new Promise((resolve) => ws.on("open", resolve));
  await setPriority(s, { enabled: false });
  await sleep(300);
  assert.deepEqual(messages.map((m) => m.type), ["hello"], "its manifest did not change, so it is not told");
  ws.close();
});

test("an idle server does not probe cameras", async () => {
  const s = await newStream("En vivo");
  let hits = 0;
  camera.removeAllListeners("request");
  camera.on("request", (_req, res) => (hits++, res.writeHead(200).end("#EXTM3U\n")));
  await setPriority(s, { enabled: true, mode: "live" });
  hits = 0;
  await sleep(900);
  assert.equal(hits, 0, "no screen is connected or asking");
  await manifest(PLAYER, "stream,priority");
  await sleep(500);
  assert.ok(hits >= 1, "a screen asked: now it checks");
});

test("a stream's priority survives a restart", async () => {
  const s = await newStream("Persistente");
  await setPriority(s, { enabled: true, mode: "always", interrupt: "after-item", rank: 3 });
  await app.close();
  app = await createApp({ dataDir: dir, adminToken: ADMIN, playerToken: PLAYER, adminUser: "root", adminPassword: "root password", ffmpegPath: FAKE });
  const { port } = await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${port}`;
  assert.deepEqual((await admin("streams")).body[0].priority, { enabled: true, mode: "always", interrupt: "after-item", rank: 3, target: "all", tokenIds: [] });
});
