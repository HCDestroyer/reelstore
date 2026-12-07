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
  const logoCount = (await api("animations/gallery")).body.filter((g) => g.category === "logo").length;
  check((await cards.count()) === logoCount && logoCount < galleryTotal, "a category narrows it too");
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
  // -------------------------------------------------------------------------------------------------- teams
  await page.goto(`${base}/admin/#/teams`);
  await page.getByRole("heading", { name: "Equipos" }).waitFor();
  check(await page.getByText("Aún no hay equipos").waitFor({ timeout: 5000 }).then(() => true, () => false), "an empty library explains what teams are for");
  // the toasts of the earlier steps sit at the top right, over this button: wait until they are gone
  await page.mouse.move(640, 900); // a toast stays while the pointer is over it
  for (const text of ["Añadida a Mis animaciones", "Overlay guardado."]) await page.getByText(text).waitFor({ state: "hidden", timeout: 15000 }).catch(() => undefined);
  await page.getByRole("button", { name: "Nuevo equipo" }).click();
  const teamEditor = page.locator("[data-testid='team-editor']");
  await teamEditor.waitFor();
  await teamEditor.getByRole("textbox", { name: "Nombre", exact: true }).fill("Tigres FC");
  await teamEditor.getByRole("textbox", { name: "Pegar una lista" }).fill("9 Ana Ruiz, Delantera\n1 Bea Soto (Portera)\n7 Cris Paz\nsin número");
  await teamEditor.getByRole("button", { name: "Añadir a la lista" }).click();
  check(await teamEditor.locator("[data-player]").count() === 3, "a pasted list becomes players (the line without a number is skipped)");
  check((await teamEditor.getByRole("status").textContent()).includes("1 sin entender"), "and says how many lines were not understood");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await page.locator("[data-team='Tigres FC']").waitFor();
  const savedTeam = (await api("teams")).body[0];
  check(savedTeam.short === "TIG" && savedTeam.players.length === 3 && savedTeam.players[1].position === "Portera", "the team is saved with its short name made from the name and its players");
  // choose it in a scoreboard's settings
  const board = (await api("animations", "POST", { galleryId: "marcador-barra" })).body;
  const ovT = (await api("overlays", "POST", { name: "Con equipos", layers: [{ id: "L", name: "M", format: "custom", zones: [{ id: "z", role: "animation", x: 5, y: 5, w: 50, h: 14, content: { type: "animation", animationId: board.id, params: {} } }], slides: [{ id: "s", durationMs: 5000, contents: {} }], timing: { mode: "always", delayMs: 0, everyMs: 60000, gapMs: 0 } }] })).body;
  await page.goto(`${base}/admin/#/overlays/edit/${ovT.id}`);
  const ed2 = page.locator("[data-designer]");
  await ed2.waitFor();
  const teamParam = ed2.locator("[data-team-param='local']").first();
  await teamParam.waitFor();
  check((await teamParam.getByRole("textbox").inputValue()) === "LOCAL", "without a team the typed name is offered");
  await teamParam.getByRole("button", { name: /Equipo de la biblioteca/ }).click();
  await page.getByRole("option", { name: "Tigres FC" }).click();
  check(await teamParam.getByRole("textbox").count() === 0, "choosing a team hides the typed name");
  check(await page.waitForFunction(() => { const f = document.querySelector("[data-testid='preview-frame']"); try { return f && f.contentDocument && f.contentDocument.body.textContent.includes("Tigres FC"); } catch { return false; } }, null, { timeout: 10000 }).then(() => true, () => false), "the designer's preview draws the scoreboard with the team's name");
  // the short list of teams the control may pick while on air
  await ed2.locator("[data-testid='control-teams']").getByText("Tigres FC").click();
  await ed2.getByRole("button", { name: "Guardar" }).first().click();
  check(await until(async () => (await api(`overlays/${ovT.id}`)).body.layers[0].zones[0].content.params.localTeam === savedTeam.id), "the team is saved with the overlay");
  check(await until(async () => ((await api(`overlays/${ovT.id}`)).body.controlTeams ?? []).includes(savedTeam.id)), "the team is on the control's short list (and saving from the designer keeps it)");
  await page.goto(`${base}/admin/#/teams`);
  await page.locator("[data-team='Tigres FC']").getByText("En 1 overlays").waitFor({ timeout: 5000 });
  await page.locator("[data-team='Tigres FC']").getByRole("button", { name: /^Eliminar equipo:/ }).click();
  await page.getByRole("button", { name: "Eliminar equipo", exact: true }).click();
  check(await until(async () => (await api("teams")).body.length === 0), "deleting a team asks first and removes it");
  check((await api(`overlays/${ovT.id}`)).body.layers[0].zones[0].content.params.localTeam === undefined, "the scoreboard goes back to the typed name");
  await sleep(800); // closing a dialog takes its history entry out again (history.back): let it settle before navigating
  await api(`animations/${board.id}`, "DELETE"); // keep the list as the next steps expect it

  // -------------------------------------------------------------------------------------------------- customize straight from the gallery
  await page.goto(`${base}/admin/#/animations`);
  await page.mouse.move(640, 900);
  await page.locator("[data-animation='etiqueta-pulso']").getByRole("button", { name: "Personalizar" }).click();
  await page.locator("[data-animation-editor]").waitFor({ timeout: 8000 });
  check(/#\/animations\/edit\/(?!new)[\w-]+/.test(page.url()) && (await api("animations")).body.some((a) => a.name.startsWith("Etiqueta")), "Personalizar copies a gallery animation and opens it in the editor");
  const customCopy = (await api("animations")).body.find((a) => a.name.startsWith("Etiqueta"));
  await sleep(500);
  await api(`animations/${customCopy.id}`, "DELETE");

  // -------------------------------------------------------------------------------------------------- the editor
  await page.goto(`${base}/admin/#/animations`);
  await page.mouse.move(640, 900);
  await page.getByRole("button", { name: "Nueva en blanco" }).click();
  const anim = page.locator("[data-animation-editor]");
  await anim.waitFor();
  const goTab = async (id) => { await anim.locator(`[data-tab='${id}']`).click(); };
  check(await anim.locator("[data-tab='ficha'][aria-pressed='true']").count() === 1, "a new animation opens on its name and kind");
  await anim.getByRole("textbox", { name: "Nombre", exact: true }).fill("Mi etiqueta propia");
  await goTab("elementos");
  await anim.getByRole("button", { name: "Recuadro", exact: true }).click();
  await anim.getByRole("button", { name: "Texto", exact: true }).first().click();
  check(await anim.locator("[data-element]").count() === 2, "elements are added to the list");
  check(await anim.locator("[data-testid='element-form']").count() === 1, "and the one just added opens its properties right under it");
  await anim.getByRole("textbox", { name: /^Texto/ }).first().fill("Hola {{p.text1}}");
  await goTab("datos");
  await anim.getByRole("button", { name: "Texto", exact: true }).first().click(); // the parameter button
  check(await anim.locator("[data-param]").count() === 1, "a text parameter is added");
  check(await anim.getByTestId("panel-layout").count() === 1 && await anim.getByRole("button", { name: "Añadir periodo" }).isDisabled(), "the live panel layout is in the editor and needs a clock before a period can be added");
  await anim.locator("[data-param]").getByRole("textbox").nth(1).fill("MUNDO");
  check(await page.waitForFunction(() => { const c = document.querySelector("[data-testid='editor-preview']"); return !!c && c.textContent.includes("Hola MUNDO"); }, null, { timeout: 8000 }).then(() => true, () => false), "the preview draws the draft as it is edited (parameter default included)");
  // a ready-made movement for the box, on "Entrada": open its row and tap the movement
  await goTab("movimientos");
  await anim.getByRole("button", { name: "Crear este movimiento" }).click();
  // the same movement for every element at once, then a different one for the box
  await anim.getByTestId("preset-all").getByRole("button", { name: "Aparecer (fundido)" }).click();
  await anim.locator("[data-motion-row='box1'] button").first().click();
  check((await anim.locator("[data-motion-row='text1']").textContent()).includes("1 pistas"), "a movement can be put on every element at once");
  await anim.locator("[data-motion-row='box1']").getByRole("button", { name: "Entrar desde la izquierda" }).click();
  check((await anim.locator("[data-motion-row='box1']").textContent()).includes("2 pistas"), "tapping a ready-made movement gives the element its tracks");
  // keyframes by hand: open the element's points, change a value, add a track
  await anim.locator("[data-motion-row='box1']").getByRole("button", { name: "Puntos clave" }).click();
  const kf = anim.locator("[data-keyframes='box1']");
  await kf.waitFor();
  check(await kf.locator("[data-track='x'] [data-key]").count() === 2, "the points of a track are listed, two for a movement from a side");
  await kf.locator("[data-track='x'] [data-key='0']").getByRole("textbox").nth(1).fill("-50");
  await kf.locator("[data-track='x']").getByRole("button", { name: "Añadir punto" }).click();
  check(await kf.locator("[data-track='x'] [data-key]").count() === 3, "a point can be added");
  await kf.getByRole("button", { name: /Añadir pista box1/ }).click();
  await page.getByRole("option", { name: "Giro (grados)" }).click();
  check(await kf.locator("[data-track='rotate']").count() === 1, "and a track for another property");
  // an event with a rule and a button
  await anim.getByRole("textbox", { name: "Nombre del evento" }).fill("golpe");
  await anim.getByRole("button", { name: "Añadir evento" }).click();
  await anim.locator("[data-motion-row='text1'] button").first().click();
  await anim.locator("[data-motion-row='text1']").getByRole("button", { name: "Pulso (crece y vuelve)" }).click();
  await goTab("datos");
  await anim.getByRole("button", { name: "Añadir regla" }).click();
  await anim.getByRole("button", { name: "Disparar un evento" }).click();
  check(await anim.locator("[data-control]").count() === 1, "a control button is added");
  await anim.getByRole("button", { name: "Fijar una variable" }).click();
  check(await anim.locator("[data-control]").count() === 2, "a button that sets a variable is added");
  // a bar that fills with a variable, and a copy of an element
  await goTab("elementos");
  await anim.locator("[data-element='box1'] button").first().click();
  await anim.locator("[data-testid='fill-form']").getByRole("button", { name: /Barra que se llena/ }).click();
  await page.getByRole("option", { name: "Con una variable" }).click();
  check(await anim.locator("[data-testid='fill-form']").getByRole("textbox").first().inputValue() === "local.posesion", "a box can be given a bar that fills with a variable");
  await anim.locator("[data-element='text1']").getByRole("button", { name: /^Duplicar:/ }).click();
  check(await anim.locator("[data-element]").count() === 3, "an element can be duplicated");
  await anim.locator("[data-element='text2']").getByRole("button", { name: /^Quitar:/ }).click();
  check(await anim.locator("[data-element]").count() === 2, "and the copy removed again");
  await anim.getByRole("button", { name: "Guardar animación" }).click();
  await page.getByRole("button", { name: /^Mis animaciones/ }).waitFor({ timeout: 8000 });
  const made = (await api("animations")).body.find((a) => a.name === "Mi etiqueta propia");
  check(!!made && made.elements.length === 2 && made.motions.in.tracks.length === 4 && made.motions.in.tracks.find((t) => t.prop === "x").keys.length === 3 && made.motions.in.tracks.find((t) => t.prop === "x").keys[0].v === -50 && made.motions.events.golpe.tracks.length === 1 && made.rules.length === 1 && made.controls[0].kind === "event" && made.controls[1].kind === "set" && made.controls[1].value === "AVISO" && made.elements[0].fill && made.elements[0].fill.var === "local.posesion", "the saved animation has its elements, movements, event, rule and button");
  check(made && made.params[0].default === "MUNDO", "and its parameter");
  // open it again, change something, save
  await page.getByRole("button", { name: /^Mis animaciones/ }).click();
  await page.locator("[data-animation='Mi etiqueta propia']").getByRole("button", { name: "Editar" }).click();
  await anim.waitFor();
  await anim.locator("[data-tab='ficha']").click();
  check((await anim.getByRole("textbox", { name: "Nombre", exact: true }).inputValue()) === "Mi etiqueta propia", "the editor opens the saved animation");
  await anim.locator("[data-tab='elementos']").click();
  await anim.locator("[data-element='box1']").getByRole("button", { name: /^Quitar:/ }).click();
  check(await anim.locator("[data-element]").count() === 1, "removing an element takes it out of the list");
  check((await anim.getByRole("button", { name: "Guardar animación" }).isEnabled()), "and its tracks with it, so the animation can still be saved");
  await anim.getByRole("button", { name: "Guardar animación" }).click();
  check(await until(async () => { const a = (await api(`animations/${made.id}`)).body; return a.elements.length === 1 && a.rev === 2 && a.motions.in.tracks.every((t) => t.el === "text1"); }), "the change is saved (a new revision) without the removed element's tracks");
  await api(`animations/${made.id}`, "DELETE");
  await sleep(500);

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

  // the editor and the team editor on a phone: no tab may be wider than the screen
  const overflowOf = () => phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const editable = (await api("animations")).body[0];
  await phone.goto(`${base}/admin/#/animations/edit/${editable.id}`);
  await phone.reload();
  await phone.locator("[data-animation-editor]").waitFor();
  await phone.locator("[data-element]").first().locator("button").first().click();
  check((await overflowOf()) <= 1, `the editor's Elementos tab fits a phone (${await overflowOf()}px over)`);
  await phone.locator("[data-tab='movimientos']").click();
  await phone.locator("[data-motion-row]").first().locator("button").first().click();
  await phone.getByRole("button", { name: "Puntos clave" }).click();
  check((await overflowOf()) <= 1, `Movimientos with the points open fits a phone (${await overflowOf()}px over)`);
  await phone.locator("[data-tab='datos']").click();
  check((await overflowOf()) <= 1, `Datos y botones fits a phone (${await overflowOf()}px over)`);
  await phone.locator("[data-tab='ficha']").click();
  check((await overflowOf()) <= 1, `Ficha fits a phone (${await overflowOf()}px over)`);
  check((await phone.locator("[data-testid='editor-preview']").evaluate((e) => getComputedStyle(e).position)) === "sticky", "the preview stays pinned while the editor is scrolled");
  await api("teams", "POST", { name: "Tigres FC", players: [{ number: 9, name: "Ana Ruiz con un nombre bastante largo", position: "Delantera" }] });
  await phone.goto(`${base}/admin/#/teams`);
  await phone.reload();
  await phone.locator("[data-team='Tigres FC']").getByRole("button", { name: "Editar" }).click();
  await phone.locator("[data-testid='team-editor']").waitFor();
  const outside = await phone.evaluate(() => { const w = window.innerWidth; return [...document.querySelectorAll("[data-testid='team-editor'] button, [data-testid='team-editor'] input")].filter((e) => e.getBoundingClientRect().right > w + 1).length; });
  check(outside === 0, `every field and button of the team editor is inside the screen (${outside} outside)`);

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
    if (!process.env.KEEP) rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
    process.exit(failures === 0 ? 0 : 1);
  });
