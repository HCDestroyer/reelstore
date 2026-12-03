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
const BIN = process.env.REELSTORE_BIN || join(ROOT, "desktop/target/debug/reelstore-desktop");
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
const logs = [];
function start(cmd, args, options = {}) {
  const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], ...options });
  const keep = (d) => String(d).split("\n").filter((l) => l && !/libcuda|Loading failed|cuda\]|drmprime/.test(l)).forEach((l) => logs.push(l));
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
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
  const launch = (server) => start(BIN, ["--hwdec", "no", "--window", `${W}x${H}`, "--server", server, "--token", "player-secret", "--data-dir", join(work, "player"), "--settings", join(work, "player", "settings.json")], { env: { ...process.env, DISPLAY, REELSTORE_DEBUG: "1" } });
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
  const putAnswer = await send("PUT", `carousels/${carousel.id}`, { name: "Demo", orientation: "any", items: [{ mediaId: video.id }, { mediaId: (await upload("blue.png", blue())).id, durationMs: 5000 }] });
  const f4 = await waitFor("the pushed picture", 40000, (f) => isBlue(px(f, 640, 360)));
  check(!!f4, "a change made in the panel reaches the screen by itself");
  if (!f4) {
    const now = await (await fetch(`${base}/api/admin/carousels`, { headers: admin })).json();
    console.log("carousel on the server:", JSON.stringify(now[0].items.map((i) => i.media?.name ?? i.mediaId)), "| the PUT answered:", JSON.stringify(putAnswer).slice(0, 160));
    console.log(logs.filter((l) => l.startsWith("[debug]")).slice(-4).map((l) => l.replace(/ slot0=.*/, "")).join("\n"));
  }

  // 5. Five clicks in the top-right corner open the settings; with a PIN set they ask for it first, and a wrong PIN is refused.
  const hasXdotool = have("xdotool", ["version"]);
  const hasXtest = spawnSync("python3", ["-c", "import Xlib"], { stdio: "ignore" }).status === 0;
  if (hasXdotool || hasXtest) {
    const env = { ...process.env, DISPLAY };
    const helper = join(__dirname, "xtest.py");
    // xdotool when there is one, else the XTest helper next to this file (pip install python-xlib).
    const click = (x, y) => (hasXdotool ? spawnSync("xdotool", ["mousemove", String(x), String(y), "click", "1"], { env }) : spawnSync("python3", [helper, "click", String(x), String(y)], { env }));
    // No window manager here, so the window is given the keyboard focus by hand (a real desktop does it by itself).
    const focus = () => (hasXdotool ? spawnSync("xdotool", ["search", "--name", "^ReelStore$", "windowfocus"], { env }) : spawnSync("python3", [helper, "focus", "ReelStore"], { env }));
    const type = (text) => {
      focus();
      return hasXdotool ? spawnSync("xdotool", ["type", "--delay", "60", text], { env }) : spawnSync("python3", [helper, "type", text], { env });
    };
    const key = (k) => (hasXdotool ? spawnSync("xdotool", ["key", k], { env }) : spawnSync("python3", [helper, "key", k], { env }));
    const lavender = ([r, g, b]) => r > 225 && g > 220 && b > 240 && r < 252; // the settings page background (#F4F3FB)
    const corner = async () => { for (let i = 0; i < 5; i++) { click(W - 40, 30); await sleep(150); } };
    // No PIN yet: straight to the settings.
    await corner();
    const open1 = await waitFor("the settings", 8000, (f) => lavender(px(f, 900, 600)));
    check(!!open1, "five clicks in the corner open the settings");
    // Set a PIN from the file and look again: now the gesture asks for it.
    key("Escape");
    player.kill();
    await sleep(500);
    const settingsFile = join(work, "player", "settings.json");
    require("node:fs").writeFileSync(settingsFile, JSON.stringify({ pin: "4821" })); // address and token come from the command line
    player = launch(base);
    await waitFor("the player again", 25000, (f) => isRed(px(f, 20, 15)) || isGreen(px(f, 300, 20)) || isBlue(px(f, 640, 360)));
    await corner();
    await sleep(900); // the PIN pad is up (its card is white on the dim player)
    type("1111\n");
    await sleep(600);
    const stillLocked = grab();
    check(!lavender(px(stillLocked, 900, 600)), "a wrong PIN does not open the settings");
    type("4821\n");
    const open2 = await waitFor("the settings after the PIN", 8000, (f) => lavender(px(f, 900, 600)));
    check(!!open2, "the right PIN opens the settings");
    // Closing the app is behind the PIN too: Ctrl+Q asks, a wrong PIN keeps it running, the right one closes it.
    key("Escape");
    await sleep(300);
    const back = await waitFor("the player after the settings", 8000, () => true);
    void back;
    await new Promise((r) => (focus(), setTimeout(r, 200)));
    key("ctrl+q");
    await sleep(900);
    type("0000\n");
    await sleep(900);
    check(player.exitCode === null, "Ctrl+Q with a PIN set does not close the app on a wrong PIN");
    key("ctrl+q");
    await sleep(600);
    type("4821\n");
    await sleep(2500);
    check(player.exitCode !== null, "and the right PIN closes it");
    // 5b. The window buttons (full screen has no title bar): they appear in the top-left when the pointer reaches the top edge, and
    // Close closes. A window manager is needed for real full screen, so REELSTORE_BAR=1 asks for the bar as if there were one.
    require("node:fs").writeFileSync(settingsFile, JSON.stringify({}));
    player = start(BIN, ["--hwdec", "no", "--window", `${W}x${H}`, "--server", base, "--token", "player-secret", "--data-dir", join(work, "player"), "--settings", settingsFile], { env: { ...process.env, DISPLAY, REELSTORE_BAR: "1" } });
    await waitFor("the player for the window buttons", 25000, (f) => isRed(px(f, 20, 15)) || isGreen(px(f, 300, 20)) || isBlue(px(f, 640, 360)));
    const near = (f, x, y, test) => { for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) if (test(px(f, x + dx, y + dy))) return true; return false; };
    const redDot = ([r, g, b]) => r > 200 && g < 130 && b < 130;
    const greenDot = ([r, g, b]) => g > 150 && r < 90 && b < 110;
    click(300, 20);
    const bar = await waitFor("the window buttons", 6000, (f) => near(f, 31, 39, redDot) && near(f, 83, 39, greenDot));
    check(!!bar, "the window buttons (red close, yellow minimise, green back to a window) appear when the pointer reaches the top edge");
    click(31, 39);
    await sleep(2500);
    check(player.exitCode !== null, "the Close button closes the app");
  } else {
    console.log("skipped: neither xdotool nor python-xlib is installed (the corner gesture and the PIN)");
  }

  // 6. With no server at all the screen still plays what it stored.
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
    if (failures > 0) console.log("--- last lines of the player's output ---\n" + logs.slice(-25).join("\n"));
    for (const c of children) c.kill();
    try {
      rmSync(work, { recursive: true, force: true });
    } catch {}
    console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
    process.exit(failures === 0 ? 0 : 1);
  });
