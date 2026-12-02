// End-to-end test of the admin panel: real server, real browser, real uploads.
//   npm run build && npm run e2e      (needs Playwright, ffmpeg and `npm install` in ../server)
const { spawn, execFileSync } = require("node:child_process");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { chromium } = require("playwright");

const PORT = 8124;
const base = `http://127.0.0.1:${PORT}`;
const PASSWORD = "e2e pass 123";
const work = mkdtempSync(join(tmpdir(), "reelstore-panel-"));
let server;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function check(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`ok   ${message}`);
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

(async () => {
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=red:s=320x180:r=25:d=2", "-c:v", "libvpx", join(work, "clip.webm")]);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=green:s=320x180", "-frames:v", "1", join(work, "poster.png")]);

  server = spawn("node", ["src/index.js"], {
    cwd: resolve(__dirname, "../../server"),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: join(work, "data"), REELSTORE_ADMIN_TOKEN: "t", REELSTORE_TOKEN: "player-e2e", REELSTORE_ADMIN_USER: "boss", REELSTORE_ADMIN_PASSWORD: PASSWORD },
    stdio: "ignore",
  });
  await waitFor(`${base}/health`);

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/401|429/.test(m.text()) && errors.push(m.text()));

  // 1. Login: root redirects to the panel; wrong password is refused; the right one gets in.
  await page.goto(`${base}/`);
  check(page.url() === `${base}/admin/`, "/ redirects to /admin/");
  await page.getByLabel("Usuario").fill("boss");
  await page.getByLabel("Contraseña").fill("wrong");
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.getByText("Usuario o contraseña incorrectos.").waitFor();
  check(true, "wrong password is refused with a message");
  await page.getByLabel("Contraseña").fill(PASSWORD);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.getByRole("heading", { name: "Resumen" }).waitFor();
  check(true, "right password opens the panel");
  check((await page.getByText("player-e2e").count()) === 0, "player token is hidden until revealed");
  await page.getByRole("button", { name: "Mostrar" }).click();
  await page.getByText("player-e2e").waitFor();
  check(true, "player token can be revealed");
  await page.screenshot({ path: join(work, "status.png") });

  // 2. Upload a video and an image through the file chooser.
  await page.getByRole("link", { name: "Biblioteca" }).first().click();
  await page.getByRole("heading", { name: "Biblioteca" }).waitFor();
  await page.locator("input[type=file]").setInputFiles([join(work, "clip.webm"), join(work, "poster.png")]);
  await page.getByText("clip.webm").first().waitFor();
  await page.getByText("poster.png").first().waitFor();
  await page.waitForFunction(() => document.querySelectorAll("img[src*='/media/']").length >= 1);
  check(true, "uploaded files appear in the library with previews");
  const listed = await (await fetch(`${base}/api/admin/media`, { headers: { Authorization: "Bearer t" } })).json();
  check(listed.length === 2 && listed.some((m) => m.type === "video") && listed.some((m) => m.type === "image"), "the server stored both files");

  // 3. An unsupported file is refused before upload.
  await page.locator("input[type=file]").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hi") });
  await page.getByText("Formato no admitido").waitFor();
  check(true, "unsupported format is refused");
  await page.screenshot({ path: join(work, "media.png") });

  // 4. Build a carousel: name, vertical, two items, a transition override, a duration.
  await page.getByRole("link", { name: "Carruseles" }).first().click();
  await page.getByRole("button", { name: "Nuevo carrusel" }).click();
  await page.getByLabel("Nombre").fill("Escaparate");
  await page.getByRole("button", { name: "Añadir contenido" }).first().click();
  await page.getByRole("button", { name: "Añadir contenido: poster.png" }).click();
  await page.getByRole("button", { name: "Añadir contenido: clip.webm" }).click();
  await page.getByLabel("Segundos en pantalla").fill("7");
  await page.getByRole("button", { name: "Subir" }).nth(1).click(); // move the video above the image
  await page.screenshot({ path: join(work, "editor.png") });
  await page.getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Carrusel guardado").first().waitFor();
  check(true, "carousel saved");

  const carousels = await (await fetch(`${base}/api/admin/carousels`, { headers: { Authorization: "Bearer t" } })).json();
  const saved = carousels[0];
  check(carousels.length === 1 && saved.name === "Escaparate" && saved.orientation === "landscape" && saved.active === true, "saved carousel has the right fields");
  check(saved.items.length === 2 && saved.items[0].mediaId === listed.find((m) => m.type === "video").id, "items keep the order set in the editor");
  check(saved.items[1].durationMs === 7000, "per-item duration was saved");

  // 5. The player-facing manifest reflects it, and the active switch controls it.
  const manifest = async () => (await (await fetch(`${base}/api/v1/manifest?orientation=landscape&token=player-e2e`)).json()).carousels.length;
  check((await manifest()) === 1, "an active carousel reaches the players");
  check(await page.getByRole("switch", { name: "Activo: Escaparate" }).isChecked(), "the switch is accessible and on");
  await page.locator("[data-slot=switch-content]").first().click(); // what a person clicks: the label next to the knob
  await sleep(500);
  check((await manifest()) === 0, "switching it off removes it from the players");
  await page.screenshot({ path: join(work, "carousels.png") });

  // 6. Deleting media that a carousel uses warns and removes it from the carousel.
  await page.getByRole("link", { name: "Biblioteca" }).first().click();
  await page.getByRole("button", { name: "Eliminar: poster.png" }).click();
  await page.getByText("se quitará de 1 carrusel(es)").waitFor();
  check(true, "deleting used media warns about the carousel");
  await page.getByRole("button", { name: "Eliminar", exact: true }).last().click();
  await page.getByText("Archivo eliminado").first().waitFor();
  const after = await (await fetch(`${base}/api/admin/carousels`, { headers: { Authorization: "Bearer t" } })).json();
  check(after[0].items.length === 1, "the carousel lost the deleted item");

  // 6b. Screens: a token per screen, with the playlists assigned to it.
  const adminJson = (body) => ({ headers: { Authorization: "Bearer t", "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const names = async (token, orientation = "landscape") =>
    ((await (await fetch(`${base}/api/v1/manifest?orientation=${orientation}`, { headers: { Authorization: `Bearer ${token}` } })).json()).carousels ?? []).map((c) => c.name);
  await fetch(`${base}/api/admin/carousels/${saved.id}`, { method: "PUT", ...adminJson({ ...after[0], active: true }) });
  const other = await (await fetch(`${base}/api/admin/carousels`, { method: "POST", ...adminJson({ name: "Otra", orientation: "landscape", items: [{ mediaId: listed.find((m) => m.type === "video").id }] }) })).json();

  await page.getByRole("link", { name: "Pantallas" }).first().click();
  await page.getByRole("heading", { name: "Pantallas" }).waitFor();
  await page.getByRole("button", { name: "Nuevo token" }).click();
  await page.getByLabel("Nombre").fill("Entrada");
  await page.locator("[data-slot=switch]", { hasText: "Todas las playlists" }).locator("[data-slot=switch-control]").click(); // the knob itself
  await page.getByText("Solo estas playlists").waitFor();
  await page.getByRole("dialog").getByText("Escaparate").click();
  check(await page.getByRole("checkbox", { name: /Escaparate/ }).isChecked(), "a playlist can be ticked for the token");
  await page.screenshot({ path: join(work, "token-editor.png") });
  await page.getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Token guardado").first().waitFor();

  const tokens = await (await fetch(`${base}/api/admin/tokens`, { headers: { Authorization: "Bearer t" } })).json();
  check(tokens.length === 1 && tokens[0].name === "Entrada" && JSON.stringify(tokens[0].carouselIds) === JSON.stringify([saved.id]), "the token was saved with its playlist");
  await page.getByText(tokens[0].token).waitFor();
  check(true, "a new token is shown in clear so it can be copied");
  check(JSON.stringify(await names(tokens[0].token)) === '["Escaparate"]', "the screen with that token only gets its playlist");
  check(JSON.stringify(await names("player-e2e")) === '["Escaparate","Otra"]', "the shared token still gets every playlist");
  await page.screenshot({ path: join(work, "screens.png") });

  // Edit: let it play everything.
  await page.getByRole("button", { name: "Editar" }).first().click();
  await page.locator("[data-slot=switch]", { hasText: "Todas las playlists" }).locator("[data-slot=switch-control]").click();
  await page.getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Todas las playlists").first().waitFor();
  check(JSON.stringify(await names(tokens[0].token)) === '["Escaparate","Otra"]', "editing the token to 'all' takes effect at once");

  // Delete: the token stops working.
  await page.getByRole("button", { name: "Eliminar: Entrada" }).click();
  await page.getByText("dejará de funcionar").waitFor();
  await page.getByRole("button", { name: "Eliminar", exact: true }).last().click();
  await page.getByText("Token eliminado").first().waitFor();
  check((await fetch(`${base}/api/v1/manifest?orientation=landscape`, { headers: { Authorization: `Bearer ${tokens[0].token}` } })).status === 401, "a deleted token is refused");
  await fetch(`${base}/api/admin/carousels/${other.id}`, { method: "DELETE", headers: { Authorization: "Bearer t" } });

  // 7. Mobile layout uses bottom tabs; logout returns to the login and the session is gone.
  await page.setViewportSize({ width: 390, height: 800 });
  await sleep(300);
  check(await page.locator("nav[aria-label='Principal']").last().isVisible(), "bottom tabs on a phone");
  await page.screenshot({ path: join(work, "mobile.png") });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("button", { name: "Cerrar sesión" }).first().click();
  await page.getByRole("heading", { name: "Administración" }).waitFor();
  const token = await page.evaluate(() => JSON.parse(localStorage.getItem("reelstore:admin-session") ?? "{}").state?.token);
  check(!token, "logout clears the stored session");

  // 8. A revoked/expired session sends the user back to the login instead of leaving a broken panel.
  await page.evaluate(() => localStorage.setItem("reelstore:admin-session", JSON.stringify({ state: { token: "bad.token", user: "boss", expiresAt: Date.now() + 1e6 }, version: 1 })));
  await page.reload();
  await page.getByRole("heading", { name: "Administración" }).waitFor({ timeout: 8000 });
  check(true, "a rejected session returns to the login");

  check(errors.length === 0, `no uncaught page errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
  console.log(`screenshots in ${work}`);
  await browser.close();
})()
  .then(() => {
    server.kill();
    process.exit(0);
  })
  .catch((error) => {
    console.error(error.message);
    server?.kill();
    process.exit(1);
  });
