import { test, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.js";
import { animateArgs, convertArgs, faststartArgs, isWebSafe, lightArgs, moovIsLast, parseDuration, parseFps, parseStreams } from "../src/media-convert.js";

const HEVC = `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'a.mov':
  Duration: 00:00:03.00, start: 0.000000, bitrate: 108 kb/s
  Stream #0:0[0x1](und): Video: hevc (Main) (hvc1 / 0x31637668), yuv420p(tv, progressive), 320x180, 98 kb/s, 25 fps, 25 tbr, 12800 tbn (default)
  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, mono, fltp, 69 kb/s (default)
At least one output file must be specified`;
const H264 = HEVC.replace("hevc (Main) (hvc1 / 0x31637668)", "h264 (High) (avc1 / 0x31637661)");
const PRORES = `  Stream #0:0[0x1](und): Video: prores (HQ) (apch / 0x68637061), yuv422p10le(tv, bt709, progressive), 1920x1080, 150 Mb/s, 25 fps
  Stream #0:1: Audio: pcm_s24le (in24 / 0x34326E69), 48000 Hz, stereo, s32 (24 bit)`;
const HIGH10 = H264.replace("yuv420p(tv", "yuv420p10le(tv");

test("ffmpeg's stream listing is read: codec, pixel format, size and audio", () => {
  assert.deepEqual(parseStreams(HEVC), { video: { codec: "hevc", pixFmt: "yuv420p", width: 320, height: 180, hasAlpha: false }, audio: "aac" });
  assert.deepEqual(parseStreams(PRORES), { video: { codec: "prores", pixFmt: "yuv422p10le", width: 1920, height: 1080, hasAlpha: false }, audio: "pcm_s24le" });
  assert.deepEqual(parseStreams("Stream #0:0: Audio: mp3, 44100 Hz"), { video: null, audio: "mp3" });
  assert.deepEqual(parseStreams("nothing useful"), { video: null, audio: null });
  const cover = "Stream #0:0: Video: mjpeg (Baseline), yuvj420p, 600x600 (attached pic)\n  Stream #0:1: Audio: mp3, 44100 Hz";
  assert.equal(parseStreams(cover).video, null, "a cover picture is not a video");
});

test("transparency is recognised: an alpha pixel format, or the WebM flag on a file that reads as plain yuv420p", () => {
  const prores4444 = "  Stream #0:0: Video: prores (4444) (ap4h / 0x68347061), yuva444p12le(bt709, progressive), 1920x1080, 25 fps";
  assert.equal(parseStreams(prores4444).video.hasAlpha, true, "ProRes 4444 from After Effects or Premiere");
  const webm = "  Stream #0:0: Video: vp9 (Profile 0), yuv420p(tv), 640x360, 25 fps\n    Metadata:\n      alpha_mode      : 1\n      DURATION        : 00:00:02.000\n  Stream #0:1: Audio: opus, 48000 Hz";
  assert.equal(parseStreams(webm).video.hasAlpha, true, "a WebM with alpha");
  const flagOfAnother = "  Stream #0:0: Video: vp9, yuv420p, 640x360\n  Stream #0:1: Audio: opus\n    Metadata:\n      alpha_mode      : 1";
  assert.equal(parseStreams(flagOfAnother).video.hasAlpha, false, "the flag belongs to its own stream only");
  for (const fmt of ["rgba", "bgra", "argb", "gbrap", "ya8"]) assert.equal(parseStreams(`  Stream #0:0: Video: png, ${fmt}, 10x10`).video.hasAlpha, true, fmt);
  assert.equal(parseStreams(H264).video.hasAlpha, false);
});

test("only what a browser can show is left alone: H.264 8-bit 4:2:0, VP8, VP9, AV1", () => {
  assert.equal(isWebSafe(parseStreams(H264)), true);
  assert.equal(isWebSafe(parseStreams(HEVC)), false, "HEVC: sound and no picture");
  assert.equal(isWebSafe(parseStreams(PRORES)), false);
  assert.equal(isWebSafe(parseStreams(HIGH10)), false, "10-bit H.264 is not shown either");
  assert.equal(isWebSafe(parseStreams(H264.replace("h264 (High) (avc1 / 0x31637661)", "vp9 (Profile 0)"))), true);
  assert.equal(isWebSafe({ video: null, audio: "aac" }), false);
});

test("the conversion is H.264 8-bit with even sides, AAC, the index first, and a file name is never read as an option", () => {
  const args = convertArgs("/data/media/a.mov", "/data/media/a.mp4.converting");
  assert.deepEqual(args.slice(args.indexOf("-c:v"), args.indexOf("-c:v") + 2), ["-c:v", "libx264"]);
  for (const needle of ["yuv420p", "aac", "+faststart", "mp4", "0:a:0?", "aresample=async=1:first_pts=0"]) assert.ok(args.includes(needle), needle);
  assert.ok(args.some((a) => a.startsWith("scale=trunc(iw/2)*2")));
  assert.equal(args[args.indexOf("-i") + 1], "/data/media/a.mov");
  assert.equal(args[args.length - 1], "/data/media/a.mp4.converting");
  assert.ok(args.every((a) => typeof a === "string"), "an argument array, never a shell line");
});

test("a video with transparency goes to VP9 with alpha in WebM, never to H.264 (which would paint the background black)", () => {
  const args = convertArgs("/m/a.mov", "/m/a.webm.converting", { alpha: true });
  assert.deepEqual(args.slice(args.indexOf("-c:v"), args.indexOf("-c:v") + 2), ["-c:v", "libvpx-vp9"]);
  assert.ok(args.includes("yuva420p") && args.includes("webm"));
  assert.ok(!args.includes("libx264") && !args.includes("yuv420p"));
  assert.equal(args[args.indexOf("-auto-alt-ref") + 1], "0", "what lets libvpx write the alpha plane");
});

// ------------------------------------------------------------------------------------------ with the real ffmpeg
const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;
let work;
let dir;
let app;
let base;
let token;
const clips = {};

before(async () => {
  if (!hasFfmpeg) return;
  work = await mkdtemp(join(tmpdir(), "reelstore-clips-"));
  const make = (name, video, extra = []) => {
    const out = join(work, name);
    const r = spawnSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=s=320x180:r=25", "-f", "lavfi", "-i", "sine=f=440:r=44100", "-t", "2", "-c:v", video, ...extra, "-c:a", "aac", "-shortest", out]);
    assert.equal(r.status, 0, String(r.stderr));
    clips[name] = out;
  };
  make("h264.mov", "libx264", ["-pix_fmt", "yuv420p"]);
  make("hevc.mov", "libx265", ["-pix_fmt", "yuv420p", "-tag:v", "hvc1"]);
  make("prores.mov", "prores_ks", ["-profile:v", "1"]);
  // Motion graphics: a red square on a see-through background, as ProRes 4444 with alpha.
  const alpha = join(work, "alpha.mov");
  const r = spawnSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=160x180:r=25", "-t", "2", "-vf", "format=rgba,pad=320:180:0:0:color=0x00000000,format=yuva444p10le", "-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le", alpha]);
  assert.equal(r.status, 0, String(r.stderr));
  clips["alpha.mov"] = alpha;
});

beforeEach(async () => {
  if (!hasFfmpeg) return;
  dir = await mkdtemp(join(tmpdir(), "reelstore-conv-"));
  app = await createApp({ dataDir: dir, adminToken: "static", adminUser: "root", adminPassword: "root password", playerToken: "player" });
  base = `http://127.0.0.1:${(await app.listen(0, "127.0.0.1")).port}`;
  token = "static";
});
afterEach(async () => {
  if (!hasFfmpeg) return;
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const upload = async (clip, name) => {
  const res = await fetch(`${base}/api/admin/media?name=${name}`, { method: "PUT", headers: { Authorization: `Bearer ${token}` }, body: await readFile(clips[clip]) });
  assert.equal(res.status, 201);
  return res.json();
};
const list = async () => (await (await fetch(`${base}/api/admin/media`, { headers: { Authorization: `Bearer ${token}` } })).json());
const settled = async (id, timeout = 60_000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const m = (await list()).find((x) => x.id === id);
    if (m && m.processing !== "converting" && m.codec !== undefined) return m;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("the conversion did not settle");
};

test("a .mov a browser cannot show (HEVC, ProRes) is converted to an H.264 MP4 that replaces it; H.264 is left alone", { skip: !hasFfmpeg, timeout: 120_000 }, async () => {
  const hevc = await upload("hevc.mov", "Mi video iPhone.mov");
  const prores = await upload("prores.mov", "camara.mov");
  const h264 = await upload("h264.mov", "bien.mov");
  const [h, p, g] = [await settled(hevc.id), await settled(prores.id), await settled(h264.id)];
  assert.equal(h.processing, null, JSON.stringify(h));
  assert.equal(h.filename, "Mi video iPhone.mp4");
  assert.equal(h.convertedFrom, "hevc");
  assert.notEqual(h.sha256, hevc.sha256, "the stored file changed, and so did its hash (screens download by it)");
  assert.equal(p.filename, "camara.mp4");
  assert.equal(p.convertedFrom, "prores");
  assert.equal(g.filename, "bien.mov", "a file a browser can show keeps its name and its codec");
  assert.equal(g.convertedFrom, undefined, "and is not re-encoded");
  assert.equal(await moovIsLast(join(dir, "media", `${h264.id}.mov`)), false, "but its index was moved to the front, so it starts playing at once");
  // The files: the converted one is there under its new extension, the original is gone, and what is served is the new file.
  const files = await readdir(join(dir, "media"));
  assert.ok(files.includes(`${hevc.id}.mp4`) && !files.includes(`${hevc.id}.mov`) && !files.some((f) => f.endsWith(".converting")), files.join(", "));
  const served = await fetch(`${base}/media/${hevc.id}.mp4`, { headers: { Authorization: "Bearer player" } });
  assert.equal(served.status, 200);
  assert.equal(served.headers.get("content-type"), "video/mp4");
  const bytes = Buffer.from(await served.arrayBuffer());
  assert.equal(bytes.length, h.size);
  // And it really is H.264 now.
  const probe = spawnSync("ffmpeg", ["-hide_banner", "-i", join(dir, "media", `${hevc.id}.mp4`)], { encoding: "utf8" });
  assert.match(probe.stderr, /Video: h264/);
  assert.match(probe.stderr, /yuv420p/);
  assert.match(probe.stderr, /Audio: aac/);
});

test("an animation with transparency is converted to WebM VP9 WITH its alpha, not to an MP4 with a black background", { skip: !hasFfmpeg, timeout: 120_000 }, async () => {
  const up = await upload("alpha.mov", "animacion.mov");
  let m;
  for (let i = 0; i < 300; i++) {
    m = (await list()).find((x) => x.id === up.id);
    if (m.filename === "animacion.webm" && m.processing !== "converting") break;
    await new Promise((res) => setTimeout(res, 200));
  }
  assert.equal(m.filename, "animacion.webm", JSON.stringify(m));
  assert.equal(m.alpha, true);
  assert.equal(m.convertedFrom, "prores");
  assert.equal(m.processingNote, null);
  const served = await fetch(`${base}/media/${up.id}.webm`, { headers: { Authorization: "Bearer player" } });
  assert.equal(served.headers.get("content-type"), "video/webm");
  // Decoded by libvpx (the decoder that reads the alpha plane), the first frame has an alpha channel and its right half is see-through.
  const frame = join(work, "frame.png");
  const r = spawnSync("ffmpeg", ["-loglevel", "error", "-y", "-c:v", "libvpx-vp9", "-i", join(dir, "media", `${up.id}.webm`), "-frames:v", "1", "-pix_fmt", "rgba", frame]);
  assert.equal(r.status, 0, String(r.stderr));
  const raw = spawnSync("ffmpeg", ["-loglevel", "error", "-i", frame, "-f", "rawvideo", "-pix_fmt", "rgba", "-"], { maxBuffer: 1 << 24 }).stdout;
  const px = (x, y) => [...raw.subarray((y * 320 + x) * 4, (y * 320 + x) * 4 + 4)];
  assert.ok(px(40, 90)[3] > 240 && px(40, 90)[0] > 200, `the red square is opaque and red: ${px(40, 90)}`);
  assert.ok(px(260, 90)[3] < 15, `the rest is see-through: ${px(260, 90)}`);
});

test("a video can be converted by hand, a picture cannot, and a stranger cannot", { skip: !hasFfmpeg, timeout: 60_000 }, async () => {
  const v = await upload("h264.mov", "otra.mov");
  await settled(v.id);
  const r = await fetch(`${base}/api/admin/media/${v.id}/convert`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
  assert.equal(r.status, 202);
  let after;
  for (let i = 0; i < 300; i++) {
    after = (await list()).find((x) => x.id === v.id);
    if (after.filename === "otra.mp4" && after.processing !== "converting") break;
    await new Promise((res) => setTimeout(res, 200));
  }
  assert.equal(after.filename, "otra.mp4", "forced: even a fine file is re-encoded");
  const pic = await fetch(`${base}/api/admin/media?name=x.png`, { method: "PUT", headers: { Authorization: `Bearer ${token}` }, body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==", "base64") });
  const png = await pic.json();
  assert.equal((await fetch(`${base}/api/admin/media/${png.id}/convert`, { method: "POST", headers: { Authorization: `Bearer ${token}` } })).status, 400);
  assert.equal((await fetch(`${base}/api/admin/media/${v.id}/convert`, { method: "POST" })).status, 401, "needs a session");
});

test("without ffmpeg the file is kept and marked, so the panel can say why it does not play", async () => {
  const d = await mkdtemp(join(tmpdir(), "reelstore-noffmpeg-"));
  const a = await createApp({ dataDir: d, adminToken: "static", adminUser: "root", adminPassword: "root password", playerToken: "player", ffmpegPath: "/nonexistent/ffmpeg" });
  const b = `http://127.0.0.1:${(await a.listen(0, "127.0.0.1")).port}`;
  try {
    await writeFile(join(d, "x.mov"), "not a real video");
    const res = await fetch(`${b}/api/admin/media?name=a.mov`, { method: "PUT", headers: { Authorization: "Bearer static" }, body: "not a real video" });
    const m = await res.json();
    let seen = m;
    for (let i = 0; i < 50 && seen.processing !== "unavailable"; i++) {
      await new Promise((r) => setTimeout(r, 100));
      seen = (await (await fetch(`${b}/api/admin/media`, { headers: { Authorization: "Bearer static" } })).json()).find((x) => x.id === m.id);
    }
    assert.equal(seen.processing, "unavailable");
    assert.equal(seen.filename, "a.mov", "kept as it was");
  } finally {
    await a.close();
    await rm(d, { recursive: true, force: true });
  }
});

test("the duration is read from ffmpeg's listing, and the animation arguments drop the sound and keep the alpha", () => {
  assert.equal(parseDuration(HEVC), 3);
  assert.equal(parseDuration("  Duration: 01:02:03.50, start"), 3723.5);
  assert.equal(parseDuration("nothing"), null);
  const args = animateArgs("/m/a.webm", "/m/a.webp.converting", { fps: 12, maxWidth: 800, loop: false });
  assert.ok(args.includes("-an") && args.includes("libwebp_anim"));
  assert.ok(args[args.indexOf("-vf") + 1].includes("fps=12") && args[args.indexOf("-vf") + 1].includes("min(800,iw)") && args[args.indexOf("-vf") + 1].includes("rgba"));
  assert.equal(args[args.indexOf("-loop") + 1], "1", "once");
  assert.equal(animateArgs("a", "b", { loop: true })[animateArgs("a", "b", { loop: true }).indexOf("-loop") + 1], "0", "forever");
});

test("a video becomes an animated WebP with its transparency, as a new picture; a picture cannot, and the video stays", { skip: !hasFfmpeg, timeout: 120_000 }, async () => {
  const up = await upload("alpha.mov", "logo.mov");
  await settled(up.id);
  const res = await fetch(`${base}/api/admin/media/${up.id}/animation`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ fps: 10 }) });
  assert.equal(res.status, 202);
  const made = await res.json();
  assert.equal(made.type, "image");
  assert.equal(made.animatedFrom, up.id);
  let m;
  for (let i = 0; i < 300; i++) {
    m = (await list()).find((x) => x.id === made.id);
    if (m.processing !== "converting") break;
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.equal(m.processing, null, JSON.stringify(m));
  assert.ok(m.size > 0 && /^[0-9a-f]{64}$/.test(m.sha256) && m.filename.endsWith(".webp"));
  assert.ok((await list()).some((x) => x.id === up.id), "the video is still there");
  const served = await fetch(`${base}/media/${made.id}.webp`, { headers: { Authorization: "Bearer player" } });
  assert.equal(served.status, 200);
  assert.equal(served.headers.get("content-type"), "image/webp");
  // The file is a lossless WebP (VP8L): this ffmpeg's lossy WebP loses the alpha channel. Its pixels are checked in Chromium by the e2e.
  const file = await readFile(join(dir, "media", `${made.id}.webp`));
  assert.equal(file.toString("latin1", 0, 4), "RIFF");
  assert.equal(file.toString("latin1", 8, 12), "WEBP");
  // (a clip that never changes collapses to one frame, stored as a plain lossless picture: still a WebP with its alpha inside)
  assert.ok(file.includes(Buffer.from("VP8L")), "lossless frames");
  // A picture cannot be animated.
  assert.equal((await fetch(`${base}/api/admin/media/${made.id}/animation`, { method: "POST", headers: { Authorization: `Bearer ${token}` } })).status, 400);
  assert.equal((await fetch(`${base}/api/admin/media/${up.id}/animation`, { method: "POST" })).status, 401);
});

test("an index at the end of an MP4 is found, and the copy that moves it to the front is a plain stream copy", { skip: !hasFfmpeg, timeout: 60_000 }, async () => {
  const slow = join(work, "slow.mp4");
  const mk = spawnSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=s=320x180:r=25", "-t", "2", "-c:v", "libx264", "-pix_fmt", "yuv420p", slow]);
  assert.equal(mk.status, 0, String(mk.stderr));
  assert.equal(await moovIsLast(slow), true, "ffmpeg writes the index last by default");
  const fast = join(work, "fast.mp4");
  assert.equal(spawnSync("ffmpeg", faststartArgs(slow, fast, "mp4")).status, 0);
  assert.equal(await moovIsLast(fast), false);
  const args = faststartArgs("/m/a.mp4", "/m/b", "mp4");
  assert.ok(args.includes("copy") && !args.includes("libx264"), "nothing is re-encoded");
  assert.equal(await moovIsLast(join(work, "does-not-exist.mp4")).catch(() => "missing"), "missing");
});

test("a light copy lowers the size to 720 p and the rate to 30 fps, never raises them", () => {
  assert.equal(parseFps(HEVC), 25);
  assert.equal(parseFps(PRORES), 25);
  assert.equal(parseFps("  Stream #0:0: Video: h264, yuv420p, 1920x1080, 59.94 fps, 60 tbr"), 59.94);
  assert.equal(parseFps("nothing"), null);
  const fast = lightArgs("/m/a.mp4", "/m/b", { fps: 60 });
  assert.ok(fast[fast.indexOf("-vf") + 1].includes("fps=30"), "a 60 fps source is brought to 30");
  const slow = lightArgs("/m/a.mp4", "/m/b", { fps: 25 });
  assert.ok(!slow[slow.indexOf("-vf") + 1].includes("fps="), "a 25 fps source keeps its rate");
  assert.ok(slow[slow.indexOf("-vf") + 1].includes("min(720,ih)"), "never taller than 720, and never made taller");
  for (const needle of ["libx264", "main", "2500k", "+faststart", "mp4"]) assert.ok(slow.includes(needle), needle);
});

test("a 1080p 50 fps video gets a light 720p copy as a new video; the original stays; a picture cannot", { skip: !hasFfmpeg, timeout: 120_000 }, async () => {
  const big = join(work, "big.mp4");
  const mk = spawnSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=s=1920x1080:r=50", "-f", "lavfi", "-i", "sine=f=440:r=44100", "-t", "2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", big]);
  assert.equal(mk.status, 0, String(mk.stderr));
  clips["big.mp4"] = big;
  const up = await upload("big.mp4", "pesado.mp4");
  await settled(up.id);
  const res = await fetch(`${base}/api/admin/media/${up.id}/light`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
  assert.equal(res.status, 202);
  const made = await res.json();
  assert.equal(made.type, "video");
  assert.equal(made.liteOf, up.id);
  let m;
  for (let i = 0; i < 400; i++) {
    m = (await list()).find((x) => x.id === made.id);
    if (m.processing !== "converting") break;
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.equal(m.processing, null, JSON.stringify(m));
  assert.ok(m.size > 0 && /^[0-9a-f]{64}$/.test(m.sha256) && m.filename.endsWith("-ligero.mp4"), JSON.stringify(m));
  assert.ok((await list()).some((x) => x.id === up.id), "the original is still there");
  const probe = spawnSync("ffmpeg", ["-hide_banner", "-i", join(dir, "media", `${made.id}.mp4`)], { encoding: "utf8" });
  assert.match(probe.stderr, /Video: h264 \(Main\)/);
  assert.match(probe.stderr, /1280x720/, "720 p");
  assert.ok(parseFps(probe.stderr) <= 30.5, `30 fps at most: ${parseFps(probe.stderr)}`);
  assert.match(probe.stderr, /Audio: aac/);
  assert.equal(await moovIsLast(join(dir, "media", `${made.id}.mp4`)), false, "starts at once");
  const pic = await fetch(`${base}/api/admin/media?name=x.png`, { method: "PUT", headers: { Authorization: `Bearer ${token}` }, body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==", "base64") });
  const png = await pic.json();
  assert.equal((await fetch(`${base}/api/admin/media/${png.id}/light`, { method: "POST", headers: { Authorization: `Bearer ${token}` } })).status, 400);
  assert.equal((await fetch(`${base}/api/admin/media/${up.id}/light`, { method: "POST" })).status, 401);
});
