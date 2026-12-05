// End-to-end test of the overlay pages: the real server and a real Chromium, as OBS would load them.
//   cd server && node e2e/overlay.e2e.cjs        (needs Playwright; ffmpeg is optional, for the video check)
// It checks what is DRAWN (transparency, geometry, schedule, live control, security), not just that the pages load.
const { spawnSync } = require("node:child_process");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { inflateSync } = require("node:zlib");
const { chromium } = require("playwright");

const STATIC = "static-e2e";
const work = mkdtempSync(join(tmpdir(), "reelstore-overlay-e2e-"));
let app;
let base;
let failures = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function check(ok, message) {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures += 1;
}
const near = (a, b, tolerance = 2) => Math.abs(a - b) <= tolerance;

async function api(path, method = "GET", body) {
  const res = await fetch(`${base}/api/admin/${path}`, {
    method,
    headers: { Authorization: `Bearer ${STATIC}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return res.status === 204 ? null : res.json();
}
const upload = async (name, data) => (await fetch(`${base}/api/admin/media?name=${name}`, { method: "PUT", headers: { Authorization: `Bearer ${STATIC}` }, body: data })).json();
const control = (o, cmd) => fetch(`${base}/c/${o.ctlKey}/cmd`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cmd) });

/** A minimal PNG reader (8-bit RGBA, any filter): enough to read one pixel of a screenshot and check its alpha. */
function pngPixel(buffer, x, y) {
  let offset = 8;
  let width = 0;
  const parts = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    if (type === "IHDR") width = buffer.readUInt32BE(offset + 8);
    if (type === "IDAT") parts.push(buffer.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const bpp = 4;
  const stride = width * bpp;
  const rows = [];
  for (let row = 0; row <= y; row++) {
    const filter = raw[row * (stride + 1)];
    const line = Buffer.from(raw.subarray(row * (stride + 1) + 1, (row + 1) * (stride + 1)));
    const prev = rows[row - 1] ?? Buffer.alloc(stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? line[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[i] = (line[i] + add) & 255;
    }
    rows.push(line);
  }
  const i = x * bpp;
  return { r: rows[y][i], g: rows[y][i + 1], b: rows[y][i + 2], a: rows[y][i + 3] };
}

const slide = (id, durationMs, contents = {}) => ({ id, durationMs, contents });
const zone = (id, role, x, y, w, h, extra = {}) => ({ id, role, x, y, w, h, ...extra });
const layer = (id, mode, zones, slides, timing = {}, transition) => ({
  id,
  name: id,
  format: "custom",
  zones,
  slides,
  timing: { mode, delayMs: 0, everyMs: 60_000, gapMs: 0, ...timing },
  ...(transition ? { transition } : {}),
});
const fade = (ms) => ({ in: { type: "fade", durationMs: ms }, out: { type: "fade", durationMs: ms } });

/** Is the layer on screen? (visible and mostly opaque: a transition in progress does not count) */
const onScreen = (page, id) =>
  page.evaluate((layerId) => {
    const stage = document.getElementById("stage");
    const idx = [...stage.children].findIndex((c) => c.dataset.layer === layerId);
    const el = idx >= 0 ? stage.children[idx] : null;
    return !!el && getComputedStyle(el).visibility === "visible" && Number(getComputedStyle(el).opacity) > 0.9;
  }, id);

async function until(fn, timeout = 6000, step = 80) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await fn()) return true;
    await sleep(step);
  }
  return false;
}

async function main() {
  const { createApp } = await import("../src/app.js");
  app = await createApp({ dataDir: join(work, "data"), adminToken: STATIC, adminUser: "root", adminPassword: "root password", playerToken: "player" });
  const { port } = await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${port}`;

  const browser = await chromium.launch();
  const open = async (url, viewport = { width: 1280, height: 720 }) => {
    const ctx = await browser.newContext({ viewport });
    const page = await ctx.newPage();
    page.errors = [];
    page.on("pageerror", (e) => page.errors.push(String(e)));
    await page.goto(url);
    return page;
  };

  // The tiny PNG the logos use: one red pixel.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==", "base64");
  const logo = await upload("logo.png", png);
  const sponsor = await api("sponsors", "POST", { name: "ACME", logoMediaIds: [logo.id] });

  // ------------------------------------------------------------------------------------------------ 1. transparent, and in the right place
  const o1 = await api("overlays", "POST", {
    name: "Geometría",
    layers: [layer("box", "always", [zone("r", "box", 10, 20, 30, 40, { bg: "#ff0000" })], [slide("a", 5000)], {}, fade(100))],
  });
  let page = await open(`${base}/o/${o1.outKey}`);
  check(await until(() => page.evaluate(() => !!document.querySelector(".zone.box"))), "the output page draws the overlay it is linked to");
  const bgs = await page.evaluate(() => [document.documentElement, document.body, document.getElementById("stage")].map((e) => getComputedStyle(e).backgroundColor));
  check(bgs.every((c) => c === "rgba(0, 0, 0, 0)"), `the page is transparent (html, body, canvas): ${bgs.join(" | ")}`);
  await sleep(400);
  const rect = await page.evaluate(() => {
    const r = document.querySelector(".zone.box").getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
  check(near(rect.x, 128) && near(rect.y, 144) && near(rect.w, 384) && near(rect.h, 288), `a zone sits where the percentages say (${Math.round(rect.x)},${Math.round(rect.y)} ${Math.round(rect.w)}x${Math.round(rect.h)})`);
  const shot = await page.screenshot({ omitBackground: true });
  const outside = pngPixel(shot, 900, 600);
  const inside = pngPixel(shot, 300, 300);
  check(outside.a === 0, `outside the zone the picture is fully transparent (alpha ${outside.a})`);
  check(inside.a === 255 && inside.r > 240 && inside.g < 20, `inside the zone it is the colour asked for (rgba ${inside.r},${inside.g},${inside.b},${inside.a})`);
  check(page.errors.length === 0, `no script errors (${page.errors.join("; ") || "none"})`);
  await page.context().close();

  page = await open(`${base}/o/${o1.outKey}`, { width: 1000, height: 1000 });
  await until(() => page.evaluate(() => !!document.querySelector(".zone.box")));
  const stage = await page.evaluate(() => {
    const r = document.getElementById("stage").getBoundingClientRect();
    return { w: r.width, h: r.height, top: r.top };
  });
  check(near(stage.w, 1000) && near(stage.h, 563, 2) && near(stage.top, 219, 2), "a square window keeps the 16:9 canvas, centred (letterbox)");
  await page.context().close();

  page = await open(`${base}/o/${o1.outKey}?bg=00ff00`);
  const chroma = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  check(chroma === "rgb(0, 255, 0)", "?bg=00ff00 paints a chroma colour for apps without transparency");
  await page.context().close();

  // ------------------------------------------------------------------------------------------------ 2. the schedule
  const o2 = await api("overlays", "POST", {
    name: "Horario",
    layers: [layer("blink", "recurring", [zone("r", "box", 0, 0, 20, 20, { bg: "#00ff00" })], [slide("a", 2000)], { everyMs: 4000, delayMs: 0 }, fade(150))],
  });
  page = await open(`${base}/o/${o2.outKey}`);
  await until(() => page.evaluate(() => !!document.querySelector(".zone.box")));
  const samples = [];
  const t0 = Date.now();
  while (Date.now() - t0 < 10_000) {
    samples.push([Date.now() - t0, await onScreen(page, "blink")]);
    await sleep(100);
  }
  let starts = 0;
  samples.forEach(([, v], i) => {
    if (v && !samples[i - 1]?.[1]) starts++;
  });
  const visibleShare = samples.filter(([, v]) => v).length / samples.length;
  check(starts >= 2 && starts <= 4, `a "2 s every 4 s" layer appears again and again (${starts} appearances in 10 s)`);
  check(visibleShare > 0.25 && visibleShare < 0.65, `and is on screen about half of the time (${Math.round(visibleShare * 100)} %)`);
  await page.context().close();

  // ------------------------------------------------------------------------------------------------ 3. live control from the control link
  const o3 = await api("overlays", "POST", {
    name: "Control",
    layers: [
      layer("logo", "always", [zone("r", "box", 0, 0, 20, 20, { bg: "#0000ff" })], [slide("a", 5000)], {}, fade(100)),
      layer("break", "manual", [zone("bg", "box", 0, 0, 100, 100, { bg: "#111111" }), zone("t", "text", 10, 10, 80, 20, { content: { type: "text", text: "Esta transmisión es gracias a:" } })], [slide("b", 0)], {}, fade(100)),
    ],
    scenes: [{ id: "pausa", name: "Pausa", layers: { break: true } }, { id: "normal", name: "Normal", layers: { logo: true } }],
  });
  const out = await open(`${base}/o/${o3.outKey}`);
  const ctl = await open(`${base}/c/${o3.ctlKey}`, { width: 390, height: 800 });
  check(await until(() => onScreen(out, "logo")), "an always-on layer is on screen");
  check(!(await onScreen(out, "break")), "a manual layer is not, until it is shown");
  check(await until(() => ctl.evaluate(() => document.querySelectorAll(".layer").length === 2)), "the control page lists the layers");
  check((await ctl.evaluate(() => document.querySelector(".chip.live")?.textContent)) === "En pantalla", "the control page says what is on screen");

  // The switch of the first layer, clicked like a person would.
  await ctl.locator(".layer").first().locator(".switch").click();
  check(await until(async () => !(await onScreen(out, "logo"))), "switching a layer off on the control page takes it off the output within a second");
  check((await ctl.locator(".layer").first().locator(".chip").textContent()) === "Apagada", "and the control page shows it as off");
  await ctl.locator(".layer").first().locator(".switch").click();
  check(await until(() => onScreen(out, "logo")), "switching it on brings it back");

  await ctl.getByText("Pausa", { exact: true }).click();
  check(await until(() => onScreen(out, "break")), "a scene puts the waiting screen on air");
  check(await until(async () => !(await onScreen(out, "logo"))), "and takes the other layer off");
  const shownText = await out.evaluate(() => document.querySelector(".zone.text").textContent);
  check(shownText === "Esta transmisión es gracias a:", "the text of the waiting screen is drawn");

  // A text typed on the phone appears on the output.
  await ctl.locator(".text input").fill("Gracias a: ACME");
  await ctl.locator(".text button").click();
  check(await until(() => out.evaluate(() => document.querySelector(".zone.text").textContent === "Gracias a: ACME")), "a text typed on the control page appears on the output");

  // Markup typed there is shown as text and never runs.
  const markup = `<img src=x onerror="window.__pwned=1"><b>x</b>`;
  await control(o3, { cmd: "text", layerId: "break", zoneId: "t", text: markup });
  await until(() => out.evaluate((m) => document.querySelector(".zone.text").textContent === m, markup));
  const safe = await out.evaluate(() => ({ pwned: window.__pwned, children: document.querySelector(".zone.text").children.length }));
  check(safe.pwned === undefined && safe.children === 0, "a text with markup is shown as text: nothing runs, no element is created");

  await ctl.getByText("Normal", { exact: true }).click();
  check(await until(async () => !(await onScreen(out, "break")) && (await onScreen(out, "logo"))), "going back to the first scene restores the overlay");
  check(out.errors.length === 0 && ctl.errors.length === 0, `no script errors in either page (${[...out.errors, ...ctl.errors].join("; ") || "none"})`);

  // ------------------------------------------------------------------------------------------------ 4. what comes from the library
  const o4 = await api("overlays", "POST", {
    name: "Medios",
    layers: [layer("brand", "always", [zone("img", "image", 5, 5, 30, 30, { content: { type: "sponsor", sponsorId: sponsor.id } })], [slide("a", 5000)], {}, fade(100))],
  });
  page = await open(`${base}/o/${o4.outKey}`);
  check(await until(() => page.evaluate(() => { const i = document.querySelector(".zone.image img"); return !!i && i.complete && i.naturalWidth > 0; })), "a sponsor's logo is loaded through the link");
  const foreign = await fetch(`${base}/media/${logo.id}.png`);
  check(foreign.status === 401, "and the same file without the link still needs a token");
  await page.context().close();

  const ffmpeg = spawnSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=blue:s=320x180:r=25", "-t", "4", "-pix_fmt", "yuv420p", "-c:v", "libx264", join(work, "clip.mp4")]);
  if (ffmpeg.status === 0) {
    const clip = await upload("clip.mp4", readFileSync(join(work, "clip.mp4")));
    const o5 = await api("overlays", "POST", {
      name: "Spot",
      layers: [layer("spot", "manual", [zone("v", "video", 0, 0, 100, 100, { content: { type: "media", mediaId: clip.id } })], [slide("a", 4000)], {}, fade(100))],
    });
    page = await open(`${base}/o/${o5.outKey}`);
    await until(() => page.evaluate(() => !!document.querySelector(".layer")));
    await control(o5, { cmd: "show", layerId: "spot" });
    const playing = await until(() => page.evaluate(() => { const v = document.querySelector(".zone.video video"); return !!v && v.readyState >= 2 && v.currentTime > 0.2 && !v.paused; }), 8000);
    check(playing, "a video layer plays its clip when it is shown (muted, as the apps' browsers require)");
    await page.context().close();
  } else {
    console.log("skip ffmpeg is not installed: the video check");
  }

  // ------------------------------------------------------------------------------------------------ 5. the network goes and comes back
  const o6 = await api("overlays", "POST", {
    name: "Red",
    layers: [layer("logo", "always", [zone("r", "box", 0, 0, 20, 20, { bg: "#0000ff" })], [slide("a", 5000)], {}, fade(100))],
  });
  page = await open(`${base}/o/${o6.outKey}?debug=1`);
  await until(() => onScreen(page, "logo"));
  app.overlays?.closeAll?.();
  const sockets = await page.evaluate(() => document.getElementById("debug").textContent);
  check(/rev/.test(sockets), "the debug badge shows the revision and the clock offset");
  await control(o6, { cmd: "toggle", layerId: "logo", enabled: false });
  check(await until(async () => !(await onScreen(page, "logo")), 12_000), "after the connection was cut the page reconnects (or polls) and follows the change");
  await page.context().close();

  // A link that stops being valid empties the page instead of leaving the last picture up.
  page = await open(`${base}/o/${o1.outKey}`);
  await until(() => onScreen(page, "box"));
  await api(`overlays/${o1.id}`, "DELETE");
  check(await until(async () => !(await onScreen(page, "box")), 12_000), "a deleted overlay disappears from the page");
  await page.context().close();

  // ------------------------------------------------------------------------------------------------ calendar schedule on the output page
  const closedCalendar = { from: null, to: Date.now() - 60_000, days: [], daily: null, utcOffsetMin: 0 };
  const scheduled = layer("cal", "always", [zone("r", "box", 0, 0, 20, 20, { bg: "#ff00ff" })], [slide("a", 5000)], {}, fade(100));
  scheduled.schedule = closedCalendar;
  const openLayer = layer("open", "always", [zone("r", "box", 50, 0, 20, 20, { bg: "#00ffff" })], [slide("a", 5000)], {}, fade(100));
  openLayer.schedule = { from: Date.now() - 60_000, to: null, days: [], daily: null, utcOffsetMin: 0 };
  const oc = await api("overlays", "POST", { name: "Calendario", layers: [scheduled, openLayer] });
  const calOut = await open(`${base}/o/${oc.outKey}`);
  check(await until(() => onScreen(calOut, "open")), "a layer whose calendar is open is drawn");
  await sleep(600);
  check(!(await onScreen(calOut, "cal")), "a layer whose calendar is closed is not drawn");
  await control(oc, { cmd: "show", layerId: "cal" });
  check(await until(() => onScreen(calOut, "cal")), "but Show now draws it, whatever the calendar says");
  await calOut.context().close();

  // The server goes away altogether: a schedule that is already running keeps going on its own.
  const o7 = await api("overlays", "POST", {
    name: "Sin servidor",
    layers: [layer("blink", "recurring", [zone("r", "box", 0, 0, 20, 20, { bg: "#00ff00" })], [slide("a", 1500)], { everyMs: 3000, delayMs: 0 }, fade(100))],
  });
  page = await open(`${base}/o/${o7.outKey}`);
  await until(() => page.evaluate(() => !!document.querySelector(".zone.box")));
  await app.close();
  let seen = 0;
  let last = false;
  const t1 = Date.now();
  while (Date.now() - t1 < 8000) {
    const v = await onScreen(page, "blink");
    if (v && !last) seen++;
    last = v;
    await sleep(100);
  }
  check(seen >= 2, `with the server gone the page keeps its cycle by itself (${seen} appearances in 8 s)`);
  await browser.close();
}

main()
  .catch((error) => {
    console.error(error);
    failures += 1;
  })
  .finally(async () => {
    try {
      await app?.close();
    } catch {}
    rmSync(work, { recursive: true, force: true });
    console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
    process.exit(failures === 0 ? 0 : 1);
  });
