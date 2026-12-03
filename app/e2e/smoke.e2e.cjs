// End-to-end smoke test: real server, real media, real browser.
//   npm run build && npm run e2e
// Needs Playwright (not a dependency of the project: `npm i -D playwright`), ffmpeg and the server's `npm install`.
const { spawn, execFileSync } = require("node:child_process");
const { mkdtempSync, readFileSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { chromium } = require("playwright");

const SERVER_PORT = 8123;
const APP_PORT = 4173;
const ADMIN = "admin-e2e";
const PLAYER = "player-e2e";
const api = `http://127.0.0.1:${SERVER_PORT}`;
const work = mkdtempSync(join(tmpdir(), "reelstore-e2e-"));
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
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await sleep(250);
  }
  throw new Error(`${url} did not come up`);
}

function makeMedia() {
  const video = (name, color, seconds) =>
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", `color=c=${color}:s=640x360:r=25:d=${seconds}`, "-c:v", "libvpx", "-b:v", "200k", join(work, name)]);
  video("one.webm", "red", 3);
  video("two.webm", "blue", 3);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=green:s=640x360", "-frames:v", "1", join(work, "still.png")]);
}

async function admin(path, options = {}) {
  const res = await fetch(`${api}/api/admin/${path}`, { ...options, headers: { Authorization: `Bearer ${ADMIN}`, ...(options.headers ?? {}) } });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}
const upload = (file) => admin(`media?name=${file}`, { method: "PUT", body: readFileSync(join(work, file)) });

/** Distinct media currently visible on screen, as `video:<src>` / `img:<src>`. */
const visibleMedia = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("video, img")]
      .filter((el) => el.parentElement && getComputedStyle(el.parentElement).visibility === "visible")
      .map((el) => `${el.tagName.toLowerCase()}:${el.currentSrc || el.src}`),
  );

async function distinctOver(page, ms) {
  const seen = new Set();
  const end = Date.now() + ms;
  while (Date.now() < end) {
    for (const m of await visibleMedia(page)) seen.add(m);
    await sleep(150);
  }
  return seen;
}

