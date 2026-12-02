// The live gateway against the real ffmpeg: real RTMP and SRT sources (ffmpeg itself plays the remote server) and a real
// HLS source. Skipped when ffmpeg is not installed. Each test checks that what the screens would download decodes.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.js";

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;
const ADMIN = "admin-token";
const PLAYER = "player-token";
let dir, app, base;
const children = [];

const auth = (t) => ({ Authorization: `Bearer ${t}` });
const createStream = async (body) =>
  (await (await fetch(`${base}/api/admin/streams`, { method: "POST", headers: { ...auth(ADMIN), "Content-Type": "application/json" }, body: JSON.stringify(body) })).json());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A "remote server": ffmpeg producing a test picture and waiting for the gateway to connect to it. */
function remoteSource(outputArgs) {
  const child = spawn(
    "ffmpeg",
    [
      "-loglevel", "error", "-re",
      "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=15",
      "-f", "lavfi", "-i", "sine=frequency=440",
      "-c:v", "libx264", "-preset", "ultrafast", "-tune", "zerolatency", "-g", "15", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "64k",
      ...outputArgs,
    ],
    { stdio: "ignore" },
  );
  children.push(child);
  return child;
}

/** Fetches the playlist through the gateway, then its first segment, and decodes it with ffmpeg. */
async function watch(streamId) {
  const res = await fetch(`${base}/live/${streamId}/index.m3u8?token=${PLAYER}`);
  assert.equal(res.status, 200, `playlist: ${await res.clone().text()}`);
  const playlist = await res.text();
  assert.match(playlist, /#EXTINF/);
  const segmentLine = playlist.split("\n").find((l) => l.startsWith("seg_"));
  const seg = await fetch(`${base}/live/${streamId}/${segmentLine}`);
  assert.equal(seg.status, 200);
  const file = join(dir, "decoded.ts");
  writeFileSync(file, Buffer.from(await seg.arrayBuffer()));
  const info = spawnSync("ffmpeg", ["-hide_banner", "-v", "error", "-i", file, "-f", "null", "-"], { encoding: "utf8" });
  assert.equal(info.status, 0, `the segment does not decode: ${info.stderr}`);
  const streams = spawnSync("ffmpeg", ["-hide_banner", "-i", file], { encoding: "utf8" }).stderr;
  assert.match(streams, /Video: h264/, "video is there");
  assert.match(streams, /Audio: aac/, "and audio, re-encoded to AAC");
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "reelstore-real-"));
  app = await createApp({ dataDir: dir, adminToken: ADMIN, playerToken: PLAYER, adminUser: "root", adminPassword: "root password" });
  const { port } = await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${port}`;
});
afterEach(async () => {
  for (const c of children.splice(0)) c.kill("SIGKILL");
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

test("an RTMP source is converted to HLS that decodes", { skip: !hasFfmpeg, timeout: 60_000 }, async () => {
  remoteSource(["-f", "flv", "-listen", "1", "rtmp://127.0.0.1:19350/live/test"]);
  await sleep(800); // the "remote server" must be listening before the gateway connects
  const stream = await createStream({ name: "RTMP", url: "rtmp://127.0.0.1:19350/live/test" });
  assert.equal(stream.via, "server");
  await watch(stream.id);
});

test("an SRT source is converted to HLS that decodes", { skip: !hasFfmpeg, timeout: 60_000 }, async () => {
  remoteSource(["-f", "mpegts", "srt://127.0.0.1:19351?mode=listener"]);
  await sleep(800);
  const stream = await createStream({ name: "SRT", url: "srt://127.0.0.1:19351" });
  assert.equal(stream.protocol, "srt");
  await watch(stream.id);
});

test("an HLS source can be re-served by the server (to hide its address or add CORS)", { skip: !hasFfmpeg, timeout: 60_000 }, async () => {
  const hlsDir = join(dir, "source-hls");
  const made = spawnSync("ffmpeg", [
    "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=15:duration=6", "-f", "lavfi", "-i", "sine=frequency=440:duration=6",
    "-c:v", "libx264", "-preset", "ultrafast", "-g", "15", "-pix_fmt", "yuv420p", "-c:a", "aac",
    "-f", "hls", "-hls_time", "1", "-hls_list_size", "0", "-hls_segment_filename", "source_%03d.ts", "index.m3u8",
  ], { cwd: (await import("node:fs")).mkdirSync(hlsDir, { recursive: true }) ?? hlsDir });
  assert.equal(made.status, 0, made.stderr?.toString());
  const origin = createServer((req, res) => {
    try {
      const data = readFileSync(join(hlsDir, req.url.slice(1)));
      res.writeHead(200, { "Content-Type": req.url.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : "video/mp2t" }).end(data);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((r) => origin.listen(0, "127.0.0.1", r));
  try {
    const stream = await createStream({ name: "HLS por el servidor", url: `http://127.0.0.1:${origin.address().port}/index.m3u8`, mode: "server" });
    assert.equal(stream.via, "server");
    await watch(stream.id);
  } finally {
    origin.close();
  }
});

test("a source that does not exist fails with ffmpeg's reason, quickly, and leaves nothing running", { skip: !hasFfmpeg, timeout: 60_000 }, async () => {
  const stream = await createStream({ name: "Caida", url: "rtmp://127.0.0.1:19399/live/none" });
  const res = await fetch(`${base}/live/${stream.id}/index.m3u8`, { headers: auth(PLAYER) });
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /could not read the stream/);
  assert.equal(app.live.running, 0);
});

test("testing a real source works (panel's Probar)", { skip: !hasFfmpeg, timeout: 60_000 }, async () => {
  remoteSource(["-f", "mpegts", "srt://127.0.0.1:19352?mode=listener"]);
  await sleep(800);
  const test = async (url) => (await (await fetch(`${base}/api/admin/streams/test`, { method: "POST", headers: { ...auth(ADMIN), "Content-Type": "application/json" }, body: JSON.stringify({ url }) })).json());
  assert.deepEqual(await test("srt://127.0.0.1:19352"), { ok: true });
  const bad = await test("rtmp://127.0.0.1:19398/nothing");
  assert.equal(bad.ok, false);
  assert.ok(bad.error.length > 0);
});
