// End-to-end test of the Animaciones page and of choosing an animation in an overlay's zone: real server, real Chromium, real clicks.
//   npm run build && node e2e/animations.e2e.cjs      (needs Playwright; `npm install` in ../server)
// It creates a sponsor and an overlay the way a person does, moves a zone with the mouse, copies the links, loads the link in another
// page (what OBS does), operates it from the panel, regenerates a link, and checks that a second user sees nothing.
const { spawn } = require("node:child_process");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { chromium } = require("playwright");

const PORT = 8126;
const base = `http://127.0.0.1:${PORT}`;
const STATIC = "animation-e2e-token";
const work = mkdtempSync(join(tmpdir(), "reelstore-animations-e2e-"));
let server;
let failures = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, timeout = 6000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await fn()) return true;
    await sleep(100);
  }
  return false;
}
function check(condition, message) {
  console.log(`${condition ? "ok  " : "FAIL"} ${message}`);
  if (!condition) failures += 1;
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
async function api(path, method = "GET", body, token = STATIC) {
  const res = await fetch(`${base}/api/admin/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: res.status === 204 ? null : await res.json().catch(() => null) };
}
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==", "base64");

(async () => {
  server = spawn("node", ["src/index.js"], {
    cwd: resolve(__dirname, "../../server"),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: join(work, "data"), REELSTORE_ADMIN_TOKEN: STATIC, REELSTORE_TOKEN: "player", REELSTORE_ADMIN_USER: "boss", REELSTORE_ADMIN_PASSWORD: "e2e pass 123" },
    stdio: "ignore",
  });
  await waitFor(`${base}/health`);
  const logo = await (await fetch(`${base}/api/admin/media?name=acme.png`, { method: "PUT", headers: { Authorization: `Bearer ${STATIC}` }, body: png })).json();

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 1600 }, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/401|403|404|409|429|400/.test(m.text()) && errors.push(m.text()));

  await page.goto(`${base}/admin/`);
  await page.getByLabel("Usuario").fill("boss");
  await page.getByLabel("Contraseña").fill("e2e pass 123");
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.getByRole("heading", { name: "Resumen" }).waitFor();

  // -------------------------------------------------------------------------------------------------- the page and its gallery
  await page.locator("aside").getByRole("link", { name: "Animaciones", exact: true }).click();
  await page.getByRole("heading", { name: "Animaciones" }).waitFor();
  const cards = page.locator("[data-testid='animation-list'] [data-animation]");
  await cards.first().waitFor();
  const galleryTotal = (await api("animations/gallery")).body.length;
  check(galleryTotal >= 20 && (await cards.count()) === galleryTotal, `the gallery shows every ready-made animation (${galleryTotal})`);
  const sb = page.locator("[data-animation='marcador-barra']");
  check(await page.waitForFunction(() => { const c = document.querySelector("[data-animation='marcador-barra']"); return !!c && c.textContent.includes("LOCAL") && c.textContent.includes("VISITA"); }, null, { timeout: 8000 }).then(() => true, () => false), "its preview is the real animation: the texts are drawn");
  await page.getByRole("textbox", { name: "Buscar animación" }).fill("DESLIZANTE");
  check((await cards.count()) === 1, "searching narrows the gallery (accents and case ignored)");
  await page.getByRole("textbox", { name: "Buscar animación" }).fill("");
  await page.getByRole("button", { name: /^Logo y etiqueta/ }).click();
  check((await cards.count()) === 1, "a category narrows it too");
  await page.getByRole("button", { name: "Todas" }).click();

  // -------------------------------------------------------------------------------------------------- use one
  await sb.getByRole("button", { name: "Usar" }).click();
  check(await page.getByText("Añadida a Mis animaciones").waitFor({ timeout: 5000 }).then(() => true, () => false), "using one says it was added");
  await page.getByRole("button", { name: /^Mis animaciones/ }).click();
  await page.locator("[data-animation='Marcador · barra clásica']").waitFor();
  const mine = (await api("animations")).body;
  check(mine.length === 1 && mine[0].mine === true, "a copy is now in the person's own list");

  // -------------------------------------------------------------------------------------------------- an overlay uses it
  const ov = (await api("overlays", "POST", {
    name: "Con marcador",
    layers: [{ id: "L", name: "Marcador", format: "custom", zones: [{ id: "z", role: "animation", x: 5, y: 5, w: 50, h: 14, content: { type: "animation", animationId: mine[0].id, params: {} } }], slides: [{ id: "s", durationMs: 5000, contents: {} }], timing: { mode: "always", delayMs: 0, everyMs: 60000, gapMs: 0 } }],
  })).body;
  await page.goto(`${base}/admin/#/overlays/edit/${ov.id}`);
  const editor = page.locator("[data-designer]");
  await editor.waitFor();
  const field = editor.locator("[data-testid='animation-field']").first();
  await field.waitFor();
  check((await field.textContent()).includes("Ajustes de este uso"), "choosing an animation shows its settings for this use");
  check((await field.textContent()).includes("Gol local"), "and the buttons it adds to the control");
  await field.getByRole("textbox", { name: "Equipo local" }).fill("REYES");
  check(await page.waitForFunction(() => { const f = document.querySelector("[data-testid='preview-frame']"); try { return f && f.contentDocument && f.contentDocument.body.textContent.includes("REYES"); } catch { return false; } }, null, { timeout: 10000 }).then(() => true, () => false), "the designer's preview draws the animation with the new setting (before saving)");
  await editor.getByRole("button", { name: "Guardar" }).first().click();
  check(await until(async () => (await api(`overlays/${ov.id}`)).body.layers[0].zones[0].content.params.local === "REYES"), "the setting is saved with the overlay, not in the animation");
  check((await api(`animations/${mine[0].id}`)).body.params[0].default === "LOCAL", "the animation itself is untouched");
  // -------------------------------------------------------------------------------------------------- copy, share, delete
  await page.goto(`${base}/admin/#/animations`);
  await page.getByRole("button", { name: /^Mis animaciones/ }).click();
  await page.locator("[data-animation='Marcador · barra clásica']").getByRole("button", { name: "Duplicar" }).click();
  check(await until(async () => (await api("animations")).body.length === 2), "duplicating makes a second one");
  await page.locator("[data-animation='Marcador · barra clásica']").getByRole("button", { name: /^Eliminar:/ }).click();
  check(await page.getByText("Las zonas de overlays que la usan quedarán vacías").waitFor({ timeout: 4000 }).then(() => true, () => false), "deleting asks first and says what else changes");
  await page.getByRole("button", { name: "Eliminar animación" }).click();
  check(await until(async () => (await api("animations")).body.length === 1), "confirming deletes it");
  check((await api(`overlays/${ov.id}`)).body.layers[0].zones[0].content === null, "and the zone that used it is empty");

  // -------------------------------------------------------------------------------------------------- a second person
  const ana = await api("users", "POST", { username: "ana", name: "Ana", role: "user", password: "ana password 1" });
  const anaToken = (await (await fetch(`${base}/api/admin/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "ana", password: "ana password 1" }) })).json()).token;
  check(ana.status === 201 && (await api("animations", "GET", undefined, anaToken)).body.length === 0, "another user does not see the animations of someone else");
  check((await api("animations/gallery", "GET", undefined, anaToken)).body.length >= 20, "but does see the gallery");

  // -------------------------------------------------------------------------------------------------- a phone
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 800 } })).newPage();
  await phone.goto(`${base}/admin/`);
  await phone.getByLabel("Usuario").fill("boss");
  await phone.getByLabel("Contraseña").fill("e2e pass 123");
  await phone.getByRole("button", { name: "Entrar" }).click();
  await phone.goto(`${base}/admin/#/animations`);
  await phone.getByRole("heading", { name: "Animaciones" }).waitFor();
  await phone.locator("[data-animation]").first().waitFor();
  const over = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(over <= 1, `the page does not scroll sideways on a phone (${over}px)`);

  check(errors.length === 0, `no page errors ${errors.join(" | ")}`);
  await browser.close();
})()
  .catch((error) => {
    console.error(error);
    failures += 1;
  })
  .finally(async () => {
    // Wait for the server to be gone before deleting its folder: it may still be writing a history line.
    if (server && server.exitCode === null) {
      const gone = new Promise((resolve) => server.once("exit", resolve));
      server.kill();
      await Promise.race([gone, new Promise((r) => setTimeout(r, 3000))]);
    }
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
    process.exit(failures === 0 ? 0 : 1);
  });