(async () => {
  makeMedia();
  start("node", ["src/index.js"], {
    cwd: resolve(__dirname, "../../server"),
    env: { ...process.env, PORT: String(SERVER_PORT), DATA_DIR: join(work, "data"), REELSTORE_ADMIN_TOKEN: ADMIN, REELSTORE_TOKEN: PLAYER },
  });
  start("npx", ["vite", "preview", "--port", String(APP_PORT), "--strictPort"], { cwd: resolve(__dirname, "..") });
  await waitFor(`${api}/health`);
  await waitFor(`http://127.0.0.1:${APP_PORT}/`);

  const one = await upload("one.webm");
  const two = await upload("two.webm");
  const still = await upload("still.png");
  const carousel = await admin("carousels", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Shop",
      orientation: "landscape",
      transition: { type: "fade", durationMs: 400 },
      items: [{ mediaId: one.id }, { mediaId: still.id, durationMs: 2000 }, { mediaId: two.id, transition: { type: "slide-left", durationMs: 400 } }],
    }),
  });
  // A carousel for the other orientation must never reach this player.
  await admin("carousels", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Tall", orientation: "portrait", items: [{ mediaId: two.id }] }),
  });

  const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  const context = await browser.newContext({ viewport: { width: 960, height: 540 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(
    ([serverUrl, token]) => {
      if (!localStorage.getItem("reelstore:settings")) {
        localStorage.setItem("reelstore:settings", JSON.stringify({ state: { serverUrl, token, orientation: "landscape", pollSeconds: 10 }, version: 1 }));
      }
    },
    [api, PLAYER],
  );
  await page.goto(`http://127.0.0.1:${APP_PORT}/`);

  // 1. It downloads, stores locally and plays all three items in a loop.
  const seen = await distinctOver(page, 14_000);
  assert([...seen].filter((m) => m.startsWith("video:")).length >= 2, `plays both videos (saw ${[...seen].length} distinct sources)`);
  assert([...seen].some((m) => m.startsWith("img:")), "shows the image");
  assert([...seen].every((m) => m.includes("blob:")), "plays from the local store, not from the network");
  const stored = await page.evaluate(async () => (await (await caches.open("reelstore-media-v1")).keys()).length);
  assert(stored === 3, `3 files stored locally (found ${stored})`);
  await page.screenshot({ path: join(work, "player.png") });

  // 2. No controls on screen by default, even after a tap.
  await page.mouse.click(480, 270);
  await sleep(300);
  assert((await page.locator("button[aria-label='Pausar']").count()) === 0, "no controls shown when disabled");

  // 3. A server change reaches the running player without a reload (WebSocket), keeping what is playing.
  await page.evaluate(() => (window.__marker = "same-page"));
  await admin(`carousels/${carousel.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Shop", orientation: "landscape", transition: { type: "zoom", durationMs: 300 }, items: [{ mediaId: still.id, durationMs: 1500 }] }),
  });
  await sleep(4000);
  const after = await distinctOver(page, 3500);
  assert(after.size >= 1 && [...after].every((m) => m.startsWith("img:")), "after the update only the image plays");
  assert((await page.evaluate(() => window.__marker)) === "same-page", "no page reload was needed");
  const storedAfter = await page.evaluate(async () => (await (await caches.open("reelstore-media-v1")).keys()).length);
  assert(storedAfter === 1, `unused videos were deleted from the device (left: ${storedAfter})`);

  // 3b. Nothing to play: a moving screensaver, never a frozen black screen that looks like a broken video.
  const put = (items) =>
    admin(`carousels/${carousel.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Shop", orientation: "landscape", transition: { type: "fade", durationMs: 300 }, items }),
    });
  await put([]);
  await page.getByTestId("screensaver").waitFor({ timeout: 10_000 });
  assert((await page.getByTestId("screensaver-message").innerText()).includes("no tiene carruseles activos"), "empty carousel shows the screensaver with the reason");
  assert((await visibleMedia(page)).length === 0, "no media element is shown behind it");
  const logo = page.locator(".screensaver-logo");
  const at = async () => (await logo.boundingBox());
  const first = await at();
  await sleep(4000);
  const second = await at();
  assert(Math.abs(first.x - second.x) + Math.abs(first.y - second.y) > 2, "the screensaver logo moves (keeps the screen alive)");
  await page.screenshot({ path: join(work, "screensaver.png") });

  // 3c. A file that is there but cannot be decoded also ends in the screensaver, not a black screen.
  writeFileSync(join(work, "bad.webm"), Buffer.alloc(4096, 7));
  const bad = await upload("bad.webm");
  await put([{ mediaId: bad.id }]);
  await page.getByTestId("screensaver-message").filter({ hasText: "No se pudo reproducir" }).waitFor({ timeout: 25_000 });
  assert(true, "an undecodable video shows the screensaver with the reason");

  // 3d. Content comes back: playback resumes by itself and the screensaver goes away.
  await put([{ mediaId: still.id, durationMs: 1500 }]);
  await page.waitForFunction(() => !document.querySelector("[data-testid=screensaver]") && document.querySelector("img[src^='blob:']"), null, { timeout: 25_000 });
  assert(true, "valid content replaces the screensaver again");

  // 3e. Choosing the playlist in the app: tick one, only that one plays; "play all" brings the rest back.
  const segunda = await admin("carousels", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Segunda", orientation: "landscape", items: [{ mediaId: two.id }] }),
  });
  const openSettings = async () => {
    for (let i = 0; i < 5; i++) await page.mouse.click(930, 20);
    await page.getByRole("heading", { name: "Estado" }).waitFor();
  };
  // The navigation exists twice (island column and phone bar); the visible one is the one that answers.
  const goTo = async (name) => page.locator("nav[aria-label='Secciones de ajustes']:visible").getByRole("button", { name }).click();
  const saveChanges = async () => page.getByRole("button", { name: "Guardar cambios" }).click();
  const backToPlayer = async () => page.getByRole("button", { name: "Volver al reproductor" }).first().click();
  await sleep(1500);
  await openSettings();
  await goTo("Contenido");
  await page.getByRole("checkbox", { name: /Segunda/ }).waitFor({ state: "attached", timeout: 10_000 });
  await page.getByRole("checkbox", { name: /Segunda/ }).check({ force: true });
  const storedIds = () => page.evaluate(() => JSON.parse(localStorage.getItem("reelstore:settings")).state.carouselIds);
  assert(JSON.stringify(await storedIds()) !== JSON.stringify([segunda.id]), "ticking a playlist changes nothing until it is saved");
  await saveChanges();
  await sleep(300);
  assert(JSON.stringify(await storedIds()) === JSON.stringify([segunda.id]), "saving stores the chosen playlist");
  await backToPlayer();
  await page.waitForFunction(() => document.querySelector("video") !== null, null, { timeout: 20_000 });
  const only = await distinctOver(page, 6000);
  assert(only.size > 0 && [...only].every((m) => m.startsWith("video:")), "only the chosen playlist plays (the image playlist is gone)");

  await openSettings();
  await goTo("Contenido");
  await page.getByRole("button", { name: "Reproducir todas" }).click();
  await saveChanges();
  await backToPlayer();
  const everything = await distinctOver(page, 14_000);
  assert([...everything].some((m) => m.startsWith("video:")) && [...everything].some((m) => m.startsWith("img:")), "'play all' brings every playlist back");
  await admin(`carousels/${segunda.id}`, { method: "DELETE" });
  await sleep(6000);

  // 4. Rebooting with the server down still plays the stored content.
  children[0].kill();
  await sleep(500);
  await page.reload();
  const offline = await distinctOver(page, 3000);
  assert([...offline].some((m) => m.startsWith("img:")), "plays stored content with the server offline");

  // 5. Controls on: tap shows them; 5 taps in the corner open the settings.
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("reelstore:settings"));
    s.state.showControls = true;
    localStorage.setItem("reelstore:settings", JSON.stringify(s));
  });
  await page.reload();
  await sleep(1500);
  await page.mouse.click(480, 270);
  await page.getByRole("button", { name: "Pausar" }).waitFor({ timeout: 3000 });
  assert(true, "controls appear on tap when enabled");
  for (let i = 0; i < 5; i++) await page.mouse.click(930, 20);
  await page.getByRole("heading", { name: "Estado" }).waitFor({ timeout: 5000 });
  assert(true, "5 taps in the corner open the settings");

  // 6. Changes are a draft: the switch knob works, nothing is stored until "Guardar cambios", and "Descartar" undoes them.
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("reelstore:settings")).state);
  const knob = (label) => page.locator("[data-slot=switch]", { hasText: label }).locator("[data-slot=switch-control]");
  const before = await saved();
  await goTo("Reproducción");
  await knob("Mostrar controles").click();
  await knob("Sonido en los videos").click();
  await knob("Mostrar puntos").click();
  await page.getByText("3 cambios sin guardar").waitFor({ timeout: 3000 });
  assert(true, "the save island appears and counts the changes");
  assert(JSON.stringify(await saved()) === JSON.stringify(before), "the draft is not applied before saving");
  await page.getByRole("button", { name: "Descartar" }).click();
  await sleep(300);
  assert((await page.getByRole("button", { name: "Guardar cambios" }).count()) === 0, "discarding removes the pending changes");
  await knob("Mostrar controles").click();
  await knob("Sonido en los videos").click();
  await knob("Mostrar puntos").click();
  await saveChanges();
  await sleep(300);
  const afterSave = await saved();
  assert(afterSave.showControls === !(before.showControls ?? false), "saving applies 'show controls' (tapped on the knob)");
  assert(afterSave.muted === !(before.muted ?? true), "saving applies the sound switch");
  assert(afterSave.showDots === !(before.showDots ?? false), "saving applies the dots switch");

  // 7. Sections are pages in order, security last; leaving with unsaved changes asks first.
  const labels = await page.locator("nav[aria-label='Secciones de ajustes']:visible").getByRole("button").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") || e.textContent));
  assert(
    JSON.stringify(labels.map((l) => l.trim())) === JSON.stringify(["Estado", "Conexión", "Contenido", "Reproducción", "Dispositivo", "Seguridad"]),
    `settings sections in order, security last (${labels.join(" > ")})`,
  );
  await knob("Mostrar puntos").click();
  await page.getByRole("button", { name: "Volver al reproductor" }).first().click();
  await page.getByRole("alertdialog").getByText("Hay cambios sin guardar").waitFor({ timeout: 3000 });
  await page.getByRole("button", { name: "Seguir editando" }).click();
  assert(true, "leaving with unsaved changes asks first");
  await page.getByRole("button", { name: "Descartar" }).click();

  // 8. Risky actions (Seguridad, last section) ask first: cancelling keeps everything, confirming does the job.
  await goTo("Seguridad");
  await page.getByRole("heading", { name: "Zona de riesgo" }).waitFor();
  const storedCount = () => page.evaluate(async () => (await (await caches.open("reelstore-media-v1")).keys()).length);
  assert((await storedCount()) > 0, "there is stored content before the test");
  await page.getByRole("button", { name: "Borrar contenido guardado" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancelar" }).click();
  await sleep(300);
  assert((await storedCount()) > 0, "cancelling 'delete stored content' keeps the files");

  // 8b. The PIN is set with the on-screen pad (no system keyboard), applied on save, and then asked at the gate.
  await page.getByRole("button", { name: "Poner un PIN" }).click();
  for (const d of "2468") await page.getByRole("dialog", { name: "Nuevo PIN" }).getByRole("button", { name: d, exact: true }).click();
  await page.getByRole("button", { name: "Usar este PIN" }).click();
  await saveChanges();
  await sleep(300);
  assert((await saved()).pin === "2468", "the PIN typed on the pad is stored on save");
  await backToPlayer();
  await page.waitForFunction(() => document.querySelector("video, img[src^='blob:']"), null, { timeout: 20_000 });
  for (let i = 0; i < 5; i++) await page.mouse.click(930, 20);
  const gate = page.getByRole("dialog", { name: "Ajustes protegidos" });
  await gate.waitFor({ timeout: 5000 });
  for (const d of "1111") await gate.getByRole("button", { name: d, exact: true }).click();
  await gate.getByRole("button", { name: "Abrir" }).click();
  await gate.getByText("PIN incorrecto. Te quedan 2 intentos.").waitFor({ timeout: 3000 });
  assert(true, "a wrong PIN says how many tries are left");
  for (const d of "2468") await gate.getByRole("button", { name: d, exact: true }).click();
  await gate.getByRole("button", { name: "Abrir" }).click();
  await page.getByRole("heading", { name: "Estado" }).waitFor({ timeout: 5000 });
  assert(true, "the right PIN opens the settings");

  await goTo("Seguridad");
  await page.getByRole("button", { name: "Borrar contenido guardado" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Borrar contenido guardado" }).click();
  await sleep(1500);
  assert((await storedCount()) === 0, "confirming 'delete stored content' empties the store");

  if (!(await page.getByRole("button", { name: "Restablecer ajustes" }).count())) {
    // The page reloaded after deleting: back in through the corner, the PIN and the Seguridad page.
    for (let i = 0; i < 5; i++) await page.mouse.click(930, 20);
    const again = page.getByRole("dialog", { name: "Ajustes protegidos" });
    await again.waitFor({ timeout: 5000 });
    for (const d of "2468") await again.getByRole("button", { name: d, exact: true }).click();
    await again.getByRole("button", { name: "Abrir" }).click();
    await goTo("Seguridad");
  }
  await page.getByRole("button", { name: "Restablecer ajustes" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Restablecer ajustes" }).click();
  await sleep(500);
  const factory = await saved();
  assert(factory.serverUrl === "" && factory.pin === "", "confirming 'reset settings' returns to factory values");

  assert(errors.length === 0, `no uncaught page errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  console.log(`screenshot: ${join(work, "player.png")}`);
  await browser.close();
})()
  .then(() => {
    children.forEach((c) => c.kill());
    process.exit(0);
  })
  .catch((error) => {
    console.error(error.message);
    children.forEach((c) => c.kill());
    process.exit(1);
  });
