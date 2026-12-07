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
  await ctl.locator(".layer").first().locator(".more").click();
  await ctl.locator(".layer").first().locator(".switch").click();
  check(await until(async () => !(await onScreen(out, "logo"))), "switching a layer off on the control page takes it off the output within a second");
  check((await ctl.locator(".layer").first().locator(".chip").textContent()) === "Apagada", "and the control page shows it as off");
  await ctl.locator(".layer").first().locator(".switch").click();
  await ctl.keyboard.press("Escape");
  check(await until(() => onScreen(out, "logo")), "switching it on brings it back");

  await ctl.locator(".scene", { hasText: "Pausa" }).click();
  check(await until(() => onScreen(out, "break")), "a scene puts the waiting screen on air");
  check(await until(async () => !(await onScreen(out, "logo"))), "and takes the other layer off");
  const shownText = await out.evaluate(() => document.querySelector(".zone.text").textContent);
  check(shownText === "Esta transmisión es gracias a:", "the text of the waiting screen is drawn");

  // A text typed on the phone appears on the output.
  // The live text is in the options sheet of its pad (marked "Aa").
  await ctl.locator(".layer").filter({ has: ctl.locator(".text") }).locator(".more").click();
  await ctl.locator(".text input").fill("Gracias a: ACME");
  await ctl.locator(".text button").click();
  check(await until(() => out.evaluate(() => document.querySelector(".zone.text").textContent === "Gracias a: ACME")), "a text typed on the control page appears on the output");

  await ctl.keyboard.press("Escape");

  // Markup typed there is shown as text and never runs.
  const markup = `<img src=x onerror="window.__pwned=1"><b>x</b>`;
  await control(o3, { cmd: "text", layerId: "break", zoneId: "t", text: markup });
  await until(() => out.evaluate((m) => document.querySelector(".zone.text").textContent === m, markup));
  const safe = await out.evaluate(() => ({ pwned: window.__pwned, children: document.querySelector(".zone.text").children.length }));
  check(safe.pwned === undefined && safe.children === 0, "a text with markup is shown as text: nothing runs, no element is created");

  await ctl.locator(".scene", { hasText: "Normal" }).click();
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

    // The videos phones and cameras make: HEVC in a .mov shows black in a browser, and an animation on a see-through background (ProRes 4444) must keep it.
    const hevcPath = join(work, "hevc.mov");
    const alphaPath = join(work, "alpha.mov");
    const mk = (args, out) => spawnSync("ffmpeg", ["-loglevel", "error", "-y", ...args, out]).status === 0;
    if (mk(["-f", "lavfi", "-i", "testsrc=s=320x180:r=25", "-f", "lavfi", "-i", "sine=f=440:r=44100", "-t", "2", "-c:v", "libx265", "-pix_fmt", "yuv420p", "-tag:v", "hvc1", "-c:a", "aac", "-shortest"], hevcPath) && mk(["-f", "lavfi", "-i", "color=c=red:s=160x180:r=25", "-t", "3", "-vf", "format=rgba,pad=320:180:0:0:color=0x00000000,format=yuva444p10le", "-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le"], alphaPath)) {
      const waitFor = async (id, name) => {
        for (let n = 0; n < 300; n++) {
          const m = (await api("media")).find((x) => x.id === id);
          if (m.filename === name && m.processing !== "converting") return m;
          await sleep(200);
        }
        return null;
      };
      const hevcUp = await upload("iphone.mov", readFileSync(hevcPath));
      const alphaUp = await upload("animacion.mov", readFileSync(alphaPath));
      const hevcDone = await waitFor(hevcUp.id, "iphone.mp4");
      const alphaDone = await waitFor(alphaUp.id, "animacion.webm");
      check(!!hevcDone && hevcDone.convertedFrom === "hevc", "an HEVC .mov from a phone is converted on upload to an H.264 MP4");
      check(!!alphaDone && alphaDone.alpha === true, "and an animation with transparency to WebM with alpha (not to an MP4)");
      const clipOverlay = (media, name) => api("overlays", "POST", { name, layers: [layer("v", "manual", [zone("v", "video", 0, 0, 100, 100, { loop: true, content: { type: "media", mediaId: media.id } })], [slide("a", 0)], {}, fade(50))] });
      const hv = await clipOverlay(hevcUp, "HEVC");
      const hvPage = await open(`${base}/o/${hv.outKey}`);
      await until(() => hvPage.evaluate(() => !!document.querySelector(".layer")));
      await control(hv, { cmd: "show", layerId: "v" });
      check(await until(() => hvPage.evaluate(() => { const v = document.querySelector(".zone.video video"); return !!v && v.videoWidth > 0 && v.currentTime > 0.2; }), 10000), "the converted phone video has a picture (the original was a black 0 x 0)");
      await hvPage.context().close();
      const av = await clipOverlay(alphaUp, "Alfa");
      const avPage = await open(`${base}/o/${av.outKey}`);
      await until(() => avPage.evaluate(() => !!document.querySelector(".layer")));
      await control(av, { cmd: "show", layerId: "v" });
      await until(() => avPage.evaluate(() => { const v = document.querySelector(".zone.video video"); return !!v && v.videoWidth > 0 && v.currentTime > 0.3; }), 10000);
      const shotAlpha = await avPage.screenshot({ omitBackground: true });
      const left = pngPixel(shotAlpha, 150, 300);
      const right = pngPixel(shotAlpha, 1000, 300);
      check(left.a === 255 && left.r > 200 && left.g < 60, `the opaque part of the animation is drawn (rgba ${left.r},${left.g},${left.b},${left.a})`);
      check(right.a < 20, `and its see-through part is still see-through over the overlay's transparent page (alpha ${right.a}), not a black rectangle`);
      await avPage.context().close();

      // For apps that open a video in a player of their own (Camerafi Live): the same clip as an animated picture, drawn by the page itself, transparency included.
      const made = await api(`media/${alphaUp.id}/animation`, "POST", { fps: 10 });
      let anim = null;
      for (let n = 0; n < 300; n++) {
        anim = (await api("media")).find((x) => x.id === made.id);
        if (anim && anim.processing !== "converting") break;
        await sleep(200);
      }
      check(!!anim && anim.processing === null && anim.type === "image" && anim.animated === true, "a video can be turned into an animated picture of the library");
      const an = await api("overlays", "POST", { name: "Animacion", layers: [layer("v", "manual", [zone("i", "image", 0, 0, 100, 100, { content: { type: "media", mediaId: anim.id } })], [slide("a", 0)], {}, fade(50))] });
      const anPage = await open(`${base}/o/${an.outKey}`);
      await until(() => anPage.evaluate(() => !!document.querySelector(".layer")));
      await control(an, { cmd: "show", layerId: "v" });
      await until(() => anPage.evaluate(() => { const i = document.querySelector(".zone.image img"); return !!i && i.complete && i.naturalWidth > 0 && !!i.getAttribute("data-anim"); }), 10000);
      await sleep(300);
      const shotAnim = await anPage.screenshot({ omitBackground: true });
      const al = pngPixel(shotAnim, 150, 300);
      const ar = pngPixel(shotAnim, 1000, 300);
      check(al.a === 255 && al.r > 200 && al.g < 60, `the animated picture draws the opaque part (rgba ${al.r},${al.g},${al.b},${al.a})`);
      check(ar.a < 20, `and keeps its see-through part over the transparent page (alpha ${ar.a})`);
      check(!(await anPage.evaluate(() => document.querySelector("video"))), "and no video element exists at all");
      await anPage.context().close();
    } else {
      check(true, "(no HEVC or ProRes encoder in this ffmpeg: the phone and alpha video checks were skipped)");
    }

    // The two ways a spot can end: once (and get out of the way: no black screen) or in a loop (until it is hidden).
    const spotOf = (loop, repeat) =>
      api("overlays", "POST", {
        name: loop ? "Spot en bucle" : "Spot una vez",
        layers: [layer("spot", "manual", [zone("v", "video", 0, 0, 100, 100, { loop, content: { type: "media", mediaId: clip.id } })], [slide("a", 0)], repeat ? { repeat } : {}, fade(100))],
      });
    const once = await spotOf(false);
    const oncePage = await open(`${base}/o/${once.outKey}`);
    await until(() => oncePage.evaluate(() => !!document.querySelector(".layer")));
    await control(once, { cmd: "show", layerId: "spot" });
    check(await until(() => oncePage.evaluate(() => { const v = document.querySelector(".zone.video video"); return !!v && v.currentTime > 0.2 && !v.paused; }), 8000), "a spot that is shown until hidden starts playing");
    check(await until(() => oncePage.evaluate(() => { const v = document.querySelector(".zone.video video"); return !document.querySelector(".zone.video video"); }), 9000), "played once, the video that has ended is taken away (what is behind the overlay shows through, not a black frame)");
    await control(once, { cmd: "hide", layerId: "spot" });
    await sleep(400);
    await control(once, { cmd: "show", layerId: "spot" });
    check(await until(() => oncePage.evaluate(() => { const v = document.querySelector(".zone.video video"); return !!v && v.style.visibility !== "hidden" && v.currentTime > 0.1 && !v.ended; }), 8000), "shown again, it plays from the start and is visible again");
    await oncePage.context().close();

    // The sound of a video can be late (an app that shows the picture behind the sound): the video is muted and a separate <audio> starts after the delay.
    const dl = await api("overlays", "POST", { name: "Audio tarde", layers: [layer("spot", "manual", [zone("v", "video", 0, 0, 100, 100, { loop: true, sound: true, audioDelayMs: 1500, content: { type: "media", mediaId: clip.id } })], [slide("a", 0)], {}, fade(50))] });
    const dlPage = await open(`${base}/o/${dl.outKey}`);
    await until(() => dlPage.evaluate(() => !!document.querySelector(".layer")));
    await control(dl, { cmd: "show", layerId: "spot" });
    await until(() => dlPage.evaluate(() => { const v = document.querySelector(".zone.video video"); return !!v && v.currentTime > 0.2; }), 8000);
    const early = await dlPage.evaluate(() => { const v = document.querySelector(".zone.video video"); return { muted: v.muted, hasAudio: !!v._audio, started: v._audioStarted === true }; });
    check(early.muted && early.hasAudio && !early.started, `with a delay the video is muted, a separate audio exists and has not started yet (${JSON.stringify(early)})`);
    check(await until(() => dlPage.evaluate(() => document.querySelector(".zone.video video")._audioStarted === true), 4000), "and the audio starts after the delay");
    await dlPage.context().close();

    // The same overlay, different links: ?para=camerafi draws the video on a canvas and closes the player window; explicit switches win over the zone.
    const lk = await api("overlays", "POST", { name: "Por enlace", layers: [layer("spot", "manual", [zone("v", "video", 0, 0, 100, 100, { loop: true, sound: true, content: { type: "media", mediaId: clip.id } })], [slide("a", 0)], {}, fade(50))] });
    const probe = async (query) => {
      const pg = await open(`${base}/o/${lk.outKey}${query}`);
      await until(() => pg.evaluate(() => !!document.querySelector(".layer")));
      await control(lk, { cmd: "show", layerId: "spot" });
      await until(() => pg.evaluate(() => !!document.querySelector(".zone.video video")), 8000);
      const r = await pg.evaluate(() => { const v = document.querySelector(".zone.video video"); return { canvas: !!document.querySelector(".zone.video canvas"), muted: v.muted, close: v._close === true, delay: v._delayMs || 0 }; });
      await pg.context().close();
      return r;
    };
    const plain = await probe("");
    check(!plain.canvas && !plain.close && !plain.muted && plain.delay === 0, `the normal link leaves the zone as it is (${JSON.stringify(plain)})`);
    const cam = await probe("?para=camerafi&audio=1500");
    check(cam.canvas && cam.close && cam.muted && cam.delay === 1500, `?para=camerafi draws on a canvas, closes the window and delays the sound (${JSON.stringify(cam)})`);
    const off = await probe("?para=camerafi&canvas=0&cerrar=0&sonido=0");
    check(!off.canvas && !off.close && off.muted, `and the explicit switches win over it (${JSON.stringify(off)})`);

    // Closing the app's own player window (iPhone apps): the video says it is in native full screen (stubbed here), so when it ends the page asks to leave and reloads.
    const cp = await api("overlays", "POST", { name: "Cerrar ventana", layers: [layer("spot", "manual", [zone("v", "video", 0, 0, 100, 100, { loop: false, closePlayer: true, content: { type: "media", mediaId: clip.id } })], [slide("a", 0)], {}, fade(50))] });
    const cpPage = await open(`${base}/o/${cp.outKey}`);
    await until(() => cpPage.evaluate(() => !!document.querySelector(".layer")));
    await control(cp, { cmd: "show", layerId: "spot" });
    await until(() => cpPage.evaluate(() => !!document.querySelector(".zone.video video")), 8000);
    await cpPage.evaluate(() => {
      window.__marker = 1;
      Object.defineProperty(document.querySelector(".zone.video video"), "webkitDisplayingFullscreen", { get: () => true });
    });
    check(await until(() => cpPage.evaluate(() => window.__marker === undefined).catch(() => false), 12000), "a video that ends while the app shows it in its own window makes the page reload (to close that window)");
    await cpPage.context().close();

    // Canvas mode (for apps that open a video in a player of their own): the page draws the pictures itself; the element is a 1 px thing.
    const cv = await api("overlays", "POST", { name: "Spot en lienzo", layers: [layer("spot", "manual", [zone("v", "video", 0, 0, 100, 100, { loop: true, canvas: true, content: { type: "media", mediaId: clip.id } })], [slide("a", 0)], {}, fade(50))] });
    const cvPage = await open(`${base}/o/${cv.outKey}`);
    await until(() => cvPage.evaluate(() => !!document.querySelector(".layer")));
    await control(cv, { cmd: "show", layerId: "spot" });
    await until(() => cvPage.evaluate(() => { const v = document.querySelector(".zone.video video"); return !!v && v.currentTime > 0.3; }), 8000);
    await sleep(400);
    // (A screenshot of a flat blue page is stored as an indexed PNG that the small reader of this file does not decode: the canvas is read directly.)
    const cvPix = await cvPage.evaluate(() => Array.from(document.querySelector(".zone.video canvas").getContext("2d").getImageData(900, 500, 1, 1).data));
    check(cvPix[3] === 255 && cvPix[2] > 150 && cvPix[0] < 80, `canvas mode draws the video's picture (the clip is blue): rgba ${cvPix.join(",")}`);
    check(await cvPage.evaluate(() => { const v = document.querySelector(".zone.video video"); const c = document.querySelector(".zone.video canvas"); return !!c && !!v && v.getBoundingClientRect().width <= 2 && c.getBoundingClientRect().width > 100; }), "and the video element itself is a 1 px thing while the canvas has the size of the zone");
    await cvPage.context().close();

    const looped = await spotOf(true);
    const loopPage = await open(`${base}/o/${looped.outKey}`);
    await until(() => loopPage.evaluate(() => !!document.querySelector(".layer")));
    await control(looped, { cmd: "show", layerId: "spot" });
    await until(() => loopPage.evaluate(() => { const v = document.querySelector(".zone.video video"); return !!v && v.currentTime > 0.2; }), 8000);
    await sleep(5500); // the clip lasts 4 s
    check(await loopPage.evaluate(() => { const v = document.querySelector(".zone.video video"); return v.loop === true && !v.ended && !v.paused && v.style.visibility !== "hidden"; }), "with the loop on, the video goes round again instead of stopping after its 4 s");
    check(await onScreen(loopPage, "spot"), "and the layer stays on air until it is hidden");
    await loopPage.context().close();

    // A manual layer whose slide lasts 3 s: once, it leaves by itself; set to loop, it stays and goes round.
    const timed = (repeat) => api("overlays", "POST", { name: `Manual ${repeat}`, layers: [layer("m", "manual", [zone("r", "box", 0, 0, 30, 30, { bg: "#ff00ff" })], [slide("a", 3000)], { repeat }, fade(50))] });
    const m1 = await timed("once");
    const m1p = await open(`${base}/o/${m1.outKey}`);
    await until(() => m1p.evaluate(() => !!document.querySelector(".layer")));
    await control(m1, { cmd: "show", layerId: "m" });
    check(await until(() => onScreen(m1p, "m")), "a manual layer set to once appears");
    check(await until(async () => !(await onScreen(m1p, "m")), 6000), "and leaves by itself when its time is up");
    await m1p.context().close();
    const m2 = await timed("loop");
    const m2p = await open(`${base}/o/${m2.outKey}`);
    await until(() => m2p.evaluate(() => !!document.querySelector(".layer")));
    await control(m2, { cmd: "show", layerId: "m" });
    await until(() => onScreen(m2p, "m"));
    await sleep(5500);
    check(await onScreen(m2p, "m"), "set to loop, it is still on air long after its 3 s, until someone hides it");
    await control(m2, { cmd: "hide", layerId: "m" });
    check(await until(async () => !(await onScreen(m2p, "m"))), "and hiding it takes it off");
    await m2p.context().close();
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

  // ------------------------------------------------------------------------------------------------ 8. variables and the clock in a text
  const o8 = await api("overlays", "POST", {
    name: "Marcador",
    layers: [layer("score", "always", [zone("t", "text", 10, 10, 60, 20, { content: { type: "text", text: "{{local.nombre}} {{local.goles}} · {{reloj}}" } })], [slide("a", 5000)], {}, fade(100))],
  });
  const send8 = (body) => fetch(`${base}/c/${o8.ctlKey}/cmd`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  page = await open(`${base}/o/${o8.outKey}`);
  await until(() => page.evaluate(() => !!document.querySelector(".zone.text")));
  const text8 = () => page.evaluate(() => document.querySelector(".zone.text").textContent);
  check((await text8()) === "  · ", `variables and a clock nobody has started yet draw as empty (got "${await text8()}")`);
  await send8({ cmd: "var", name: "local.nombre", value: "<b>Tigres</b>" });
  await send8({ cmd: "var", name: "local.goles", delta: 2 });
  check(await until(async () => (await text8()).startsWith("<b>Tigres</b> 2 ")), `the page shows the new values as plain text (got "${await text8()}")`);
  check(await page.evaluate(() => document.querySelector(".zone.text").children.length) === 0, "a variable with markup stays text");
  await send8({ cmd: "clock", name: "reloj", action: "start" });
  check(await until(async () => /· 00:0[1-9]$/.test(await text8()), 5000), `the clock counts by itself between server messages (got "${await text8()}")`);
  const a8 = await text8();
  await sleep(1500);
  check((await text8()) !== a8, "and keeps counting without any new message");
  await send8({ cmd: "clock", name: "reloj", action: "stop" });
  const stopped = await until(async () => { const t = await text8(); await sleep(1200); return (await text8()) === t; }, 6000, 10);
  check(stopped, "a stopped clock stops on the page");
  check(page.errors.length === 0, "no page errors");

  // ------------------------------------------------------------------------------------------------ 9. an animation of the library, drawn
  const anim9 = await api("animations", "POST", { galleryId: "marcador-barra" });
  const o9 = await api("overlays", "POST", {
    name: "Partido animado",
    layers: [layer("sb", "always", [zone("z", "animation", 5, 5, 60, 16, { content: { type: "animation", animationId: anim9.id, params: { local: "TIGRES", visita: "LEONES" } } })], [slide("a", 5000)], {}, { in: { type: "none", durationMs: 0 }, out: { type: "none", durationMs: 0 } })],
  });
  const send9 = (body) => fetch(`${base}/c/${o9.ctlKey}/cmd`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  page = await open(`${base}/o/${o9.outKey}`);
  check(await until(() => page.evaluate(() => document.querySelectorAll(".zone.animation > div").length === 7)), "the animation's 7 elements are drawn inside its zone");
  const texts9 = () => page.evaluate(() => [...document.querySelectorAll(".zone.animation > div")].map((e) => e.textContent).filter(Boolean));
  check(await until(async () => (await texts9()).includes("TIGRES") && (await texts9()).includes("LEONES")), `the parameters fill the texts (got ${JSON.stringify(await texts9())})`);
  await send9({ cmd: "var", name: "local.goles", value: 0 });
  await send9({ cmd: "var", name: "visita.goles", value: 0 });
  check(await until(async () => (await texts9()).includes("0 - 0")), `the score reads 0 - 0 (got ${JSON.stringify(await texts9())})`);
  // the entrance: the bar starts above and ends in place
  const barTransform = () => page.evaluate(() => { const b = document.querySelector(".zone.animation > div"); return getComputedStyle(b).transform; });
  await sleep(1200);
  const rest = await barTransform();
  check(rest === "none" || rest === "matrix(1, 0, 0, 1, 0, 0)", `after its entrance the bar is in place (${rest})`);
  // a goal: the number grows (a rule watches the variable) and goes back
  await send9({ cmd: "var", name: "local.goles", delta: 1 });
  check(await until(async () => (await texts9()).includes("1 - 0")), "the new score is drawn");
  let grew = false;
  const t9 = Date.now();
  while (Date.now() - t9 < 900 && !grew) {
    grew = await page.evaluate(() => { const e = [...document.querySelectorAll(".zone.animation > div")].find((x) => /\d - \d/.test(x.textContent)); const m = new DOMMatrix(getComputedStyle(e).transform); return m.a > 1.05; });
    await sleep(40);
  }
  check(grew, "the goal event enlarges the score for a moment");
  await sleep(1200);
  const settled = await page.evaluate(() => { const e = [...document.querySelectorAll(".zone.animation > div")].find((x) => /\d - \d/.test(x.textContent)); return new DOMMatrix(getComputedStyle(e).transform).a; });
  check(Math.abs(settled - 1) < 0.01, "and it goes back to its size");
  // a named event from the control plays too
  await send9({ cmd: "event", name: "gol" });
  let grew2 = false;
  const t10 = Date.now();
  while (Date.now() - t10 < 900 && !grew2) {
    grew2 = await page.evaluate(() => { const e = [...document.querySelectorAll(".zone.animation > div")].find((x) => /\d - \d/.test(x.textContent)); return new DOMMatrix(getComputedStyle(e).transform).a > 1.05; });
    await sleep(40);
  }
  check(grew2, "a named event sent from the control plays the same motion");
  // a page that connects later does not replay it
  const late = await open(`${base}/o/${o9.outKey}`);
  await until(() => late.evaluate(() => document.querySelectorAll(".zone.animation > div").length === 7));
  await sleep(300);
  const lateSize = await late.evaluate(() => { const e = [...document.querySelectorAll(".zone.animation > div")].find((x) => /\d - \d/.test(x.textContent)); return new DOMMatrix(getComputedStyle(e).transform).a; });
  check(Math.abs(lateSize - 1) < 0.01, "an output that opens afterwards does not replay old events");
  check(page.errors.length === 0 && late.errors.length === 0, "no page errors");
  // every ready-made animation of the gallery draws on the output page: all its elements, no raw {{...}} left over, no errors
  const gallery9 = await api("animations/gallery");
  for (let from = 0; from < gallery9.length; from += 10) {
    const slice = gallery9.slice(from, from + 10);
    const made = [];
    for (const g of slice) made.push(await api("animations", "POST", { galleryId: g.galleryId }));
    const ovg = await api("overlays", "POST", {
      name: `Galería ${from}`,
      layers: made.map((a, i) => layer(`g${i}`, "always", [zone("z", "animation", 0, i * 9, 60, 8, { content: { type: "animation", animationId: a.id, params: {} } })], [slide("a", 5000)], {}, { in: { type: "none", durationMs: 0 }, out: { type: "none", durationMs: 0 } })),
    });
    const pg = await open(`${base}/o/${ovg.outKey}${process.env.SHOTS ? "?bg=3b4558" : ""}`, { width: 1280, height: 1200 });
    await until(() => pg.evaluate((n) => document.querySelectorAll(".layer .zone.animation").length >= n, made.length));
    await sleep(1200);
    if (process.env.SHOTS) await pg.screenshot({ path: join(process.env.SHOTS, `gallery-${from}.png`) });
    const info = await pg.evaluate(() => [...document.querySelectorAll(".layer")].map((l) => ({ kids: l.querySelectorAll(".zone.animation > div").length, raw: /\{\{/.test(l.textContent) })));
    const bad = info.map((x, i) => ({ ...x, name: slice[i].galleryId, want: slice[i].elements.length })).filter((x) => x.kids !== x.want || x.raw);
    check(bad.length === 0, `gallery ${from + 1}-${from + slice.length}: every animation draws all its elements and leaves no raw {{}} (${JSON.stringify(bad)})`);
    check(pg.errors.length === 0, `gallery ${from + 1}-${from + slice.length}: no page errors`);
  }
  // the bug that opens on a goal: the strip below is hidden until a goal opens it
  const bug = await api("animations", "POST", { galleryId: "marcador-bug-expande" });
  const ovb = await api("overlays", "POST", { name: "Bug", layers: [layer("b", "always", [zone("z", "animation", 5, 5, 40, 12, { content: { type: "animation", animationId: bug.id, params: {} } })], [slide("a", 5000)], {}, { in: { type: "none", durationMs: 0 }, out: { type: "none", durationMs: 0 } })] });
  const pb = await open(`${base}/o/${ovb.outKey}`);
  await until(() => pb.evaluate(() => document.querySelectorAll(".zone.animation > div").length === 6));
  await sleep(1000);
  const scorerOpacity = () => pb.evaluate(() => { const e = [...document.querySelectorAll(".zone.animation > div")].find((x) => x.textContent.includes("Gol de")); return Number(getComputedStyle(e).opacity); });
  check((await scorerOpacity()) < 0.05, "the strip of the expanding bug is hidden at rest");
  await fetch(`${base}/c/${ovb.ctlKey}/cmd`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cmd: "var", name: "local.goles", delta: 1 }) });
  check(await until(async () => (await scorerOpacity()) > 0.9, 3000), "a goal opens it");
  // bars bound to a variable or a clock, and a text set from a control button
  const poss = await api("animations", "POST", { galleryId: "marcador-posesion" });
  const tiempo = await api("animations", "POST", { galleryId: "marcador-tiempo" });
  const ovf = await api("overlays", "POST", { name: "Barras", layers: [
    layer("p", "always", [zone("z", "animation", 5, 5, 40, 14, { content: { type: "animation", animationId: poss.id, params: {} } })], [slide("a", 5000)], {}, { in: { type: "none", durationMs: 0 }, out: { type: "none", durationMs: 0 } }),
    layer("t", "always", [zone("z", "animation", 5, 30, 40, 14, { content: { type: "animation", animationId: tiempo.id, params: {} } })], [slide("a", 5000)], {}, { in: { type: "none", durationMs: 0 }, out: { type: "none", durationMs: 0 } }),
  ] });
  const send5 = (body) => fetch(`${base}/c/${ovf.ctlKey}/cmd`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const pf = await open(`${base}/o/${ovf.outKey}`);
  await until(() => pf.evaluate(() => document.querySelectorAll(".layer .zone.animation").length === 2));
  await sleep(1200);
  const widths = () => pf.evaluate(() => [...document.querySelectorAll(".layer")].map((l) => [...l.querySelectorAll(".zone.animation > div")].map((e) => new DOMMatrix(getComputedStyle(e).transform).a)));
  const half = (await widths())[0];
  check(half.filter((v) => Math.abs(v - 0.5) < 0.02).length === 2, `the possession bars start at half (${JSON.stringify(half.map((v) => Math.round(v * 100) / 100))})`);
  await send5({ cmd: "var", name: "local.posesion", delta: 25 });
  await send5({ cmd: "var", name: "aviso", value: "SAQUE DE ESQUINA" });
  check(await until(async () => (await widths())[0].some((v) => Math.abs(v - 0.75) < 0.02)), "a bar follows its variable (50 + 25 = 75 %)");
  check(await until(() => pf.evaluate(() => document.body.textContent.includes("SAQUE DE ESQUINA"))), "a text variable set from a control shows in the banner");
  await send5({ cmd: "clock", name: "reloj", action: "start" });
  await sleep(2500);
  const grown = (await widths())[1].filter((v) => v > 0 && v < 0.01).length;
  check(grown >= 1, "the time bar starts to grow with the match clock (a few seconds of 5400)");
  // a line-up: the players of a team of the library on a pitch and in a list
  const names = ["Portero Uno", "Defensa Dos", "Defensa Tres", "Defensa Cuatro", "Defensa Cinco", "Medio Seis", "Medio Siete", "Medio Ocho", "Medio Nueve", "Delantero Diez", "Delantero Once"];
  const squad = await api("teams", "POST", { name: "Tigres FC", players: names.map((n, i) => ({ number: i + 1, name: n, position: "" })) });
  const pitch = await api("animations", "POST", { galleryId: "alineacion-campo-442" });
  const lista = await api("animations", "POST", { galleryId: "alineacion-lista" });
  const ovl = await api("overlays", "POST", { name: "Alineación", layers: [
    layer("c", "always", [zone("z", "animation", 2, 2, 60, 60, { content: { type: "animation", animationId: pitch.id, params: { equipoTeam: squad.id } } })], [slide("a", 5000)], {}, { in: { type: "none", durationMs: 0 }, out: { type: "none", durationMs: 0 } }),
    layer("l", "always", [zone("z", "animation", 66, 2, 30, 90, { content: { type: "animation", animationId: lista.id, params: { equipoTeam: squad.id, formacion: "4-4-2" } } })], [slide("a", 5000)], {}, { in: { type: "none", durationMs: 0 }, out: { type: "none", durationMs: 0 } }),
  ] });
  const pl = await open(`${base}/o/${ovl.outKey}${process.env.SHOTS ? "?bg=3b4558" : ""}`, { width: 1280, height: 720 });
  await until(() => pl.evaluate(() => document.querySelectorAll(".layer .zone.animation > div").length > 20));
  await sleep(2200);
  if (process.env.SHOTS) await pl.screenshot({ path: join(process.env.SHOTS, "lineup.png") });
  const lineText = await pl.evaluate(() => document.body.textContent);
  check(names.every((n) => lineText.includes(n)), "a line-up shows the names of all eleven players of the team, in the pitch and in the list");
  check(pl.errors.length === 0, "the line-up page has no errors");
  // a picture of the library inside an animation (image parameter)
  const pic9 = await api("animations", "POST", { name: "Con foto", category: "otro", elements: [{ id: "p", type: "image", x: 0, y: 0, w: 50, h: 100, imageParam: "foto" }], motions: { events: {} }, params: [{ id: "foto", label: "Foto", type: "image", default: null }] });
  const ovp = await api("overlays", "POST", { name: "Foto", layers: [layer("p", "always", [zone("z", "animation", 5, 5, 20, 20, { content: { type: "animation", animationId: pic9.id, params: { foto: logo.id } } })], [slide("a", 5000)], {}, { in: { type: "none", durationMs: 0 }, out: { type: "none", durationMs: 0 } })] });
  const pp = await open(`${base}/o/${ovp.outKey}`);
  check(await until(() => pp.evaluate(() => { const i = document.querySelector(".zone.animation img"); return !!i && i.complete && i.naturalWidth > 0; })), "an image parameter draws the chosen picture, loaded through the overlay's link");
  // light mode: the link for Camerafi draws far fewer pictures a second than a normal one
  const framesIn = async (url) => {
    const pg2 = await open(url);
    await until(() => pg2.evaluate(() => document.querySelectorAll(".zone.animation > div").length === 7));
    const a = await pg2.evaluate(() => window.AnimDraw.stats.frames);
    await sleep(1500);
    const b = await pg2.evaluate(() => window.AnimDraw.stats.frames);
    return { fps: (b - a) / 1.5, light: await pg2.evaluate(() => window.AnimDraw.stats.light) };
  };
  const normal = await framesIn(`${base}/o/${o9.outKey}`);
  const light = await framesIn(`${base}/o/${o9.outKey}?para=camerafi`);
  check(!normal.light && light.light, "the link for Camerafi switches the animations to light mode");
  check(light.fps <= 16 && normal.fps >= 2 * light.fps, `light mode draws far fewer pictures a second (${Math.round(light.fps)} against ${Math.round(normal.fps)})`);
  // the buttons of the animation, in the control page (what an operator taps)
  const ctl9 = await open(`${base}/c/${o9.ctlKey}`, { width: 390, height: 800 });
  await ctl9.locator(".layer").first().locator(".more").click();
  const goalL = ctl9.getByRole("button", { name: /^Gol local/ });
  check(await goalL.waitFor({ timeout: 5000 }).then(() => true, () => false), "the control page offers the animation's buttons (Gol local, Gol visita, clock)");
  await goalL.click();
  await goalL.click();
  await ctl9.getByRole("button", { name: /^Gol visita/ }).click();
  check(await until(async () => (await texts9()).includes("3 - 1") || (await texts9()).includes("2 - 1")), `the buttons change the score on the output (got ${JSON.stringify(await texts9())})`);
  check(await until(async () => (await ctl9.getByRole("button", { name: /^Gol local/ }).textContent()).includes("3")), "and the button shows the value it drives");
  await ctl9.getByRole("button", { name: "Iniciar reloj", exact: true }).click();
  check(await until(async () => (await texts9()).some((x) => /^00:0[1-9]$/.test(x)), 6000), "the clock button starts the clock on the output");
  check(ctl9.errors.length === 0, "no control page errors");

  // ------------------------------------------------------------------------------------------------ preview mode (the panel's editor)
  const host = await (await browser.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
  await host.goto(`${base}/o/assets/check.html`); // any page of the same origin can host the preview
  await host.evaluate(() => {
    window.__msgs = [];
    window.addEventListener("message", (e) => window.__msgs.push(e.data));
    const f = document.createElement("iframe");
    f.id = "pv";
    f.style.cssText = "position:fixed;left:0;top:0;width:640px;height:360px;border:0";
    f.src = "/o/assets/preview.html?preview=1";
    document.body.appendChild(f);
  });
  check(await until(() => host.evaluate(() => window.__msgs.some((m) => m.type === "rs-ready"))), "the preview page says it is ready and asks for the design");
  const draftOf = (extra = []) => ({
    name: "Borrador",
    canvas: { w: 1920, h: 1080 },
    scenes: [{ id: "sc", name: "Escena", layers: { spot: true } }],
    layers: [
      { id: "always", format: "custom", timing: { mode: "always", delayMs: 0, everyMs: 60000, gapMs: 0 }, schedule: null, transition: fade(50), zones: [{ id: "z", role: "box", x: 10, y: 20, w: 30, h: 40, fit: "contain", bg: "#ff0000", radius: 0, opacity: 1, style: null }], slides: [{ id: "a", durationMs: 5000, contents: { z: null } }] },
      { id: "spot", format: "custom", timing: { mode: "manual", delayMs: 0, everyMs: 60000, gapMs: 0 }, schedule: null, transition: fade(50), zones: [{ id: "s", role: "box", x: 0, y: 0, w: 100, h: 100, fit: "contain", bg: "#00ff00", radius: 0, opacity: 1, style: null }], slides: [{ id: "b", durationMs: 4000, contents: { s: null } }] },
      ...extra,
    ],
  });
  const send = (m) => host.evaluate((message) => document.getElementById("pv").contentWindow.postMessage(message, location.origin), m);
  const frame = () => host.frame({ url: /preview\.html/ });
  await send({ type: "rs-draft", draft: draftOf() });
  check(await until(async () => (await frame().evaluate(() => !!document.querySelector('[data-layer="always"] .zone.box')))), "the design sent by the panel is drawn");
  check(await until(() => onScreen(frame(), "always")), "an always-on layer is on screen");
  check(!(await onScreen(frame(), "spot")), "a manual layer waits until it is shown");
  const state = () => host.evaluate(() => window.__msgs.filter((m) => m.type === "rs-state").pop());
  check(await until(async () => (await state())?.layers.find((l) => l.id === "always")?.visible === true), "and the page reports what is on air back to the panel");
  await send({ type: "rs-cmd", cmd: { cmd: "show", layerId: "spot" } });
  check(await until(() => onScreen(frame(), "spot")), "a command from the panel (Show now) puts the manual layer on screen");
  const p0 = (await state()).now;
  await send({ type: "rs-speed", speed: 30 });
  await sleep(1000);
  const p1 = (await state()).now;
  check(p1 - p0 > 20_000, `at x30 a second of real time is half a minute of the simulation (${Math.round((p1 - p0) / 1000)} s)`);
  check(await until(async () => (await state()).layers.find((l) => l.id === "spot").visible === false, 5000), "so a 4 s spot is over almost at once, as the real rules say");
  await send({ type: "rs-speed", speed: 1 });
  await send({ type: "rs-cmd", cmd: { cmd: "scene", sceneId: "sc" } });
  check(await until(async () => (await state()).scene === "sc"), "a scene is applied in the simulation");
  // An edit of the design while the simulation runs: the layer is redrawn in place and the simulation goes on.
  const edited = draftOf();
  edited.layers[0].zones[0].bg = "#0000ff";
  await send({ type: "rs-draft", draft: edited });
  check(await until(() => frame().evaluate(() => getComputedStyle(document.querySelector('[data-layer="always"] .zone.box')).backgroundColor === "rgb(0, 0, 255)")), "editing the design changes the drawing at once");
  check(await frame().evaluate(() => !!document.getElementById("stage")) && (await state()).scene === "sc", "without restarting the simulation");
  await send({ type: "rs-restart" });
  check(await until(async () => (await state()).scene === null), "Restart puts the simulation back at the beginning");
  check(await host.evaluate(() => document.getElementById("pv").contentWindow.document.body.classList.contains("debug")), "the programme window of an L frame is outlined in the preview");
  // Only the page that embeds it may talk to it, and only from the same origin.
  const stranger = await (await browser.newContext()).newPage();
  await stranger.goto(`${base}/o/assets/check.html`);
  await stranger.evaluate(() => { const f = document.createElement("iframe"); f.src = "/o/assets/preview.html"; document.body.appendChild(f); });
  await sleep(500);
  check(!(await stranger.frames().find((f) => /preview\.html/.test(f.url()))?.evaluate(() => !!document.querySelector(".zone"))), "outside preview mode the page does not accept a design from anywhere");
  await host.context().close();
  await stranger.context().close();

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
