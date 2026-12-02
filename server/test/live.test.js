import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chmodSync, existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.js";

const FAKE = fileURLToPath(new URL("./fake-ffmpeg.mjs", import.meta.url));
chmodSync(FAKE, 0o755);
const STATIC = "static-admin";
const PLAYER = "shared-player";

let dir, app, base, log, root;
const bearer = (t) => ({ Authorization: `Bearer ${t}` });
const call = async (token, path, method = "GET", body) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { ...bearer(token), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, headers: res.headers, body: res.status === 204 ? null : await res.json().catch(() => null) };
};
const admin = (path, method, body) => call(STATIC, `/api/admin/${path}`, method, body);
const login = async (username, password) => (await (await fetch(`${base}/api/admin/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password }) })).json()).token;
const ffmpegRuns = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const conversions = () => ffmpegRuns().filter((a) => a.includes("-hls_time"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function start(options = {}) {
  app = await createApp({ dataDir: dir, adminToken: STATIC, playerToken: PLAYER, adminUser: "root", adminPassword: "root password", ffmpegPath: FAKE, ...options });
  const { port } = await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${port}`;
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "reelstore-live-"));
  log = join(dir, "ffmpeg-calls.log");
  process.env.FAKE_FFMPEG_LOG = log;
  delete process.env.FAKE_FFMPEG_EXIT_AFTER_MS;
  await start();
  root = await login("root", "root password");
});
afterEach(async () => {
  delete process.env.FAKE_FFMPEG_EXIT_AFTER_MS;
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const rtmp = (name = "Entrada", extra = {}) => admin("streams", "POST", { name, url: "rtmp://source.example/live/key", ...extra });

// ------------------------------------------------------------------------------------------------ the stream entity

test("a stream is created with its protocol and how screens will get it", async () => {
  const a = (await rtmp()).body;
  assert.equal(a.protocol, "rtmp");
  assert.equal(a.via, "server", "a screen cannot open RTMP: the server converts it");
  const hls = (await admin("streams", "POST", { name: "Camara", url: "https://cdn.example/cam/index.m3u8" })).body;
  assert.equal(hls.protocol, "hls");
  assert.equal(hls.via, "direct", "HLS is opened by the screen itself");
  const mp4 = (await admin("streams", "POST", { name: "Video", url: "http://cam.example/stream.mp4" })).body;
  assert.equal(mp4.protocol, "http");
  assert.equal(mp4.via, "direct");
  const forced = (await admin("streams", "POST", { name: "HLS por el servidor", url: "https://cdn.example/cam/index.m3u8", mode: "server", transcode: true })).body;
  assert.equal(forced.via, "server");
  assert.equal(forced.transcode, true);
  assert.equal((await admin("streams")).body.length, 4);
});

test("addresses ffmpeg could abuse are refused, and so is anything that is not a stream address", async () => {
  const bad = [
    "file:///etc/passwd",
    "file://example.com/etc/passwd",
    "FILE://example.com/etc/passwd",
    "concat:/etc/passwd|/etc/shadow",
    "pipe:0",
    "data:text/plain;base64,AAAA",
    "subfile,,start,0,end,0,,:/etc/passwd",
    "javascript:alert(1)",
    "ftp://host/file",
    "rtmp://",
    "http://",
    "https://host/with space",
    "rtmp://host/\nsecond-line",
    "just text",
    "",
    "x".repeat(2100),
  ];
  for (const url of bad) {
    const r = await admin("streams", "POST", { name: "x", url });
    assert.equal(r.status, 400, `should refuse ${JSON.stringify(url).slice(0, 40)}`);
  }
  assert.equal((await admin("streams", "POST", { name: "x", url: "rtmp://h/a", mode: "direct" })).status, 400, "RTMP cannot be opened directly by a screen");
  assert.equal((await admin("streams", "POST", { name: "x", url: "rtmp://h/a", mode: "weird" })).status, 400);
  assert.equal((await admin("streams", "POST", { name: "x", url: "rtmp://h/a", transcode: "yes" })).status, 400);
  assert.equal((await admin("streams", "POST", { name: "  ", url: "rtmp://h/a" })).status, 400);
  assert.equal(ffmpegRuns().filter((a) => a.includes("-i")).length, 0, "nothing was ever handed to ffmpeg");
});

test("without ffmpeg, streams that need it are refused and the panel can tell why", async () => {
  await app.close();
  await start({ ffmpegPath: "/nonexistent/ffmpeg" });
  const refused = await admin("streams", "POST", { name: "x", url: "rtmp://h/a" });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /ffmpeg is not installed/);
  assert.equal((await admin("streams", "POST", { name: "hls", url: "https://cdn.example/a/index.m3u8" })).status, 201, "direct HLS needs nothing");
  assert.equal((await admin("streams/capabilities")).body.ffmpeg, false);
});

test("capabilities say what this ffmpeg can read", async () => {
  const caps = (await admin("streams/capabilities")).body;
  assert.equal(caps.ffmpeg, true);
  assert.deepEqual(caps.protocols, { rtmp: true, srt: true, rtsp: true });
  assert.equal(caps.maxStreams, 4);
});

test("only administrators add streams; people it is shared with see it without its password", async () => {
  const created = await admin("users", "POST", { username: "ana", name: "Ana", password: "ana-password" });
  const ana = await login("ana", "ana-password");
  assert.equal((await call(ana, "/api/admin/streams", "POST", { name: "x", url: "rtmp://h/a" })).status, 403);

  const s = (await admin("streams", "POST", { name: "Con clave", url: "rtmp://user:secret@source.example/live/key" })).body;
  assert.equal((await call(ana, "/api/admin/streams")).body.length, 0, "not shared yet: invisible");
  const group = (await admin("groups", "POST", { name: "G", memberIds: [created.body.id] })).body;
  await admin(`streams/${s.id}`, "PUT", { name: "Con clave", url: "rtmp://user:secret@source.example/live/key", groupIds: [group.id] });

  const seen = (await call(ana, "/api/admin/streams")).body[0];
  assert.equal(seen.canManage, false);
  assert.ok(!seen.url.includes("secret"), "the password is hidden");
  assert.ok((await admin("streams")).body[0].url.includes("secret"), "the owner still sees the real address");
  assert.equal((await call(ana, `/api/admin/streams/${s.id}`, "PUT", { name: "x", url: "rtmp://h/a" })).status, 403);
  assert.equal((await call(ana, `/api/admin/streams/${s.id}`, "DELETE")).status, 403);
});

// ------------------------------------------------------------------------------------------------ playlists and manifest

test("a playlist can mix files and streams; one item cannot be both", async () => {
  const file = (await fetch(`${base}/api/admin/media?name=a.png`, { method: "PUT", headers: bearer(STATIC), body: Buffer.from("png") }).then((r) => r.json()));
  const s = (await rtmp()).body;
  const ok = await admin("carousels", "POST", { name: "Mixta", items: [{ mediaId: file.id }, { streamId: s.id, durationMs: 20000 }] });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.items[1].stream.name, "Entrada");
  assert.equal(ok.body.items[0].stream, null);
  assert.equal((await admin("carousels", "POST", { name: "x", items: [{ mediaId: file.id, streamId: s.id }] })).status, 400);
  assert.equal((await admin("carousels", "POST", { name: "x", items: [{ streamId: "nope" }] })).status, 400);
});

