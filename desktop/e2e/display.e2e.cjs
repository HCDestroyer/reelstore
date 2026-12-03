// The desktop player on a virtual display (Xvfb, software OpenGL) against the real server: what is DRAWN is checked from the
// outside by grabbing the screen, so it covers libmpv, the OpenGL layers, the transitions and the sync together.
//
//   cargo build            (in desktop/)
//   node e2e/display.e2e.cjs
//
// Needs: Xvfb, ffmpeg (also used to grab the screen), libmpv, node. Skips with a note when one is missing.
const { spawn, spawnSync } = require("node:child_process");
const { mkdtempSync, rmSync, readFileSync, existsSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");

const ROOT = resolve(__dirname, "../..");
const BIN = join(ROOT, "desktop/target/debug/reelstore-desktop");
const W = 1280;
const H = 720;
const DISPLAY = ":" + (90 + (process.pid % 9));
const work = mkdtempSync(join(tmpdir(), "reelstore-display-"));
const children = [];
let failures = 0;

const have = (cmd, args = ["-version"]) => spawnSync(cmd, args, { stdio: "ignore" }).status === 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function check(ok, message) {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures += 1;
}

// ---------------------------------------------------------------------------------------------- media
function make(name, args) {
  const out = join(work, name);
  const r = spawnSync("ffmpeg", ["-loglevel", "error", "-y", ...args, out]);
  if (r.status !== 0) throw new Error(`ffmpeg failed for ${name}: ${r.stderr}`);
  return out;
}
// A black clip with a RED box in the top-left corner; a square picture with a GREEN box in its top-left corner.
const clip = () => make("clip.mp4", ["-f", "lavfi", "-i", "color=c=black:s=640x360:r=25,drawbox=x=0:y=0:w=100:h=60:color=red:t=fill", "-t", "4", "-pix_fmt", "yuv420p", "-c:v", "libx264"]);
const green = () => make("green.png", ["-f", "lavfi", "-i", "color=c=black:s=600x600,drawbox=x=0:y=0:w=100:h=100:color=green:t=fill", "-frames:v", "1"]);
const blue = () => make("blue.png", ["-f", "lavfi", "-i", "color=c=blue:s=1280x720", "-frames:v", "1"]);

// ---------------------------------------------------------------------------------------------- screen
/** One frame of the screen as raw RGB. */
function grab() {
  const r = spawnSync("ffmpeg", ["-loglevel", "error", "-f", "x11grab", "-video_size", `${W}x${H}`, "-i", DISPLAY, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: W * H * 4 });
  return r.stdout;
}
const px = (frame, x, y) => {
  const i = (y * W + x) * 3;
  return [frame[i], frame[i + 1], frame[i + 2]];
};
const isRed = ([r, g, b]) => r > 150 && g < 60 && b < 60;
const isGreen = ([r, g, b]) => g > 100 && r < 60 && b < 60;
const isBlue = ([r, g, b]) => b > 150 && r < 60 && g < 60;
const isBlack = ([r, g, b]) => r < 20 && g < 20 && b < 20;

async function waitFor(what, ms, test) {
  const started = Date.now();
  while (Date.now() - started < ms) {
    const frame = grab();
    if (frame && frame.length === W * H * 3 && test(frame)) return frame;
    await sleep(150);
  }
  check(false, `timed out waiting for: ${what}`);
  return null;
}

// ---------------------------------------------------------------------------------------------- main
function start(cmd, args, options = {}) {
  const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], ...options });
  children.push(child);
  return child;
}

