// End-to-end test of the admin panel: real server, real browser, real uploads, several users.
//   npm run build && npm run e2e      (needs Playwright, ffmpeg and `npm install` in ../server)
const { spawn, execFileSync } = require("node:child_process");
const { existsSync, mkdirSync, mkdtempSync, readFileSync } = require("node:fs");
const { createServer } = require("node:http");
const { tmpdir } = require("node:os");
const { extname, join, resolve } = require("node:path");
const { chromium } = require("playwright");

const PORT = 8124;
const base = `http://127.0.0.1:${PORT}`;
const STATIC = "t";
const ROOT_PASSWORD = "e2e pass 123";
const NEW_PASSWORD = "brand new pass 456";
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

/** Calls the admin API as the scripts do (static token), to set things up and to check what the UI really saved. */
async function api(path, method = "GET", body, token = STATIC) {
  const res = await fetch(`${base}/api/admin/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: res.status === 204 ? null : await res.json().catch(() => null) };
}

async function login(page, username, password) {
  await page.goto(`${base}/admin/`);
  await page.getByLabel("Usuario").fill(username);
  await page.getByLabel("Contraseña").fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
}
/** Ticks a checkbox the way a person does: by clicking its label text inside the open dialog. */
const tick = (page, text) => page.getByRole("dialog").getByText(text, { exact: true }).click();

(async () => {
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=red:s=320x180:r=25:d=2", "-c:v", "libvpx", join(work, "clip.webm")]);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=green:s=320x180", "-frames:v", "1", join(work, "poster.png")]);

  // A "camera": a short HLS recording served with CORS, as a camera's own web server would.
  const hlsDir = join(work, "hls");
  mkdirSync(hlsDir);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=15:duration=8", "-c:v", "libx264", "-preset", "ultrafast", "-g", "15", "-pix_fmt", "yuv420p", "-f", "hls", "-hls_time", "1", "-hls_list_size", "0", "-hls_segment_filename", join(hlsDir, "seg_%03d.ts"), join(hlsDir, "index.m3u8")]);
  const mime = { ".m3u8": "application/vnd.apple.mpegurl", ".ts": "video/mp2t" };
  const camera = createServer((req, res) => {
    const file = join(hlsDir, req.url.split("?")[0].slice(1));
    if (!file.startsWith(hlsDir) || !existsSync(file)) return void res.writeHead(404, { "Access-Control-Allow-Origin": "*" }).end();
    res.writeHead(200, { "Content-Type": mime[extname(file)] ?? "application/octet-stream", "Access-Control-Allow-Origin": "*" }).end(readFileSync(file));
  });
  await new Promise((r) => camera.listen(8129, "127.0.0.1", r));

  server = spawn("node", ["src/index.js"], {
    cwd: resolve(__dirname, "../../server"),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: join(work, "data"), REELSTORE_ADMIN_TOKEN: STATIC, REELSTORE_TOKEN: "player-e2e", REELSTORE_ADMIN_USER: "boss", REELSTORE_ADMIN_PASSWORD: ROOT_PASSWORD },
    stdio: "ignore",
  });
  await waitFor(`${base}/health`);

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  const watch = (p) => {
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("console", (m) => m.type() === "error" && !/401|403|404|409|429|400/.test(m.text()) && errors.push(m.text()));
  };
  watch(page);

  // ---------------------------------------------------------------- 1. Login
  await page.goto(`${base}/`);
  check(page.url() === `${base}/admin/`, "/ redirects to /admin/");
  await page.getByLabel("Usuario").fill("boss");
  await page.getByLabel("Contraseña").fill("wrong");
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.getByText("Usuario o contraseña incorrectos.").waitFor();
  check(true, "wrong password is refused with a message");
  await page.getByLabel("Contraseña").fill(ROOT_PASSWORD);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.getByRole("heading", { name: "Resumen" }).waitFor();
  check(true, "right password opens the panel");
  await page.getByRole("button", { name: "Mostrar" }).click();
  await page.getByText("player-e2e").waitFor();
  check(true, "an administrator sees the shared player token");
  await page.getByRole("region", { name: "Primeros pasos" }).waitFor({ timeout: 5000 });
  check((await page.getByRole("region", { name: "Primeros pasos" }).getByRole("link").count()) === 3, "an empty server shows the three first steps");
  await page.screenshot({ path: join(work, "status-empty.png") });

  // ------------------------------------------------- 2. Menu: grouped, with the account at the bottom
  const sidebar = page.locator("aside");
  for (const label of ["Resumen", "Biblioteca", "Transmisiones", "Playlists", "Pantallas", "Grupos", "Usuarios"]) {
    check(await sidebar.getByRole("link", { name: label, exact: true }).isVisible(), `sidebar has "${label}"`);
  }
  check((await sidebar.getByText("Contenido", { exact: true }).count()) === 1, "the sidebar is organised in sections");
  check(await sidebar.getByRole("link", { name: "Mi cuenta" }).isVisible(), "the account is one click away");

  // ------------------------------------------------------------------ 3. Change password
  await sidebar.getByRole("link", { name: "Mi cuenta" }).click();
  await page.getByRole("heading", { name: "Mi cuenta" }).waitFor();
  await page.getByLabel("Contraseña actual").fill("not my password");
  await page.getByLabel("Contraseña nueva", { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel("Repite la contraseña nueva").fill("something else");
  await page.getByRole("button", { name: "Cambiar contraseña" }).click();
  await page.getByText("Las contraseñas no coinciden.").waitFor();
  check(true, "a mismatching repetition is caught before asking the server");
  await page.getByLabel("Repite la contraseña nueva").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Cambiar contraseña" }).click();
  await page.getByText("La contraseña actual no es correcta.").waitFor();
  check(true, "a wrong current password is reported");
  await page.getByLabel("Contraseña actual").fill(ROOT_PASSWORD);
  await page.getByRole("button", { name: "Cambiar contraseña" }).click();
  await page.getByText("Contraseña cambiada").first().waitFor();
  check(true, "the password changes");
  const attempt = (password) => fetch(`${base}/api/admin/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "boss", password }) });
  const oldLogin = await attempt(ROOT_PASSWORD);
  const newLogin = await attempt(NEW_PASSWORD);
  check(oldLogin.status === 401 && newLogin.status === 200, "the old password stops working and the new one works");
  await sidebar.getByRole("link", { name: "Resumen", exact: true }).click();
  await page.getByRole("heading", { name: "Resumen" }).waitFor();
  check(true, "this session keeps working after the change (it was renewed)");

  // -------------------------------------------------------- 4. Users and groups
  await sidebar.getByRole("link", { name: "Usuarios", exact: true }).click();
  await page.getByRole("button", { name: "Nuevo usuario" }).click();
  await page.getByRole("dialog").getByRole("textbox", { name: "Usuario" }).fill("carla");
  await page.getByRole("dialog").getByLabel("Nombre").fill("Carla");
  await page.getByRole("dialog").getByLabel("Contraseña").fill("carla-password");
  await page.getByRole("dialog").getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Usuario creado").first().waitFor();
  check((await api("users")).body.some((u) => u.username === "carla"), "a user can be created from the panel");
  await api("users", "POST", { username: "ana", name: "Ana", password: "ana-password" });
  await api("users", "POST", { username: "bob", name: "Bob", password: "bob-password" });

  await sidebar.getByRole("link", { name: "Grupos", exact: true }).click();
  await page.getByRole("button", { name: "Nuevo grupo" }).click();
  await page.getByRole("dialog").getByLabel("Nombre").fill("Equipo");
  await tick(page, "Ana");
  await tick(page, "Carla");
  await page.getByRole("dialog").getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Grupo guardado").first().waitFor();
  const groups = (await api("groups")).body;
  check(groups.length === 1 && groups[0].memberIds.length === 2, "a group is created with its members");
  const group = groups[0];

  // ------------------------------------------------------------------- 5. Library
  await sidebar.getByRole("link", { name: "Biblioteca", exact: true }).click();
  await page.getByRole("heading", { name: "Biblioteca" }).waitFor();
  await page.locator("input[type=file]").setInputFiles([join(work, "clip.webm"), join(work, "poster.png")]);
  await page.getByText("clip", { exact: true }).first().waitFor();
  await page.getByText("poster", { exact: true }).first().waitFor();
  const listed = (await api("media")).body;
  check(listed.length === 2 && listed.every((m) => m.name && m.ownerName === "boss"), "uploads appear with display names and an owner");
  await page.locator("input[type=file]").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hi") });
  await page.getByText("Formato no admitido").waitFor();
  check(true, "an unsupported format is refused");

  await page.getByRole("button", { name: "Categorías" }).click();
  await page.getByRole("dialog").getByLabel("Nueva categoría").fill("Ofertas");
  await page.getByRole("button", { name: "Añadir" }).click();
  await page.getByRole("dialog").getByText("Ofertas", { exact: true }).waitFor();
  check((await api("categories")).body.some((c) => c.name === "Ofertas"), "a category is created");
  await page.getByRole("dialog").getByRole("button", { name: "Cerrar" }).click();

  // Move both files into it with the selection mode.
  await page.getByRole("button", { name: "Seleccionar" }).click();
  await page.getByRole("button", { name: "clip", exact: true }).click();
  await page.getByRole("button", { name: "poster", exact: true }).click();
  await page.getByText("2 seleccionado(s)").waitFor();
  await page.getByRole("button", { name: "Mover a categoría" }).click();
  await page.getByRole("option", { name: "Ofertas" }).click();
  await sleep(800);
  const moved = (await api("media")).body;
  check(moved.every((m) => m.categoryName === "Ofertas"), "bulk move puts the selected files in the category");
  await page.getByRole("button", { name: "Listo" }).click();

  await page.getByRole("button", { name: /^Sin categoría/ }).click();
  await page.getByText("Ningún archivo coincide").waitFor();
  check(true, "the 'uncategorised' view is empty now");
  await page.getByRole("button", { name: /^Ofertas/ }).click();
  check((await page.getByText("poster", { exact: true }).count()) >= 1, "the category view lists its files");
  await page.getByRole("button", { name: /^Todo \d/ }).click();
  await page.getByRole("searchbox", { name: "Buscar por nombre" }).fill("pos");
  await sleep(200);
  check((await page.getByText("clip", { exact: true }).count()) === 0 && (await page.getByText("poster", { exact: true }).count()) >= 1, "the search narrows the grid");
  await page.getByRole("searchbox", { name: "Buscar por nombre" }).fill("");

  // Rename through the detail dialog.
  await page.getByRole("button", { name: "Vista previa: poster" }).click();
  await page.getByRole("dialog").getByLabel("Nombre").fill("Cartel de oferta");
  await page.getByRole("dialog").getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Archivo actualizado").first().waitFor();
  check((await api("media")).body.some((m) => m.name === "Cartel de oferta" && m.filename === "poster.png"), "renaming changes the display name, not the file");
  await page.screenshot({ path: join(work, "library.png") });

  // Share a file with a link: made in the detail dialog, opens without an account, and taking it away stops it.
  await page.getByRole("button", { name: "Vista previa: Cartel de oferta" }).click();
  const detail = page.getByRole("dialog");
  await detail.getByRole("button", { name: "Crear enlace" }).click();
  const shareInput = detail.getByTestId("share-link");
  await shareInput.waitFor();
  const shared = await shareInput.inputValue();
  check(/\/s\/sh_[\w-]+$/.test(shared), `the library makes a share link (${shared.replace(/sh_.+/, "sh_…")})`);
  const sharePath = new URL(shared).pathname;
  check((await fetch(`${base}${sharePath}`)).status === 200 && (await fetch(`${base}${sharePath}/file`)).status === 200, "it opens without an account (page and file)");
  check(/Sin caducidad/.test(await detail.getByTestId("share-status").textContent()), "and says it does not expire");
  await detail.getByRole("button", { name: "Quitar enlace" }).click();
  check(/Pulsa otra vez/.test(await detail.getByRole("button", { name: /Seguro/ }).textContent()), "taking it away asks first");
  await detail.getByRole("button", { name: /Seguro/ }).click();
  await detail.getByRole("button", { name: "Crear enlace" }).waitFor();
  check((await fetch(`${base}${sharePath}`)).status === 404, "after taking it away the address finds nothing");
  await detail.getByRole("button", { name: "Cerrar" }).last().click();

  // ------------------------------------------------------------ 6. Playlists: create, preview, share, duplicate
  await sidebar.getByRole("link", { name: "Playlists", exact: true }).click();
  await page.getByRole("button", { name: "Nueva playlist" }).click();
  await page.getByRole("dialog").getByLabel("Nombre").fill("Escaparate");
  await page.getByRole("button", { name: "Añadir contenido" }).first().click();
  await page.getByRole("button", { name: "Añadir contenido: Cartel de oferta" }).click();
  await page.getByRole("button", { name: "Añadir contenido: clip" }).click();
  await page.getByLabel("Segundos en pantalla").fill("7");
  await tick(page, "Equipo");
  await page.screenshot({ path: join(work, "editor.png") });

  await page.getByRole("dialog").getByRole("button", { name: "Vista previa" }).click();
  await page.getByRole("heading", { name: "Vista previa: Escaparate" }).waitFor();
  await page.getByText("Elemento 1 de 2").waitFor();
  await page.waitForFunction(() => document.querySelector(".preview-fade img")?.naturalWidth > 0, null, { timeout: 8000 });
  check(true, "the preview plays the playlist (first item is shown)");
  await page.getByRole("button", { name: "Siguiente" }).click();
  await page.getByText("Elemento 2 de 2").waitFor();
  await page.waitForFunction(() => document.querySelector(".preview-fade video") !== null);
  check(true, "the preview moves to the next item (a video)");
  await page.screenshot({ path: join(work, "preview.png") });
  await page.keyboard.press("Escape");
  await page.getByRole("heading", { name: "Vista previa: Escaparate" }).waitFor({ state: "hidden" });

  // The playlist editor also asks before throwing away edits (and keeps them on "Seguir editando").
  await page.getByRole("dialog").getByRole("button", { name: "Cancelar" }).click();
  await page.getByRole("alertdialog").getByText("Hay cambios sin guardar").waitFor({ timeout: 3000 });
  await page.getByRole("alertdialog").getByRole("button", { name: "Seguir editando" }).click();
  check((await page.getByRole("dialog").getByLabel("Nombre").first().inputValue()) !== "", "the playlist editor keeps its edits when asked to keep editing");

  await page.getByRole("dialog").getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Playlist guardada").first().waitFor();
  const playlists = (await api("carousels")).body;
  const pl = playlists[0];
  check(playlists.length === 1 && pl.name === "Escaparate" && pl.groupIds.length === 1 && pl.groupIds[0] === group.id, "the playlist is saved and shared with the group");
  check(pl.items[0].media.name === "Cartel de oferta" && pl.items[0].durationMs === 7000, "items keep their media and the seconds set");

  await page.getByRole("button", { name: "Duplicar: Escaparate" }).click();
  await page.getByText("Playlist duplicada").first().waitFor();
  await page.getByText("Escaparate (copia)").waitFor();
  check(true, "a playlist can be duplicated");
  await page.getByRole("button", { name: "Eliminar: Escaparate (copia)" }).click();
  await page.getByText("dejará de reproducirse").waitFor();
  await page.getByRole("button", { name: "Eliminar", exact: true }).last().click();
  await page.getByText("Playlist eliminada").first().waitFor();
  check((await api("carousels")).body.length === 1, "a playlist can be deleted (after confirming)");

  await page.getByRole("button", { name: "Vista previa" }).first().click();
  await page.getByText("Elemento 1 de 2").waitFor();
  check(true, "the preview opens from the playlist card too");
  await page.keyboard.press("Escape");

  // ------------------------------------------------------------ 6c. Live streams
  await sidebar.getByRole("link", { name: "Transmisiones", exact: true }).click();
  await page.getByRole("heading", { name: "Transmisiones" }).waitFor();
  check((await page.getByText("Falta ffmpeg en el servidor").count()) === 0, "no ffmpeg warning when the server has it");
  await page.getByRole("button", { name: "Nueva transmisión" }).click();
  await page.getByRole("dialog").getByLabel("Nombre").fill("Cámara HLS");
  await page.getByRole("dialog").getByLabel("Dirección de la fuente").fill("file:///etc/passwd");
  await page.getByRole("dialog").getByRole("button", { name: "Guardar" }).click();
  await page.getByText("No es una dirección válida").waitFor();
  check(true, "an address that is not a stream (a local file) is refused in the form");
  await page.getByRole("dialog").getByLabel("Dirección de la fuente").fill("http://127.0.0.1:8129/index.m3u8");
  await page.getByRole("dialog").getByText("HLS", { exact: true }).waitFor();
  await page.getByRole("dialog").getByText("Directa", { exact: true }).waitFor();
  check(true, "the form tells how it will be delivered (HLS, directly)");
  await page.getByRole("button", { name: "Probar conexión" }).click();
  await page.getByText("La fuente responde.").waitFor({ timeout: 15000 });
  check(true, "testing an HLS source succeeds");
  await tick(page, "Equipo");
  await page.getByRole("dialog").getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Transmisión guardada").first().waitFor();

  await page.getByRole("button", { name: "Nueva transmisión" }).click();
  await page.getByRole("dialog").getByLabel("Nombre").fill("Cámara RTMP");
  await page.getByRole("dialog").getByLabel("Dirección de la fuente").fill("rtmp://user:secret@127.0.0.1:19361/live/x");
  await page.getByRole("dialog").getByText("Por el servidor", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Probar conexión" }).click();
  await page.getByText("No se pudo leer la fuente").waitFor({ timeout: 25000 });
  check(true, "testing a source that is down says so, with the reason");
  await tick(page, "Equipo");
  await page.getByRole("dialog").getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Transmisión guardada").first().waitFor();
  check((await page.locator("code", { hasText: "127.0.0.1:19361" }).innerText()).includes("secret") === false, "even the administrator's list hides the source's password");
  const streams = (await api("streams")).body;
  check(streams.length === 2 && streams.find((x) => x.name === "Cámara RTMP").via === "server" && streams.find((x) => x.name === "Cámara HLS").via === "direct", "both streams are saved with the right delivery");

  await page.getByRole("button", { name: "Vista previa" }).first().click();
  await page.getByRole("heading", { name: /Vista previa: / }).waitFor();
  await page.waitForFunction(() => { const v = document.querySelector("[role=dialog] video"); return v && v.readyState >= 2 && v.currentTime > 0.3; }, null, { timeout: 25000 });
  check(true, "a stream can be watched in the panel (hls.js)");
  await page.screenshot({ path: join(work, "stream-preview.png") });
  await page.keyboard.press("Escape");

  // A playlist with the stream in it.
  await sidebar.getByRole("link", { name: "Playlists", exact: true }).click();
  await page.getByRole("button", { name: "Nueva playlist" }).click();
  await page.getByRole("dialog").getByLabel("Nombre").fill("Con transmisión");
  await page.getByRole("button", { name: "Añadir contenido" }).first().click();
  await page.getByRole("button", { name: "Transmisiones", exact: true }).click();
  await page.getByRole("button", { name: "Añadir transmisión: Cámara HLS" }).click();
  await page.getByText("EN VIVO").first().waitFor();
  await page.getByText("Una transmisión sola en la lista no termina nunca.").waitFor();
  check(true, "a stream is added to a playlist as an item marked EN VIVO, with its own seconds help");
  await page.getByLabel("Segundos en pantalla").fill("20");
  await page.getByRole("dialog").getByRole("button", { name: "Vista previa" }).click();
  await page.getByRole("heading", { name: "Vista previa: Con transmisión" }).waitFor();
  await page.waitForFunction(() => { const v = document.querySelector(".preview-fade video"); return v && v.readyState >= 2; }, null, { timeout: 25000 });
  check(true, "the playlist preview plays the live stream too");
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Playlist guardada").first().waitFor();
  const withStream = (await api("carousels")).body.find((c) => c.name === "Con transmisión");
  check(withStream.items.length === 1 && withStream.items[0].streamId && !withStream.items[0].mediaId && withStream.items[0].durationMs === 20000, "the playlist item is a stream with its seconds");

  // A normal user sees the shared streams, cannot add or change them, and never sees the source's password.
  const anaContext2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const anaPage2 = await anaContext2.newPage();
  watch(anaPage2);
  await login(anaPage2, "ana", "ana-password");
  await anaPage2.getByRole("heading", { name: "Resumen" }).waitFor();
  await anaPage2.locator("aside").getByRole("link", { name: "Transmisiones", exact: true }).click();
  await anaPage2.getByText("Cámara RTMP").waitFor();
  check((await anaPage2.getByRole("button", { name: "Nueva transmisión" }).count()) === 0, "a normal user cannot add streams");
  check((await anaPage2.getByRole("button", { name: /^Eliminar: / }).count()) === 0 && (await anaPage2.getByRole("button", { name: "Editar" }).count()) === 0, "nor edit or delete the shared ones");
  check((await anaPage2.content()).includes("secret") === false, "the password in the source address is never shown to her");
  const anaToken = JSON.parse(await anaPage2.evaluate(() => localStorage.getItem("reelstore:admin-session"))).state.token;
  const anaStreams = (await api("streams", "GET", undefined, anaToken)).body;
  check(anaStreams.length === 2 && anaStreams.every((x) => !x.url.includes("secret") && x.canManage === false), "and the API hides it too");
  await anaContext2.close();

  // A stream can be made a priority: it takes the screens above the playlists.
  await page.getByRole("link", { name: "Transmisiones", exact: true }).first().click();
  const rtmpCard = page.locator("div.grid > div", { hasText: "Cámara RTMP" });
  await rtmpCard.getByRole("button", { name: "Editar" }).click();
  check((await page.getByRole("dialog").getByText("Cuándo", { exact: true }).count()) === 0, "the priority options stay hidden until it is switched on");
  await page.getByRole("dialog").getByText("Reproducir con prioridad", { exact: true }).click();
  await page.getByRole("dialog").getByText("Cuándo", { exact: true }).waitFor();
  await page.getByRole("dialog").getByRole("button", { name: /Cuándo/ }).click();
  await page.getByRole("option", { name: "Siempre" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Nivel/ }).click();
  await page.getByRole("option", { name: "8", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Cómo entra/ }).click();
  await page.getByRole("option", { name: /Al terminar/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Pantallas/ }).click();
  await page.getByRole("option", { name: /Solo las pantallas/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Elige al menos una pantalla").waitFor();
  check((await api("streams")).body.find((x) => x.name === "Cámara RTMP").priority.enabled === false, "a priority aimed at no screen is refused and nothing is saved");
  await page.getByRole("dialog").getByRole("button", { name: /Pantallas/ }).click();
  await page.getByRole("option", { name: "Todas las pantallas" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Transmisión guardada").first().waitFor();
  const prioritised = (await api("streams")).body.find((x) => x.name === "Cámara RTMP").priority;
  check(prioritised.enabled && prioritised.mode === "always" && prioritised.rank === 8 && prioritised.interrupt === "after-item" && prioritised.target === "all", "the chosen priority settings are saved");
  await rtmpCard.getByText("Prioritaria", { exact: true }).waitFor();
  check(true, "the list marks the stream as a priority");
  await page.screenshot({ path: join(work, "stream-priority.png") });

  // Deleting a stream asks first and takes it out of the playlists.
  await page.getByRole("link", { name: "Transmisiones", exact: true }).first().click();
  await page.getByRole("button", { name: "Eliminar: Cámara HLS" }).click();
  await page.getByText("se quitará de 1 playlist(s)").waitFor();
  await page.getByRole("button", { name: "Eliminar", exact: true }).last().click();
  await page.getByText("Transmisión eliminada").first().waitFor();
  check((await api("carousels")).body.find((c) => c.name === "Con transmisión").items.length === 0, "deleting a stream removes it from the playlists that used it");
  await api("streams/" + streams.find((x) => x.name === "Cámara RTMP").id, "DELETE");

  // ----------------------------------------------------------- 7. Screens: a token with chosen playlists
  await sidebar.getByRole("link", { name: "Pantallas", exact: true }).click();
  await page.getByRole("button", { name: "Nuevo token" }).click();
  // Closing an untouched editor is immediate; closing one with edits asks first (and "keep editing" keeps them).
  await page.getByRole("dialog").getByRole("button", { name: "Cancelar" }).click();
  await page.getByRole("dialog").waitFor({ state: "detached", timeout: 3000 });
  check(true, "closing an untouched editor does not ask");
  await page.getByRole("button", { name: "Nuevo token" }).click();
  await page.getByRole("dialog").getByLabel("Nombre").fill("Borrador");
  await page.getByRole("dialog").getByRole("button", { name: "Cancelar" }).click();
  await page.getByRole("alertdialog").getByText("Hay cambios sin guardar").waitFor({ timeout: 3000 });
  await page.getByRole("alertdialog").getByRole("button", { name: "Seguir editando" }).click();
  check((await page.getByRole("dialog").getByLabel("Nombre").inputValue()) === "Borrador", "'keep editing' keeps what was typed");
  await page.getByRole("dialog").getByRole("button", { name: "Cancelar" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Descartar cambios" }).click();
  await page.getByRole("dialog").waitFor({ state: "detached", timeout: 3000 });
  check((await api("tokens")).body.length === 0, "discarding the changes creates nothing");
  await page.getByRole("button", { name: "Nuevo token" }).click();
  await page.getByRole("dialog").getByLabel("Nombre").fill("Entrada");
  await page.locator("[data-slot=switch]", { hasText: "Todas las playlists" }).locator("[data-slot=switch-control]").click();
  await page.getByRole("dialog").getByText("Escaparate").click();
  await page.getByRole("dialog").getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Token guardado").first().waitFor();
  const token = (await api("tokens")).body[0];
  check(token.name === "Entrada" && JSON.stringify(token.carouselIds) === JSON.stringify([pl.id]), "a screen token is saved with its playlist");
  await page.getByRole("button", { name: "Copiar datos de conexión" }).first().waitFor({ timeout: 5000 });
  check(true, "each screen offers its connection data in one tap");
  const manifestNames = async (t) => ((await (await fetch(`${base}/api/v1/manifest?orientation=landscape`, { headers: { Authorization: `Bearer ${t}` } })).json()).carousels ?? []).map((c) => c.name);
  check(JSON.stringify(await manifestNames(token.token)) === '["Escaparate"]', "the screen with that token gets its playlist");

  // A screen shows a code; typing it in the panel links the screen without anyone copying a token.
  const pair = await (await fetch(`${base}/api/v1/pair`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Android TV sala" }) })).json();
  await page.getByRole("button", { name: "Vincular pantalla" }).click();
  await page.getByRole("dialog").getByLabel("Código de la pantalla").fill("000000");
  await page.getByRole("dialog").getByText("No encontramos ese código").waitFor({ timeout: 5000 });
  check(true, "a wrong code says so");
  await page.getByRole("dialog").getByLabel("Código de la pantalla").fill(pair.code);
  await page.getByRole("dialog").getByText(/Pantalla encontrada: Android TV sala/).waitFor({ timeout: 5000 });
  check((await page.getByRole("dialog").getByLabel("Nombre").inputValue()) === "Android TV sala", "the screen's own name is proposed");
  await page.getByRole("dialog").getByRole("button", { name: "Vincular", exact: true }).click();
  await page.getByText("Pantalla vinculada").first().waitFor({ timeout: 5000 });
  const polled = await (await fetch(`${base}/api/v1/pair/${pair.id}`, { headers: { Authorization: `Bearer ${pair.secret}` } })).json();
  check(polled.status === "linked" && (await manifestNames(polled.token)).length >= 0, "the screen collects its token after being linked");
  check((await api("tokens")).body.some((x) => x.name === "Android TV sala"), "the linked screen appears among the tokens");

  // ------------------------------------------------------ 8. A normal user: separation and sharing
  const anaContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const anaPage = await anaContext.newPage();
  watch(anaPage);
  await login(anaPage, "ana", "ana-password");
  await anaPage.getByRole("heading", { name: "Resumen" }).waitFor();
  const anaNav = anaPage.locator("aside");
  check((await anaNav.getByRole("link", { name: "Usuarios", exact: true }).count()) === 0, "a normal user has no Users page");
  check((await anaPage.getByText("player-e2e").count()) === 0 && (await anaPage.getByRole("button", { name: "Mostrar" }).count()) === 0, "a normal user never sees the shared player token");
  await anaPage.evaluate(() => (location.hash = "#/users"));
  await anaPage.getByRole("heading", { name: "Resumen" }).waitFor();
  check(true, "opening the admin address as a normal user lands on the overview");

  await anaNav.getByRole("link", { name: "Biblioteca", exact: true }).click();
  await anaPage.getByRole("heading", { name: "Biblioteca" }).waitFor();
  await anaPage.getByText("Todavía no hay archivos").waitFor();
  check(true, "her library is empty: the administrator's files are not hers");

  await anaNav.getByRole("link", { name: "Playlists", exact: true }).click();
  await anaPage.getByText("Escaparate").first().waitFor();
  await anaPage.getByText("de boss").first().waitFor();
  check(true, "she sees the playlist shared with her group, marked with its owner");
  check((await anaPage.getByRole("button", { name: /^Eliminar: / }).count()) === 0, "but she cannot delete it");
  await anaPage.getByRole("button", { name: "Ver", exact: true }).click();
  await anaPage.getByText("Esta playlist es de boss").waitFor();
  await anaPage.getByRole("dialog").getByLabel("Nombre").fill("Escaparate (ajustado por Ana)");
  await anaPage.getByRole("dialog").getByRole("button", { name: "Guardar" }).click();
  await anaPage.getByText("Playlist guardada").first().waitFor();
  check((await api("carousels")).body[0].name === "Escaparate (ajustado por Ana)", "she can edit the shared playlist's content");
  check((await api("carousels")).body[0].groupIds.length === 1, "and the sharing stayed as the owner set it");

  await anaPage.getByRole("button", { name: "Vista previa" }).first().click();
  await anaPage.getByText("Elemento 1 de 2").waitFor();
  await anaPage.waitForFunction(() => document.querySelector(".preview-fade img")?.naturalWidth > 0, null, { timeout: 8000 });
  check(true, "she can preview it, including files that are not in her own library");
  await anaPage.keyboard.press("Escape");

  await anaNav.getByRole("link", { name: "Pantallas", exact: true }).click();
  await anaPage.getByText("Todavía no tienes tokens").waitFor();
  check(true, "screen tokens are personal: she does not see the administrator's");
  await anaContext.close();

  // ------------------------------------------------------------------- 9. Phone layout
  await page.setViewportSize({ width: 390, height: 800 });
  await sleep(300);
  const tabs = page.locator("nav[aria-label='Principal']").last();
  check(await tabs.isVisible(), "bottom tabs on a phone");
  await tabs.getByRole("button", { name: "Más" }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Mi cuenta" }).waitFor();
  check((await page.getByRole("dialog").getByRole("link", { name: "Usuarios" }).count()) === 1, "'More' holds the rest of the pages for an administrator");
  // Back closes the open menu instead of leaving the page.
  const hashBefore = await page.evaluate(() => location.hash);
  await page.goBack();
  await page.getByRole("dialog").waitFor({ state: "detached", timeout: 3000 });
  check((await page.evaluate(() => location.hash)) === hashBefore, "Back closes the phone menu and stays on the same page");
  // A link inside the menu takes the place of the menu's history entry: one Back returns to the previous page.
  await tabs.getByRole("button", { name: "Más" }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Mi cuenta" }).click();
  await page.waitForFunction(() => location.hash.startsWith("#/account"));
  await page.goBack();
  await page.waitForFunction((h) => location.hash === h, hashBefore);
  check(true, "a link in the menu does not leave an extra history entry behind");
  // An editor sheet closes with Back too, and page titles are not squeezed by their buttons.
  await tabs.getByRole("link", { name: "Pantallas" }).click();
  await page.getByRole("button", { name: "Vincular pantalla" }).click();
  await page.getByRole("dialog").getByLabel("Código de la pantalla").waitFor();
  const screensHash = await page.evaluate(() => location.hash);
  await page.goBack();
  await page.getByRole("dialog").waitFor({ state: "detached", timeout: 3000 });
  check((await page.evaluate(() => location.hash)) === screensHash, "Back closes an editor sheet on a phone");
  const titleBox = await page.getByRole("heading", { name: "Pantallas", level: 1 }).boundingBox();
  check(titleBox && titleBox.width >= 200, "a page title keeps its width beside its buttons on a phone");
  await tabs.getByRole("button", { name: "Más" }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Mi cuenta" }).waitFor();
  await page.screenshot({ path: join(work, "mobile.png") });
  await page.getByRole("dialog").getByRole("button", { name: "Cerrar sesión" }).click();
  await page.getByRole("heading", { name: "Administración" }).waitFor();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("reelstore:admin-session") ?? "{}").state?.token);
  check(!stored, "logout clears the stored session");

  // ------------------------------------------------------ 10. A rejected session sends the user to the login
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.evaluate(() => localStorage.setItem("reelstore:admin-session", JSON.stringify({ state: { token: "bad.token", expiresAt: Date.now() + 1e6, user: null }, version: 2 })));
  await page.reload();
  await page.getByRole("heading", { name: "Administración" }).waitFor({ timeout: 8000 });
  check(true, "a rejected session returns to the login");

  check(errors.length === 0, `no uncaught page errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
  console.log(`screenshots in ${work}`);
  await browser.close();
  camera.close();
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