test("screens that say they understand streams get them; older apps keep getting files only", async () => {
  const file = await fetch(`${base}/api/admin/media?name=a.png`, { method: "PUT", headers: bearer(STATIC), body: Buffer.from("png") }).then((r) => r.json());
  const converted = (await rtmp()).body;
  const direct = (await admin("streams", "POST", { name: "Directa", url: "https://cdn.example/cam/index.m3u8" })).body;
  await admin("carousels", "POST", {
    name: "Vivo",
    orientation: "landscape",
    items: [{ streamId: converted.id, durationMs: 30000 }, { mediaId: file.id }, { streamId: direct.id }],
  });
  await admin("carousels", "POST", { name: "SoloVivo", orientation: "landscape", items: [{ streamId: converted.id }] });

  const get = async (caps) => (await call(PLAYER, `/api/v1/manifest?orientation=landscape${caps ? `&caps=${caps}` : ""}`)).body;
  const old = await get("");
  assert.deepEqual(old.carousels.map((c) => c.name), ["Vivo"], "a playlist with only streams disappears for old apps");
  assert.deepEqual(old.carousels[0].items.map((i) => i.type), ["image"], "and the streams are left out of the others");

  const modern = await get("stream");
  assert.deepEqual(modern.carousels.map((c) => c.name), ["Vivo", "SoloVivo"]);
  const [viaServer, image, viaDirect] = modern.carousels[0].items;
  assert.equal(viaServer.type, "stream");
  assert.equal(viaServer.via, "server");
  assert.equal(viaServer.url, `/live/${converted.id}/index.m3u8`, "the screen only learns our address, never the source's");
  assert.equal(viaServer.durationMs, 30000);
  assert.equal(viaServer.protocol, "rtmp");
  assert.equal(image.type, "image");
  assert.equal(viaDirect.via, "direct");
  assert.equal(viaDirect.url, "https://cdn.example/cam/index.m3u8");
  assert.notEqual(old.version, modern.version);
});