async function main() {
  for (const [cmd, args] of [["Xvfb", ["-help"]], ["ffmpeg", ["-version"]]]) {
    if (!have(cmd, args)) return console.log(`skipped: ${cmd} is not installed`);
  }
  if (!existsSync(BIN)) return console.log(`skipped: build the player first (cargo build in desktop/): ${BIN}`);
  const { createApp } = await import(join(ROOT, "server/src/app.js"));
  const app = await createApp({ dataDir: join(work, "server"), adminToken: "admin-secret", playerToken: "player-secret", adminUser: "root", adminPassword: "x y z 1234" });
  const base = `http://127.0.0.1:${(await app.listen(0, "127.0.0.1")).port}`;
  const admin = { Authorization: "Bearer admin-secret" };
  const upload = async (name, file) => (await (await fetch(`${base}/api/admin/media?name=${name}`, { method: "PUT", headers: admin, body: readFileSync(file) })).json());
  const send = (method, path, body) => fetch(`${base}/api/admin/${path}`, { method, headers: { ...admin, "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
  const video = await upload("clip.mp4", clip());
  const picture = await upload("green.png", green());
  const carousel = await send("POST", "carousels", { name: "Demo", orientation: "any", items: [{ mediaId: video.id }, { mediaId: picture.id, durationMs: 5000 }], transition: { type: "fade", durationMs: 700 } });

  start("Xvfb", [DISPLAY, "-screen", "0", `${W}x${H}x24`]);
  await sleep(1200);
  const launch = (server) => start(BIN, ["--hwdec", "no", "--window", `${W}x${H}`, "--server", server, "--token", "player-secret", "--data-dir", join(work, "player"), "--settings", join(work, "player", "settings.json")], { env: { ...process.env, DISPLAY } });
  let player = launch(base);

  // 1. The video plays the right way up (the red box is in the TOP-left, as in the file) and fills the screen.
  const f1 = await waitFor("the video on screen", 25000, (f) => isRed(px(f, 20, 15)));
  if (f1) {
    check(isRed(px(f1, 20, 15)), "a video is drawn the right way up (red box top-left)");
    check(isBlack(px(f1, 20, H - 15)) && isBlack(px(f1, W - 15, H - 15)), "and nothing is drawn where the file is black");
  }

  // 2. Then the picture: shown whole (never cropped) with black bars, the green box in ITS top-left corner.
  const f2 = await waitFor("the picture on screen", 20000, (f) => isGreen(px(f, 300, 20)));
  if (f2) {
    check(isGreen(px(f2, 300, 20)), "a picture is drawn the right way up (green box top-left of the picture)");
    check(isBlack(px(f2, 100, 300)) && isBlack(px(f2, 1180, 300)), "and keeps its shape: black bars at the sides");
  }

  // 3. The change between them is a fade, not a cut: some frame has the green only partly there.
  let partial = false;
  const until = Date.now() + 14000;
  while (Date.now() < until && !partial) {
    const f = grab();
    const [r, g] = px(f, 300, 20);
    partial = g > 30 && g < 90 && r < 30;
    if (!partial) await sleep(40);
  }
  check(partial, "the change of item is a fade (a frame caught half-way)");

  // 4. A change in the panel is pushed: a new picture appears without restarting anything by hand.
  await send("PUT", `carousels/${carousel.id}`, { name: "Demo", orientation: "any", items: [{ mediaId: video.id }, { mediaId: (await upload("blue.png", blue())).id, durationMs: 5000 }] });
  const f4 = await waitFor("the pushed picture", 40000, (f) => isBlue(px(f, 640, 360)));
  check(!!f4, "a change made in the panel reaches the screen by itself");

  // 5. With no server at all the screen still plays what it stored.
  player.kill();
  await app.close();
  await sleep(800);
  player = launch("http://127.0.0.1:1");
  const f5 = await waitFor("stored content with no server", 25000, (f) => isRed(px(f, 20, 15)) || isBlue(px(f, 640, 360)));
  check(!!f5, "booting with no server plays the stored content");
}

main()
  .catch((e) => {
    console.error(e);
    failures += 1;
  })
  .finally(() => {
    for (const c of children) c.kill();
    try {
      rmSync(work, { recursive: true, force: true });
    } catch {}
    console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
    process.exit(failures === 0 ? 0 : 1);
  });
