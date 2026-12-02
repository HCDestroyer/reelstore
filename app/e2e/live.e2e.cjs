// End-to-end test of live streams in the player: a real server, real ffmpeg sources and a real browser.
//   npm run build && npm run e2e:live      (needs Playwright, ffmpeg and `npm install` in ../server)
const { spawn, execFileSync } = require("node:child_process");
const { mkdirSync, mkdtempSync, readFileSync, existsSync } = require("node:fs");
const { createServer } = require("node:http");
const { tmpdir } = require("node:os");
const { join, resolve, extname } = require("node:path");
const { chromium } = require("playwright");

const SERVER_PORT = 8127;
const HLS_PORT = 8128;
const APP_PORT = 4175;
const RTMP_PORT = 19360;
const ADMIN = "admin-live";
const PLAYER = "player-live";
const api = `http://127.0.0.1:${SERVER_PORT}`;
const work = mkdtempSync(join(tmpdir(), "reelstore-live-e2e-"));
const children = [];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function assert(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`ok   ${message}`);
}
function start(cmd, args, options) {
  const child = spawn(cmd, args, { stdio: "ignore", ...options });
  children.push(child);
  return child;
}
async function waitFor(url) {
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await sleep(250);
  }
  throw new Error(`${url} did not come up`);
}
async function admin(path, method = "GET", body) {
  const res = await fetch(`${api}/api/admin/${path}`, {
    method,
    headers: { Authorization: `Bearer ${ADMIN}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

/** What is on screen right now: the kind of every visible slide (`image`, `video`, `stream`) and whether a stream is really playing. */
const screen = (page) =>
  page.evaluate(() => {
    const slides = [...document.querySelectorAll("[data-kind]")].filter((el) => getComputedStyle(el).visibility === "visible");
    return {
      kinds: slides.map((el) => el.getAttribute("data-kind")),
      streamPlaying: slides.some((el) => {
        const v = el.querySelector("video");
        return el.getAttribute("data-kind") === "stream" && v && v.readyState >= 2 && v.currentTime > 0.5 && !v.paused;
      }),
      screensaver: document.querySelector("[data-testid=screensaver-message]")?.textContent ?? null,
    };
  });

async function until(page, predicate, ms, what) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await screen(page);
    if (predicate(last)) return last;
    await sleep(250);
  }
  throw new Error(`FAIL: ${what} (last seen: ${JSON.stringify(last)})`);
}
async function seenOver(page, ms) {
  const seen = { image: 0, stream: 0, streamPlaying: 0, screensaver: new Set(), firstPlaying: null };
  const begin = Date.now();
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const s = await screen(page);
    for (const k of s.kinds) if (k in seen) seen[k]++;
    if (s.streamPlaying) {
      seen.streamPlaying++;
      seen.firstPlaying ??= { afterMs: Date.now() - begin, kinds: s.kinds, src: await page.evaluate(() => [...document.querySelectorAll("[data-kind=stream] video")].map((v) => ({ t: v.currentTime, rs: v.readyState, ended: v.ended, paused: v.paused }))) };
    }
    if (s.screensaver) seen.screensaver.add(s.screensaver);
    await sleep(200);
  }
  return seen;
}

(async () => {
  // ---- sources: a live HLS (served with CORS, like a camera's web server) and an RTMP "remote server"
  const hlsDir = join(work, "hls");
  mkdirSync(hlsDir);
  const testSource = ["-loglevel", "error", "-re", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=15", "-f", "lavfi", "-i", "sine=frequency=330", "-c:v", "libx264", "-preset", "ultrafast", "-tune", "zerolatency", "-g", "15", "-pix_fmt", "yuv420p", "-c:a", "aac"];
  start("ffmpeg", [...testSource, "-f", "hls", "-hls_time", "1", "-hls_list_size", "6", "-hls_flags", "delete_segments+omit_endlist", "-hls_segment_filename", "seg_%05d.ts", "index.m3u8"], { cwd: hlsDir });
  const types = { ".m3u8": "application/vnd.apple.mpegurl", ".ts": "video/mp2t" };
  createServer((req, res) => {
    const file = join(hlsDir, req.url.split("?")[0].slice(1));
    if (!file.startsWith(hlsDir) || !existsSync(file)) return void res.writeHead(404, { "Access-Control-Allow-Origin": "*" }).end();
    res.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" }).end(readFileSync(file));
  }).listen(HLS_PORT, "127.0.0.1");
  start("ffmpeg", [...testSource, "-f", "flv", "-listen", "1", `rtmp://127.0.0.1:${RTMP_PORT}/live/test`]);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=green:s=320x180", "-frames:v", "1", join(work, "still.png")]);

  start("node", ["src/index.js"], {
    cwd: resolve(__dirname, "../../server"),
    env: { ...process.env, PORT: String(SERVER_PORT), DATA_DIR: join(work, "data"), REELSTORE_ADMIN_TOKEN: ADMIN, REELSTORE_TOKEN: PLAYER, REELSTORE_ADMIN_PASSWORD: "live e2e password", PRIORITY_CHECK_SECONDS: "2" },
  });
  start("npx", ["vite", "preview", "--port", String(APP_PORT), "--strictPort"], { cwd: resolve(__dirname, "..") });
  await waitFor(`${api}/health`);
  await waitFor(`http://127.0.0.1:${APP_PORT}/`);
  for (let i = 0; i < 60 && !existsSync(join(hlsDir, "index.m3u8")); i++) await sleep(250);

  // ---- content
  const upload = await fetch(`${api}/api/admin/media?name=still.png`, { method: "PUT", headers: { Authorization: `Bearer ${ADMIN}` }, body: readFileSync(join(work, "still.png")) }).then((r) => r.json());
  const direct = await admin("streams", "POST", { name: "Camara HLS", url: `http://127.0.0.1:${HLS_PORT}/index.m3u8` });
  const converted = await admin("streams", "POST", { name: "Camara RTMP", url: `rtmp://127.0.0.1:${RTMP_PORT}/live/test` });
  const dead = await admin("streams", "POST", { name: "Camara caida", url: `rtmp://127.0.0.1:19399/none` });
  assert(direct.via === "direct" && converted.via === "server" && dead.via === "server", "the three sources are registered (HLS direct, RTMP and a dead one through the server)");
  const carousel = await admin("carousels", "POST", { name: "Vivo", orientation: "landscape", items: [{ streamId: direct.id }] });
  const setItems = (items) => admin(`carousels/${carousel.id}`, "PUT", { name: "Vivo", orientation: "landscape", transition: { type: "fade", durationMs: 300 }, items });

  const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  const page = await (await browser.newContext({ viewport: { width: 960, height: 540 } })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(
    ([serverUrl, token]) => {
      if (!localStorage.getItem("reelstore:settings")) {
        localStorage.setItem("reelstore:settings", JSON.stringify({ state: { serverUrl, token, orientation: "landscape", pollSeconds: 10, imageSeconds: 2 }, version: 1 }));
      }
    },
    [api, PLAYER],
  );
  await page.goto(`http://127.0.0.1:${APP_PORT}/`);

  // 1. An HLS camera, opened by the screen itself with hls.js.
  await until(page, (s) => s.kinds.includes("stream") && s.streamPlaying, 25_000, "the HLS camera plays");
  assert(true, "a live HLS stream plays in the player (opened directly by the screen)");
  const t1 = await page.evaluate(() => document.querySelector("[data-kind=stream] video").currentTime);
  await sleep(2500);
  const t2 = await page.evaluate(() => document.querySelector("[data-kind=stream] video").currentTime);
  assert(t2 > t1 + 1, `the picture keeps moving (${t1.toFixed(1)} s -> ${t2.toFixed(1)} s)`);
  await page.screenshot({ path: join(work, "stream-direct.png") });

  // 2. An RTMP camera: the server converts it, the screen plays the HLS the server makes.
  await setItems([{ streamId: converted.id }]);
  await until(page, (s) => s.streamPlaying, 40_000, "the RTMP camera plays through the server");
  assert(true, "an RTMP source is converted by the server and plays in the player");
  await page.screenshot({ path: join(work, "stream-rtmp.png") });

  // 3. A stream inside a loop: an image, then the camera for 4 s, then the image again.
  await setItems([{ mediaId: upload.id, durationMs: 2000 }, { streamId: direct.id, durationMs: 4000 }]);
  const mixed = await seenOver(page, 16_000);
  assert(mixed.image > 3 && mixed.stream > 3, "a playlist alternates between a file and a live stream");
  assert(mixed.streamPlaying > 2, "and the stream is really playing when it is its turn");

  // 4. One dead camera must not stop the loop.
  await setItems([{ mediaId: upload.id, durationMs: 2000 }, { streamId: dead.id }, { mediaId: upload.id, durationMs: 2000 }]);
  // An update never interrupts what is on screen, and the first time round the loop waits a little for the dead camera
  // before leaving it out (for a minute); let that settle, then check how the loop behaves.
  await sleep(16_000);
  const loop = await seenOver(page, 20_000);
  assert(loop.image > 20, `the loop keeps going while a camera is down (an image was on screen ${loop.image} times)`);
  assert(loop.streamPlaying === 0, `and the dead camera never shows as playing (${JSON.stringify(loop.firstPlaying)})`);

  // 5. Only a dead camera: the screensaver explains, never a frozen black screen.
  await setItems([{ streamId: dead.id }]);
  const s = await until(page, (x) => x.screensaver !== null, 40_000, "the screensaver appears for a camera that is down");
  assert(s.screensaver.includes("No se pudo reproducir"), "a lone dead camera shows the screensaver with the reason");

  // 6. It recovers by itself when the camera is back (here: the playlist is switched to a working one).
  await setItems([{ streamId: direct.id }]);
  await until(page, (x) => x.streamPlaying && x.screensaver === null, 40_000, "playback resumes after the camera is replaced");
  assert(true, "playback resumes and the screensaver goes away");

  // 7. Priority stream: the server designates it, the screen obeys, and gives the screen back.
  // The first RTMP source accepts one connection only (and was used above): a fresh one for the takeover.
  start("ffmpeg", [...testSource, "-f", "flv", "-listen", "1", `rtmp://127.0.0.1:${RTMP_PORT + 1}/live/test`]);
  const converted2 = await admin("streams", "POST", { name: "Camara RTMP 2", url: `rtmp://127.0.0.1:${RTMP_PORT + 1}/live/test` });
  const prio = (stream, priority) => admin(`streams/${stream.id}`, "PUT", { name: stream.name, url: stream.url, priority });
  await setItems([{ mediaId: upload.id, durationMs: 2000 }, { mediaId: upload.id, durationMs: 2000 }]);
  await until(page, (x) => x.kinds.includes("image") && !x.streamPlaying, 25_000, "the normal loop of images is on screen");
  await prio(converted2, { enabled: true, mode: "always", interrupt: "now", rank: 5 });
  await until(page, (x) => x.streamPlaying && !x.kinds.includes("image"), 40_000, "an 'always' priority (RTMP through the server) takes the screen at once");
  assert(true, "a priority stream takes over the screen, cutting the current item");
  const kept = await seenOver(page, 6000);
  assert(kept.image === 0 && kept.streamPlaying > 10, "and it stays: the loop does not come back while the priority is on");
  await prio(converted2, { enabled: false });
  await until(page, (x) => x.kinds.includes("image") && !x.streamPlaying, 25_000, "the loop comes back when the priority is withdrawn");
  assert(true, "withdrawing the priority gives the screen back to the playlist");

  // 'Only when live': a source that is down never takes over; one that is up does.
  await prio(dead, { enabled: true, mode: "live", interrupt: "now", rank: 9 });
  await sleep(1500); // the fade back from the previous takeover has finished
  const quiet = await seenOver(page, 8000);
  assert(quiet.stream === 0 && quiet.image > 10, "a 'when live' priority whose source is down leaves the playlist alone");
  await prio(dead, { enabled: false });
  await prio(direct, { enabled: true, mode: "live", interrupt: "now", rank: 5 });
  await until(page, (x) => x.streamPlaying && !x.kinds.includes("image"), 40_000, "a 'when live' priority takes over once its source is broadcasting");
  assert(true, "a 'when live' priority takes over when the server finds its source live");
  await prio(direct, { enabled: false });
  await until(page, (x) => x.kinds.includes("image") && !x.streamPlaying, 25_000, "back to the loop");

  // A priority that cannot be played falls back to the playlist instead of a frozen screen.
  await prio(dead, { enabled: true, mode: "always", interrupt: "now", rank: 5 });
  await sleep(2000);
  await until(page, (x) => x.kinds.includes("image") && x.screensaver === null, 45_000, "an unplayable priority gives the screen back to the playlist");
  assert(true, "a priority that fails to start falls back to the normal loop");
  await prio(dead, { enabled: false });

  // A screen that refuses priorities ignores them.
  await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem("reelstore:settings"));
    raw.state.acceptPriority = false;
    localStorage.setItem("reelstore:settings", JSON.stringify(raw));
  });
  await page.reload();
  await prio(direct, { enabled: true, mode: "always", interrupt: "now", rank: 5 });
  const refused = await seenOver(page, 10_000);
  assert(refused.streamPlaying === 0 && refused.image > 10, "a screen with 'accept priority' off keeps playing its own playlist");

  assert(errors.length === 0, `no uncaught page errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
  console.log(`screenshots in ${work}`);
  await browser.close();
})()
  .then(() => {
    children.forEach((c) => c.kill("SIGKILL"));
    process.exit(0);
  })
  .catch((error) => {
    console.error(error.message);
    children.forEach((c) => c.kill("SIGKILL"));
    process.exit(1);
  });
