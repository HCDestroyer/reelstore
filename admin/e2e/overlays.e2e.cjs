// End-to-end test of the Overlays page: real server, real Chromium, real clicks and drags.
//   npm run build && node e2e/overlays.e2e.cjs      (needs Playwright; `npm install` in ../server)
// It creates a sponsor and an overlay the way a person does, moves a zone with the mouse, copies the links, loads the link in another
// page (what OBS does), operates it from the panel, regenerates a link, and checks that a second user sees nothing.
const { spawn } = require("node:child_process");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { chromium } = require("playwright");

const PORT = 8125;
const base = `http://127.0.0.1:${PORT}`;
const STATIC = "overlay-e2e-token";
const work = mkdtempSync(join(tmpdir(), "reelstore-overlays-e2e-"));
let server;
let failures = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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

  // -------------------------------------------------------------------------------------------------- the page
  await page.locator("aside").getByRole("link", { name: "Overlays", exact: true }).click();
  await page.getByRole("heading", { name: "Overlays" }).waitFor();
  check(await page.getByText("Todavía no hay overlays").waitFor({ timeout: 8000 }).then(() => true, () => false), "an empty server explains what an overlay is for");

  // ---------------------------------------------------------------------------------------------- a sponsor
  await page.getByRole("button", { name: "Patrocinadores" }).click();
  await page.getByText("Todavía no hay patrocinadores").waitFor();
  await page.getByRole("button", { name: "Nuevo patrocinador" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Nombre de la marca").fill("ACME");
  await dialog.getByRole("button", { name: "Añadir logo" }).last().click();
  await dialog.getByText("acme ★").waitFor();
  check(true, "a logo from the library is added to the sponsor (the first one is the default)");
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await page.locator("[data-sponsor=ACME]").waitFor();
  check((await api("sponsors")).body[0].logoMediaIds.length === 1, "the sponsor is saved with its logo");

  // ------------------------------------------------------------------------------------------------ an overlay
  await page.getByRole("button", { name: "Overlays", exact: true }).first().click();
  await page.getByRole("button", { name: "Nuevo overlay" }).click();
  const editor = page.locator("[data-designer]");
  await editor.waitFor();
  check(/#\/overlays\/edit\/new/.test(page.url()), "the designer is a page of its own, with its own address (it can open in a new window)");
  await editor.getByLabel("Nombre", { exact: true }).fill("Partido del sábado");
  await editor.getByRole("button", { name: "Añadir capa" }).click();
  await editor.locator("[data-layer-editor]").waitFor();
  check(true, "adding a layer of the catalogue opens its editor");
  // The recurring logo starts with one image zone; choose the sponsor for it.
  const zoneForm = editor.locator("[data-zone-form]");
  await zoneForm.getByTestId("pick-field").first().click();
  const picker = page.getByTestId("media-picker");
  await picker.waitFor();
  check((await picker.locator("[data-item='ACME'] img").count()) === 1, "the picker shows the sponsor's logo itself, not just its name");
  await picker.getByRole("button", { name: /Biblioteca/ }).click();
  check((await picker.locator("[data-item] img").count()) >= 1, "and the library's pictures as thumbnails");
  await picker.getByRole("button", { name: /Patrocinadores/ }).click();
  check(/Nada elegido|Elige uno/.test(await picker.getByTestId("picker-preview").textContent()), "before choosing, the preview asks to pick one");
  await picker.getByLabel("Buscar por nombre").fill("zzz");
  check((await picker.locator("[data-item]").count()) === 0 && (await picker.getByText("Nada coincide").count()) === 1, "searching narrows the tiles (and says when nothing matches)");
  await picker.getByLabel("Buscar por nombre").fill("acm");
  await picker.locator("[data-item='ACME']").click();
  check((await picker.getByTestId("picker-preview").locator("img").count()) === 1 && /ACME/.test(await picker.getByTestId("picker-preview").textContent()), "choosing a tile shows it large in the preview before using it");
  await page.getByRole("button", { name: "Usar esta" }).click();
  await picker.waitFor({ state: "detached" });
  check(/ACME/.test(await zoneForm.getByTestId("pick-field").first().textContent()) && (await zoneForm.getByTestId("pick-field").first().locator("img").count()) === 1, "the field now shows the logo and its name");
  // Always on, so the output shows it at once.
  await editor.getByRole("tab", { name: /^Cuándo/ }).first().click();
  await editor.getByRole("button", { name: /Modo/ }).first().click();
  await page.getByRole("option", { name: "Siempre", exact: true }).click();

  // The calendar: open since 2020, so the checks below still see the layer; days and the daily window are tried and put back.
  const schedule = editor.getByTestId("schedule");
  await editor.getByRole("tab", { name: /Calendario/ }).first().click();
  check(/Sin límite|Limitar a un calendario/.test(await schedule.textContent()), "the calendar is a tab of the layer");
  await schedule.getByText("Limitar a un calendario").waitFor();
  await schedule.getByText("Limitar a un calendario").click();
  await schedule.getByLabel("Desde").fill("2020-01-01T00:00");
  const monday = schedule.getByRole("button", { name: "Lunes" });
  await monday.click();
  check((await monday.getAttribute("aria-pressed")) === "true" && /lun/.test(await schedule.getByTestId("schedule-summary").textContent()), "a weekday is chosen and the summary says so");
  await monday.click();
  check((await monday.getAttribute("aria-pressed")) === "false", "and chosen again it is cleared");
  check(/desde 2020-01-01 00:00/.test(await schedule.getByTestId("schedule-summary").textContent()), "the summary names the start date on the calendar's own clock");
  check(/●/.test(await editor.getByRole("tab", { name: /Calendario/ }).first().textContent()), "and the tab carries a dot while a calendar is on");

  // Times are typed the way people say them, and the system turns them into seconds.
  await editor.getByRole("tab", { name: /Elementos/ }).first().click();
  const slideFold = editor.locator("[data-section=slides] [data-slide]").first();
  const duration = slideFold.getByLabel("Duración en pantalla");
  await duration.fill("1:30");
  check(/Entendido: 1 min 30 s/.test(await slideFold.getByTestId("duration-hint").textContent()), "typing 1:30 is understood as 1 min 30 s");
  await duration.fill("2 min");
  check(/Entendido: 2 min/.test(await slideFold.getByTestId("duration-hint").textContent()), "and so is 2 min");
  await duration.fill("nada");
  check(/No entiendo ese tiempo/.test(await slideFold.getByTestId("duration-hint").textContent()), "something that is not a time says so, with examples");
  await duration.fill("1 h 30 min");
  check(/máximo 1 h/.test(await slideFold.getByTestId("duration-hint").textContent()), "a time past the limit is brought back to it and the limit is said");
  await duration.fill("1:30");
  await duration.blur();
  check((await duration.inputValue()) === "1 min 30 s", "leaving the field tidies the text up (1 min 30 s)");

  await page.screenshot({ path: join(process.env.SHOTS || work, "editor-tabs.png") });
  // Many elements stay readable: each is a card, one open at a time, and a closed one says how long it lasts and what it shows.
  const add = editor.getByRole("button", { name: "Añadir elemento" });
  for (let n = 0; n < 3; n++) await add.click();
  const folds = editor.locator("[data-section=slides] [data-slide]");
  check((await folds.count()) === 4, "four elements are four cards");
  check((await editor.locator("[data-section=slides] [data-slide][data-expanded=true]").count()) === 1, "only one of them is open (the one just added)");
  check(/1 min 30 s/.test(await folds.first().textContent()) && /ACME/.test(await folds.first().textContent()), "a closed card still says its time and what it shows (ACME)");
  await folds.first().getByRole("button", { name: /Elemento 1/ }).click();
  check((await editor.locator("[data-section=slides] [data-slide][data-expanded=true]").count()) === 1 && (await folds.first().getAttribute("data-expanded")) === "true", "opening another closes the previous one");
  check(/Elementos\s*4/.test(await editor.getByRole("tab", { name: /Elementos/ }).first().textContent()), "and the tab counts them (Elementos 4)");
  for (let n = 0; n < 3; n++) await editor.locator("[data-section=slides] [data-slide]").last().getByRole("button", { name: "Quitar elemento" }).click();
  check((await folds.count()) === 1, "the extra ones are removed again");

  // Drag the zone with the mouse, resize it with a handle.
  await editor.getByRole("tab", { name: /^Zonas/ }).first().click();
  const canvas = editor.locator("[aria-label=Zonas]").first();
  const zone = canvas.locator("[data-zone=brand]");
  await canvas.scrollIntoViewIfNeeded(); // the dialog scrolls inside: a mouse outside the window would hit the backdrop
  const box = await zone.boundingBox();
  const canvasBox = await canvas.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + canvasBox.width * 0.2, box.y + box.height / 2 - canvasBox.height * 0.1, { steps: 6 });
  await page.mouse.up();
  const moved = await zone.boundingBox();
  check(Math.abs(moved.x - (box.x + canvasBox.width * 0.2)) < 8 && Math.abs(moved.y - (box.y - canvasBox.height * 0.1)) < 8, `dragging a zone on the canvas moves it (${Math.round(box.x)},${Math.round(box.y)} -> ${Math.round(moved.x)},${Math.round(moved.y)})`);
  const handle = zone.locator("[data-handle=se]");
  const hb = await handle.boundingBox();
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2 + canvasBox.width * 0.1, hb.y + hb.height / 2 + canvasBox.height * 0.1, { steps: 6 });
  await page.mouse.up();
  const resized = await zone.boundingBox();
  check(resized.width > moved.width + canvasBox.width * 0.05, `a handle resizes it (${Math.round(moved.width)} -> ${Math.round(resized.width)} px wide)`);
  check((await zoneForm.getByText(/px en el lienzo/).textContent()).includes("×"), "its size is shown in pixels of the canvas");

  // The L frame says where the programme goes.
  // With a layer already there the formats hide behind one button (the page does not fill up); with none they are in plain sight.
  check((await editor.locator("[data-format]").count()) === 0 && (await editor.getByTestId("add-layer-open").count()) === 1, "once there are layers, the format choice is a single button, not a wall of cards");
  await editor.getByTestId("add-layer-open").click();
  const chooser = page.getByRole("dialog");
  await chooser.locator("[data-format=l-frame]").waitFor();
  check((await chooser.locator("[data-format] span[aria-hidden] span").count()) > 10, "inside it the formats are small drawings of their zones");
  await chooser.locator("[data-format=l-frame]").click();
  await chooser.getByRole("button", { name: /Añadir capa: / }).click();
  await editor.getByText("Ventana del programa").first().waitFor({ state: "attached" });
  check((await editor.getByText(/1786 × 972 px/).count()) > 0, "the L frame shows its window in pixels (1786 × 972): where the programme must be scaled to");

  // The preview: the real output page, with the design as it is now (not saved yet).
  const preview = editor.getByTestId("preview");
  const pv = page.frameLocator("[data-testid=preview-frame]");
  const firstRow = preview.locator("[data-preview-layer]").first();
  check(await pv.locator(".zone.image").first().waitFor({ timeout: 8000 }).then(() => true, () => false), "the preview draws the design that has not been saved yet");
  check(await pv.locator(".zone.image img").first().evaluate((img) => img.complete && img.naturalWidth > 0).catch(() => false) || (await pv.locator(".zone img").count()) > 0, "with the sponsor's real logo in it");
  check(await firstRow.getByTestId("preview-status").filter({ hasText: "En pantalla" }).waitFor({ timeout: 6000 }).then(() => true, () => false), "each layer says what it is doing in the preview (an always-on layer: En pantalla)");
  await preview.getByRole("button", { name: "×30" }).click();
  check((await preview.getByRole("button", { name: "×30" }).getAttribute("aria-pressed")) === "true", "the clock of the simulation can run faster");
  await preview.getByRole("button", { name: "Verde" }).click();
  check((await preview.getByRole("button", { name: "Verde" }).getAttribute("aria-pressed")) === "true", "and the backdrop can be changed to judge legibility");
  await firstRow.getByRole("button", { name: "Ocultar" }).click();
  check(await firstRow.getByTestId("preview-status").filter({ hasText: "Apagada" }).waitFor({ timeout: 6000 }).then(() => true, () => false), "Ocultar in the preview takes the layer off, as it does on the control page");
  await firstRow.getByRole("button", { name: "Mostrar" }).click();
  check(await firstRow.getByTestId("preview-status").filter({ hasText: "En pantalla" }).waitFor({ timeout: 6000 }).then(() => true, () => false), "and Mostrar puts it back");
  await preview.getByRole("button", { name: "×1", exact: true }).click();
  const dirtyChip = await editor.getByText("Cambios sin guardar").count();
  check(dirtyChip === 1, "the bar says there are unsaved changes");

  // Not saved without a name for a scene, then a scene that switches the layers.
  await editor.getByRole("button", { name: "Añadir escena" }).click();
  await editor.getByRole("button", { name: "Guardar" }).click();
  await editor.getByText("Cada escena necesita un nombre.").waitFor();
  check(true, "a scene without a name is caught before saving");
  await editor.getByRole("textbox", { name: "Nombre de la escena" }).fill("Normal");
  await editor.getByRole("button", { name: "Guardar" }).click();
  await page.locator("[data-overlay='Partido del sábado']").waitFor();
  const saved = (await api("overlays")).body[0];
  check(saved.layers.length === 2 && saved.scenes.length === 1, "the overlay is saved with its two layers and its scene");
  const logoZone = saved.layers[0].zones.find((z) => z.id === "brand");
  check(Math.abs(logoZone.x - 22) < 3, `the position chosen with the mouse was saved (x ${logoZone.x}%, it started at 2%)`);
  check(logoZone.content?.type === "sponsor", "and the sponsor chosen for the zone");
  check(saved.layers[0].slides[0].durationMs === 90_000, "the time typed as 1:30 was saved as 90 seconds");
  check(saved.layers[0].schedule && typeof saved.layers[0].schedule.from === "number" && saved.layers[0].schedule.to === null && saved.layers[0].schedule.days.length === 0, "the calendar was saved with the layer");

  // -------------------------------------------------------------------------------------------------- the links
  await page.locator("[data-overlay='Partido del sábado']").getByRole("button", { name: "Enlaces" }).click();
  const links = page.getByRole("dialog");
  await links.getByTestId("link-output").waitFor();
  const outLink = await links.getByTestId("link-output").inputValue();
  const ctlLink = await links.getByTestId("link-control").inputValue();
  check(outLink.startsWith(`${base}/o/ou_`) && ctlLink.startsWith(`${base}/c/oc_`), "the two links are built on the server's address");
  await links.getByRole("button", { name: /^Copiar: Enlace de salida/ }).click();
  await page.getByText("Enlace copiado.").waitFor();
  check((await page.evaluate(() => navigator.clipboard.readText())) === outLink, "the copy button puts the link on the clipboard");
  await links.getByLabel("Fondo de color para apps sin transparencia").fill("00ff00");
  check((await links.getByTestId("link-output").inputValue()) === `${outLink}?bg=00ff00`, "a chroma colour is added to the output link only");
  await links.getByTestId("triggers").getByRole("button", { name: /^Copiar: Alternar/ }).first().click();
  const triggerUrl = await page.evaluate(() => navigator.clipboard.readText());
  check(triggerUrl.startsWith(`${base}/c/oc_`) && /\/do\/layer\/.+\/toggle$/.test(triggerUrl), `a trigger link is copied (${triggerUrl.replace(/oc_[^/]+/, "oc_…")})`);
  const fired = await fetch(triggerUrl);
  check(fired.status === 200 && (await fired.json()).ok === true, "and opening it runs the command");
  await fetch(triggerUrl); // toggled twice: the layer is back as it was for the checks below
  await links.getByLabel("Dirección del servidor").fill("http://localhost:8080");
  await links.getByText("solo funciona en este equipo", { exact: false }).waitFor();
  check(true, "an address that other devices cannot reach is flagged");
  await links.getByLabel("Dirección del servidor").fill(base);

  // What OBS does: open the output link in a browser of its own.
  const obs = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  await obs.goto(outLink);
  const shown = await obs.waitForFunction(() => { const i = document.querySelector(".zone.image img"); return !!i && i.complete && i.naturalWidth > 0; }, null, { timeout: 8000 }).then(() => true, () => false);
  check(shown, "the link opened in another browser draws the overlay with the sponsor's logo");

  // ------------------------------------------------------------------------------------------- control from the panel
  await page.keyboard.press("Escape");
  await page.locator("[data-overlay='Partido del sábado']").getByRole("button", { name: "Controlar" }).click();
  await page.locator("[data-control-page]").waitFor();
  check(/#\/overlays\/control\//.test(page.url()), "Controlar opens a page of the panel (not a window on top), with its own address");
  const deck = page.frameLocator("[data-testid=control-frame]");
  await deck.locator(".layer").first().waitFor();
  check((await deck.locator(".layer .main").count()) >= 2 && (await deck.locator("#dock").count()) === 1, "it is the same control the phone has: a pad per layer and the dock with pause and hide all");
  await page.screenshot({ path: join(process.env.SHOTS || work, "control-embedded.png") });
  await deck.locator(".layer").first().locator(".more").click();
  await deck.locator(".layer").first().locator(".switch").click();
  await deck.locator("body").press("Escape");
  await sleep(600);
  check((await api("overlays")).body[0].live.layers[saved.layers[0].id].enabled === false, "the switch in the control turns the layer off");
  check(await obs.waitForFunction((id) => { const el = document.querySelector(`[data-layer="${id}"]`); return !!el && (getComputedStyle(el).opacity === "0" || getComputedStyle(el).visibility === "hidden"); }, saved.layers[0].id, { timeout: 6000 }).then(() => true, () => false), "and it leaves the output that is already open");
  await deck.locator(".scene", { hasText: "Normal" }).click();
  await sleep(700);
  check((await api("overlays")).body[0].live.scene !== null, "a scene pad applies the scene");
  await page.getByRole("button", { name: "Volver a Overlays" }).click();
  await page.locator("[data-overlay='Partido del sábado']").waitFor();

  // Copy an overlay to use it as a base: the copy opens in the designer, with a name of its own and links of its own.
  await page.locator("[data-overlay='Partido del sábado']").getByRole("button", { name: /^Duplicar/ }).click();
  await editor.waitFor();
  check(/#\/overlays\/edit\/(?!new)[\w-]+/.test(page.url()), "duplicating opens the copy in the designer");
  check((await editor.getByLabel("Nombre", { exact: true }).inputValue()) === "Partido del sábado (copia)", "the copy is named after the original");
  const both = (await api("overlays")).body;
  const original = both.find((o) => o.name === "Partido del sábado");
  const copy = both.find((o) => o.name === "Partido del sábado (copia)");
  check(!!copy && copy.outKey !== original.outKey && copy.ctlKey !== original.ctlKey && copy.layers.length === original.layers.length, "it has the same layers and links of its own");
  await api(`overlays/${copy.id}`, "DELETE");
  await page.getByRole("button", { name: "Volver a Overlays" }).click();
  await page.locator("[data-overlay='Partido del sábado']").waitFor();

  // The broadcast report: the output page above has been connected for a while.
  await page.waitForTimeout(1200);
  await page.locator("[data-overlay='Partido del sábado']").getByRole("button", { name: "Informe" }).click();
  const report = page.getByRole("dialog");
  await report.getByText("Con salida conectada", { exact: false }).waitFor();
  check(!(await report.getByText("no hubo ninguna salida conectada", { exact: false }).isVisible()), "the report sees the output that is connected");
  check((await report.locator("tbody tr").count()) >= 2, "and lists the sponsor and the layers with their time");
  const [download] = await Promise.all([page.waitForEvent("download"), report.getByRole("button", { name: "Descargar CSV" }).click()]);
  check(/\.csv$/.test(download.suggestedFilename()), "the CSV downloads as a file");
  await report.getByRole("button", { name: "Cerrar" }).last().click();

  // ----------------------------------------------------------------------------------------- regenerate a link
  await page.locator("[data-overlay='Partido del sábado']").getByRole("button", { name: "Enlaces" }).click();
  await links.getByRole("button", { name: "Nuevo enlace de salida" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Generar enlaces nuevos" }).click();
  await page.getByText("Enlace nuevo generado.").waitFor();
  const newOut = await links.getByTestId("link-output").inputValue();
  check(newOut !== outLink && (await fetch(outLink.replace(base, base)).then((r) => r.status)) === 404, "the old output link stops working at once");
  check((await fetch(newOut).then((r) => r.status)) === 200, "and the new one works");
  check((await fetch(ctlLink).then((r) => r.status)) === 200, "the control link was not touched");
  await links.getByRole("button", { name: "Cerrar", exact: true }).last().click();

  // ----------------------------------------------------------------------------------------------- permissions
  const ana = await api("users", "POST", { username: "ana", name: "Ana", role: "user", password: "password-ana" });
  const anaToken = (await (await fetch(`${base}/api/admin/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "ana", password: "password-ana" }) })).json()).token;
  check(ana.status === 201 && (await api("overlays", "GET", undefined, anaToken)).body.length === 0, "another user sees none of this overlay");

  // ------------------------------------------------------------------------------------------------- delete it
  await page.locator("[data-overlay='Partido del sábado']").getByRole("button", { name: /^Eliminar/ }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Eliminar" }).click();
  await page.getByText("Overlay eliminado.").waitFor();
  check((await api("overlays")).body.length === 0 && (await fetch(newOut).then((r) => r.status)) === 404, "deleting the overlay removes it and its links");
  check(errors.length === 0, `no console errors (${errors.join("; ") || "none"})`);

  // ------------------------------------------------------------------------------------------------- a phone video in the library
  {
    const { spawnSync } = require("node:child_process");
    const clip = join(work, "iphone.mov");
    const made = spawnSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=s=320x180:r=25", "-t", "2", "-c:v", "libx265", "-pix_fmt", "yuv420p", "-tag:v", "hvc1", clip]);
    if (made.status === 0) {
      const up = await (await fetch(`${base}/api/admin/media?name=Video%20del%20iPhone.mov`, { method: "PUT", headers: { Authorization: `Bearer ${STATIC}` }, body: readFileSync(clip) })).json();
      await page.goto(`${base}/admin/#/media`);
      const card = page.locator("[data-media]").filter({ hasText: "Video del iPhone" }).first();
      await card.waitFor({ timeout: 8000 }).catch(() => {});
      check(await page.getByText("Convertido para la web").first().waitFor({ timeout: 30000 }).then(() => true, () => false), "a video the browsers cannot show says in the library that it was converted for the web (the list updates by itself)");
      const done = (await api("media")).body.find((m) => m.id === up.id);
      check(done.filename === "Video del iPhone.mp4" && done.convertedFrom === "hevc", "and it was an HEVC .mov that is now an MP4");
    } else {
      check(true, "(no HEVC encoder in this ffmpeg: the phone video check was skipped)");
    }
  }

  // ------------------------------------------------------------------------------------------------- on a phone
  const formats = (await api("overlays/formats")).body;
  await api("overlays", "POST", { name: "Para el móvil", layers: [formats.find((f) => f.format === "l-frame"), formats.find((f) => f.format === "sponsor-break")] });
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 800 } })).newPage();
  await phone.goto(`${base}/admin/`);
  await phone.getByLabel("Usuario").fill("boss");
  await phone.getByLabel("Contraseña").fill("e2e pass 123");
  await phone.getByRole("button", { name: "Entrar" }).click();
  await phone.goto(`${base}/admin/#/overlays`);
  await phone.locator("[data-overlay='Para el móvil']").waitFor();
  const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check((await overflow(phone)) <= 1, "the Overlays page does not scroll sideways on a phone");
  await phone.locator("[data-overlay='Para el móvil']").getByRole("button", { name: "Editar" }).click();
  await phone.locator("[data-designer] [data-layer-editor]").first().waitFor();
  const dialogOverflow = await phone.locator("[data-designer]").evaluate((d) => d.scrollWidth - d.clientWidth);
  check(dialogOverflow <= 1 && (await overflow(phone)) <= 1, `the editor fits a phone (${dialogOverflow}px over)`);
  await phone.screenshot({ path: join(work, "phone-editor.png") });
  // Opened straight from its address (a new window or a bookmark): the same page, with the overlay loaded.
  const id = (await api("overlays")).body.find((o) => o.name === "Para el móvil").id;
  const fresh = await phone.context().newPage();
  await fresh.goto(`${base}/admin/#/overlays/edit/${id}`);
  await fresh.locator("[data-designer]").waitFor();
  check((await fresh.getByLabel("Nombre", { exact: true }).inputValue()) === "Para el móvil", "an address of the designer opens that overlay directly");
  await fresh.goto(`${base}/admin/#/overlays/edit/no-existe`);
  check(await fresh.getByText("No se encontró este overlay").waitFor({ timeout: 5000 }).then(() => true, () => false), "and an overlay that does not exist says so");
  await fresh.close();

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