test("deleting a stream removes it from every playlist", async () => {
  const s = (await rtmp()).body;
  const pl = (await admin("carousels", "POST", { name: "P", items: [{ streamId: s.id }] })).body;
  assert.equal((await admin(`streams/${s.id}`, "DELETE")).status, 204);
  assert.deepEqual((await admin(`carousels/${pl.id}`)).body.items, []);
  assert.equal((await admin("streams")).body.length, 0);
});

test("a stream that is part of a playlist someone else shares can be used there but not added to their own", async () => {
  const ana = (await admin("users", "POST", { username: "ana", name: "Ana", password: "ana-password" })).body;
  const anaToken = await login("ana", "ana-password");
  const group = (await admin("groups", "POST", { name: "G", memberIds: [ana.id] })).body;
  const s = (await rtmp()).body;
  const pl = (await admin("carousels", "POST", { name: "Compartida", groupIds: [group.id], items: [{ streamId: s.id }] })).body;
  // Ana edits the shared playlist and keeps the stream that was already there...
  const kept = await call(anaToken, `/api/admin/carousels/${pl.id}`, "PUT", { name: "Editada", items: [{ streamId: s.id, durationMs: 15000 }] });
  assert.equal(kept.status, 200);
  // ...but cannot put it in a playlist of her own.
  assert.equal((await call(anaToken, "/api/admin/carousels", "POST", { name: "Mia", items: [{ streamId: s.id }] })).status, 400);
  // The copy of a shared playlist only keeps what she can see.
  const copy = await call(anaToken, `/api/admin/carousels/${pl.id}/duplicate`, "POST", {});
  assert.deepEqual(copy.body.items, []);
});

// ------------------------------------------------------------------------------------------------ the gateway

test("the first request starts the conversion and returns a playlist; segments follow", async () => {
  const s = (await rtmp()).body;
  const res = await fetch(`${base}/live/${s.id}/index.m3u8`, { headers: bearer(PLAYER) });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/vnd.apple.mpegurl");
  assert.equal(res.headers.get("cache-control"), "no-store");
  const text = await res.text();
  assert.match(text, /^#EXTM3U/);
  const segment = text.split("\n").find((l) => l.startsWith("seg_"));
  const seg = await fetch(`${base}/live/${s.id}/${segment}`, { headers: bearer(PLAYER) });
  assert.equal(seg.status, 200);
  assert.equal(seg.headers.get("content-type"), "video/mp2t");
  assert.equal(new Uint8Array(await seg.arrayBuffer())[0], 0x47);
  assert.equal(conversions().length, 1);
  assert.equal(app.live.running, 1);
  await fetch(`${base}/live/${s.id}/index.m3u8`, { headers: bearer(PLAYER) });
  assert.equal(conversions().length, 1, "more viewers share the same conversion");
});

test("ffmpeg gets the address as an argument, never through a shell, with a protocol whitelist that excludes files", async () => {
  const s = (await rtmp("x", { transcode: true })).body;
  await fetch(`${base}/live/${s.id}/index.m3u8`, { headers: bearer(PLAYER) });
  const args = conversions()[0];
  assert.equal(args[args.indexOf("-i") + 1], "rtmp://source.example/live/key");
  const whitelist = args[args.indexOf("-protocol_whitelist") + 1].split(",");
  assert.ok(whitelist.includes("rtmp") && whitelist.includes("srt"));
  for (const forbidden of ["file", "concat", "pipe", "subfile", "data", "async", "cache"]) assert.ok(!whitelist.includes(forbidden), `${forbidden} must not be allowed`);
  assert.ok(args.includes("libx264"), "re-encode was requested");
  assert.ok(args.indexOf("-protocol_whitelist") < args.indexOf("-i"), "the whitelist applies to the input that follows");
});

test("the playlist carries the token on every segment when the screen authenticated with ?token=", async () => {
  const s = (await rtmp()).body;
  const text = await (await fetch(`${base}/live/${s.id}/index.m3u8?token=${PLAYER}`)).text();
  const lines = text.split("\n").filter((l) => l && !l.startsWith("#"));
  assert.ok(lines.length >= 1);
  for (const line of lines) assert.match(line, new RegExp(`^seg_\\d{5}\\.ts\\?token=${PLAYER}$`));
  const first = lines[0].replace(/\?.*/, "");
  assert.equal((await fetch(`${base}/live/${s.id}/${lines[0]}`)).status, 200, "and the segment address works as given");
  assert.ok(first.startsWith("seg_"));
});

test("the gateway only serves its own files, to authorised screens", async () => {
  const s = (await rtmp()).body;
  await fetch(`${base}/live/${s.id}/index.m3u8`, { headers: bearer(PLAYER) });
  assert.equal((await fetch(`${base}/live/${s.id}/index.m3u8`)).status, 401, "no token");
  assert.equal((await fetch(`${base}/live/${s.id}/index.m3u8`, { headers: bearer("wrong") })).status, 401);
  for (const name of ["..%2Fdb.json", "..%2F..%2Fetc%2Fpasswd", "index.m3u8x", "seg_1.ts", "seg_00001.ts.bak", "%2e%2e", "db.json"]) {
    const r = await fetch(`${base}/live/${s.id}/${name}`, { headers: bearer(PLAYER) });
    assert.equal(r.status, 404, name);
  }
  assert.equal((await fetch(`${base}/live/..%2F..%2Fx/index.m3u8`, { headers: bearer(PLAYER) })).status, 404);
  assert.equal((await fetch(`${base}/live/nope/index.m3u8`, { headers: bearer(PLAYER) })).status, 404);
  const direct = (await admin("streams", "POST", { name: "Directa", url: "https://cdn.example/a/index.m3u8" })).body;
  assert.equal((await fetch(`${base}/live/${direct.id}/index.m3u8`, { headers: bearer(PLAYER) })).status, 404, "streams opened by the screen itself are not served here");
});

test("a screen token can only watch streams in its own playlists", async () => {
  const withIt = (await rtmp("Con")).body;
  const without = (await rtmp("Sin")).body;
  const a = (await admin("carousels", "POST", { name: "A", items: [{ streamId: withIt.id }] })).body;
  const b = (await admin("carousels", "POST", { name: "B", items: [{ streamId: without.id }] })).body;
  const token = (await admin("tokens", "POST", { name: "Pantalla", carouselIds: [a.id] })).body.token;
  assert.equal((await fetch(`${base}/live/${withIt.id}/index.m3u8`, { headers: bearer(token) })).status, 200);
  assert.equal((await fetch(`${base}/live/${without.id}/index.m3u8`, { headers: bearer(token) })).status, 404);
  void b;
});

test("panel users can watch streams they can see, and only those", async () => {
  const ana = (await admin("users", "POST", { username: "ana", name: "Ana", password: "ana-password" })).body;
  const anaToken = await login("ana", "ana-password");
  const group = (await admin("groups", "POST", { name: "G", memberIds: [ana.id] })).body;
  const s = (await rtmp()).body;
  assert.equal((await fetch(`${base}/live/${s.id}/index.m3u8?token=${anaToken}`)).status, 404, "not shared");
  await admin(`streams/${s.id}`, "PUT", { name: "Entrada", url: "rtmp://source.example/live/key", groupIds: [group.id] });
  assert.equal((await fetch(`${base}/live/${s.id}/index.m3u8?token=${anaToken}`)).status, 200);
  assert.equal((await fetch(`${base}/live/${s.id}/index.m3u8?token=${root}`)).status, 200);
});

test("when the source fails the player is told to retry, and nothing is left running", async () => {
  const bad = (await admin("streams", "POST", { name: "Caida", url: "rtmp://source.example/fail" })).body;
  const res = await fetch(`${base}/live/${bad.id}/index.m3u8`, { headers: bearer(PLAYER) });
  assert.equal(res.status, 502);
  assert.equal(res.headers.get("retry-after"), "3");
  assert.match((await res.json()).error, /404 Not Found/, "the reason ffmpeg gave is passed on");
  assert.equal(app.live.running, 0);
});

test("at most N sources are converted at once", async () => {
  await app.close();
  await start({ liveMaxStreams: 1 });
  const one = (await rtmp("Uno")).body;
  const two = (await admin("streams", "POST", { name: "Dos", url: "rtmp://source.example/two" })).body;
  assert.equal((await fetch(`${base}/live/${one.id}/index.m3u8`, { headers: bearer(PLAYER) })).status, 200);
  const refused = await fetch(`${base}/live/${two.id}/index.m3u8`, { headers: bearer(PLAYER) });
  assert.equal(refused.status, 503);
  assert.match((await refused.json()).error, /limit 1/);
  assert.equal((await fetch(`${base}/live/${one.id}/index.m3u8`, { headers: bearer(PLAYER) })).status, 200, "the first one keeps working");
});

test("a conversion nobody watches is stopped and cleaned up", async () => {
  await app.close();
  await start({ liveIdleSeconds: 1 });
  const s = (await rtmp()).body;
  await fetch(`${base}/live/${s.id}/index.m3u8`, { headers: bearer(PLAYER) });
  assert.equal(app.live.running, 1);
  const workFolder = join(dir, "live", s.id);
  assert.ok(existsSync(workFolder));
  await sleep(2600);
  assert.equal(app.live.running, 0);
  assert.ok(!existsSync(workFolder), "its segments are removed");
  await fetch(`${base}/live/${s.id}/index.m3u8`, { headers: bearer(PLAYER) });
  assert.equal(conversions().length, 2, "a new viewer starts it again");
});

test("when the source drops, the next request reconnects", async () => {
  process.env.FAKE_FFMPEG_EXIT_AFTER_MS = "400";
  const s = (await rtmp()).body;
  assert.equal((await fetch(`${base}/live/${s.id}/index.m3u8`, { headers: bearer(PLAYER) })).status, 200);
  await sleep(900); // ffmpeg ended by itself
  delete process.env.FAKE_FFMPEG_EXIT_AFTER_MS;
  assert.equal((await fetch(`${base}/live/${s.id}/index.m3u8`, { headers: bearer(PLAYER) })).status, 200);
  assert.equal(conversions().length, 2, "a second ffmpeg took over");
});

test("changing a stream's address restarts its conversion with the new one", async () => {
  const s = (await rtmp()).body;
  await fetch(`${base}/live/${s.id}/index.m3u8`, { headers: bearer(PLAYER) });
  await admin(`streams/${s.id}`, "PUT", { name: "Entrada", url: "rtmp://other.example/live/key2" });
  await fetch(`${base}/live/${s.id}/index.m3u8`, { headers: bearer(PLAYER) });
  const runs = conversions();
  assert.equal(runs.length, 2);
  assert.equal(runs[1][runs[1].indexOf("-i") + 1], "rtmp://other.example/live/key2");
  assert.equal(app.live.running, 1, "the old one is gone");
});

test("deleting a stream stops its conversion", async () => {
  const s = (await rtmp()).body;
  await fetch(`${base}/live/${s.id}/index.m3u8`, { headers: bearer(PLAYER) });
  assert.equal(app.live.running, 1);
  await admin(`streams/${s.id}`, "DELETE");
  assert.equal(app.live.running, 0);
  assert.equal((await fetch(`${base}/live/${s.id}/index.m3u8`, { headers: bearer(PLAYER) })).status, 404);
});

test("the work folder is emptied when the server starts", async () => {
  const s = (await rtmp()).body;
  await fetch(`${base}/live/${s.id}/index.m3u8`, { headers: bearer(PLAYER) });
  await app.close();
  assert.ok(!existsSync(join(dir, "live", s.id)));
});

// ------------------------------------------------------------------------------------------------ "Probar"

test("testing a source reports success or the reason it failed (administrators only)", async () => {
  assert.deepEqual((await admin("streams/test", "POST", { url: "rtmp://source.example/ok" })).body, { ok: true });
  const bad = (await admin("streams/test", "POST", { url: "rtmp://source.example/bad" })).body;
  assert.equal(bad.ok, false);
  assert.match(bad.error, /Connection refused/);
  assert.equal((await admin("streams/test", "POST", { url: "file:///etc/passwd" })).status, 400, "the same address rules apply");

  const ana = (await admin("users", "POST", { username: "ana", name: "Ana", password: "ana-password" })).body;
  assert.ok(ana.id);
  assert.equal((await call(await login("ana", "ana-password"), "/api/admin/streams/test", "POST", { url: "rtmp://h/a" })).status, 403);
});

test("testing an HLS address checks that it really is a playlist", async () => {
  const source = createServer((req, res) => {
    if (req.url === "/ok.m3u8") return void res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" }).end("#EXTM3U\n#EXT-X-VERSION:3\n");
    if (req.url === "/page.m3u8") return void res.writeHead(200, { "Content-Type": "text/html" }).end("<html>not a playlist</html>");
    res.writeHead(404).end("no");
  });
  await new Promise((r) => source.listen(0, "127.0.0.1", r));
  const port = source.address().port;
  try {
    assert.deepEqual((await admin("streams/test", "POST", { url: `http://127.0.0.1:${port}/ok.m3u8` })).body, { ok: true });
    const html = (await admin("streams/test", "POST", { url: `http://127.0.0.1:${port}/page.m3u8` })).body;
    assert.equal(html.ok, false);
    assert.match(html.error, /not an HLS playlist/);
    const missing = (await admin("streams/test", "POST", { url: `http://127.0.0.1:${port}/none.m3u8` })).body;
    assert.equal(missing.ok, false);
    assert.match(missing.error, /404/);
    const down = (await admin("streams/test", "POST", { url: "http://127.0.0.1:1/x.m3u8" })).body;
    assert.equal(down.ok, false);
  } finally {
    source.close();
  }
});

test("streams survive a restart and keep their sharing", async () => {
  const group = (await admin("groups", "POST", { name: "G", memberIds: [] })).body;
  const s = (await rtmp("Persistente")).body;
  await admin(`streams/${s.id}`, "PUT", { name: "Persistente", url: "rtmp://source.example/live/key", groupIds: [group.id] });
  await app.close();
  await start();
  const again = (await admin("streams")).body[0];
  assert.equal(again.name, "Persistente");
  assert.deepEqual(again.groupIds, [group.id]);
});
