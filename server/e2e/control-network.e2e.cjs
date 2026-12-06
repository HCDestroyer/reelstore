// The control page on a bad connection: a real server and a real Chromium whose network is cut, slowed, made to lose answers and
// to go silent. What must hold: nothing is lost, nothing is applied twice, the person always sees what is going on.
//   cd server && node e2e/control-network.e2e.cjs
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { chromium } = require("playwright");

const STATIC = "static-e2e";
const work = mkdtempSync(join(tmpdir(), "reelstore-control-net-"));
let base;
let failures = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures += 1;
};
async function until(fn, timeout = 8000, step = 80) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await fn()) return true;
    await sleep(step);
  }
  return false;
}
const api = async (path, method = "GET", body) => {
  const res = await fetch(`${base}/api/admin/${path}`, { method, headers: { Authorization: `Bearer ${STATIC}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return res.status === 204 ? null : res.json();
};
const slide = (id, durationMs) => ({ id, durationMs, contents: {} });
const zone = (id, role, x, y, w, h, extra = {}) => ({ id, role, x, y, w, h, ...extra });
const fade = { in: { type: "fade", durationMs: 100 }, out: { type: "fade", durationMs: 100 } };
const layer = (id, mode, zones, slides) => ({ id, name: id, format: "custom", zones, slides, timing: { mode, delayMs: 0, everyMs: 60000, gapMs: 0 }, transition: fade });
const body = () => ({
  name: "Red mala",
  layers: [
    layer("logo", "always", [zone("r", "box", 0, 0, 20, 20, { bg: "#0000ff" })], [slide("a", 5000)]),
    layer("spot", "manual", [zone("bg", "box", 0, 0, 100, 100, { bg: "#111111" }), zone("t", "text", 10, 10, 80, 20, { content: { type: "text", text: "Hola" } })], [slide("b", 0)]),
    layer("turns", "cycle", [zone("c", "box", 30, 30, 20, 20, { bg: "#00ff00" })], [slide("c1", 3000), slide("c2", 3000)]),
  ],
  scenes: [{ id: "a", name: "Uno", layers: { logo: true } }, { id: "b", name: "Dos", layers: { spot: true } }],
});
const view = async (o) => (await (await fetch(`${base}/c/${o.ctlKey}/state`)).json());
const enabled = async (o, id) => (await view(o)).layers.find((l) => l.id === id).state.enabled;

async function main() {
  const { createApp } = await import("../src/app.js");
  const app = await createApp({ dataDir: join(work, "data"), adminToken: STATIC, adminUser: "root", adminPassword: "root password", playerToken: "player" });
  const { port } = await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch();
  const open = async (o, { fast = true, ws = true } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } });
    const page = await ctx.newPage();
    page.wsAttempts = 0;
    if (!ws) await page.routeWebSocket(/ws\/overlay/, (sock) => { page.wsAttempts++; sock.close(); });
    else page.on("websocket", () => page.wsAttempts++);
    await page.goto(`${base}/c/${o.ctlKey}${fast ? "?fast=1" : ""}`);
    await page.waitForSelector(".layer");
    return page;
  };
  const openMore = async (page, i) => {
    const more = page.locator(".layer").nth(i).locator(".more");
    if ((await more.getAttribute("aria-expanded")) !== "true") await more.click();
  };
  const conn = (p) => p.locator("#dot").textContent();
  const banner = async (p) => (await p.locator("#offline").isVisible()) ? (await p.locator("#offline").textContent()) : "";

  // ---------------------------------------------------------------------------------------------------- 1. the easy path
  let o = await api("overlays", "POST", body());
  let page = await open(o);
  check(await until(async () => (await conn(page)) === "En vivo"), "the page says it is live when the socket is up");
  check((await banner(page)) === "", "and shows no warning");
  check((await page.locator(".layer").first().locator(".main .act").textContent()) === "Ocultar", "a layer that is on air offers one big button: Ocultar");
  check((await page.locator(".layer").nth(1).locator(".main .act").textContent()) === "Mostrar ahora", "a hidden one offers Mostrar ahora");
  check(/En pantalla: Logo|En pantalla: logo/i.test(await page.locator("#summary").textContent()), "the header says what is on air, at a glance");
  check((await page.locator("#dock").isVisible()) && (await page.locator("#dock #hideAll").isVisible()) && (await page.locator("#dock #pauseAll").isVisible()) && (await page.locator("#scenes .scene").count()) === 2, "pause and hide all live in a bar fixed at the bottom, and the scenes are pads like the layers");
  const dock = await page.locator("#dock").boundingBox();
  check(Math.abs(dock.y + dock.height - 800) < 2, "that bar sits at the bottom edge of the screen, where the thumb rests");
  check((await page.locator(".layer").nth(1).locator(".main").boundingBox()).height >= 60, "a layer is one tile at least 60 px high: the whole row is the button");
  await page.locator(".layer").nth(1).locator(".main").click();
  check(await until(async () => (await view(o)).layers[1].state.triggeredAt !== null), "pressing it puts the layer on air");
  check(await until(async () => (await page.locator(".layer").nth(1).locator(".main .act").textContent()) === "Ocultar"), "and the button turns into Ocultar once confirmed");
  // Reiniciar: the layer goes back to its first element and its schedule counts from now.
  const epochBefore = (await view(o)).layers[2].state.epoch;
  check((await page.locator(".layer").nth(1).locator(".skip").count()) === 0, "a layer with one element and no schedule offers no Siguiente / Reiniciar");
  await sleep(1200);
  await openMore(page, 2);
  await page.locator(".layer").nth(2).getByRole("button", { name: "Reiniciar" }).click();
  await page.keyboard.press("Escape");
  check(await until(async () => (await view(o)).layers[2].state.epoch > epochBefore), "Reiniciar restarts the layer's schedule from now");
  await page.context().close();

  // ---------------------------------------------------------------------------------------------------- 2. no signal at all, then it returns
  o = await api("overlays", "POST", body());
  page = await open(o);
  await until(async () => (await conn(page)) === "En vivo");
  await page.context().setOffline(true);
  app.overlays.closeAll(); // the server side of the sockets goes away, as when the phone leaves the Wi-Fi
  check(await until(async () => (await conn(page)) === "Reconectando…", 12000), "with no signal the chip says Reconectando…");
  check(/Sin conexión/.test(await banner(page)), "and a warning explains it");
  await openMore(page, 0);
  await page.locator(".layer").first().locator(".switch").click();
  await page.keyboard.press("Escape");
  check((await page.locator(".layer").first().locator(".main .act").textContent()) === "Enviando…", "a change made offline shows Enviando… instead of pretending");
  check(await until(async () => /1 cambio/.test(await banner(page)), 6000), "the warning counts the change waiting");
  check((await enabled(o, "logo")) === true, "the server has not changed yet");
  await page.context().setOffline(false);
  check(await until(async () => (await enabled(o, "logo")) === false, 15000), "when the signal is back the change goes out by itself");
  check(await until(async () => (await conn(page)) === "En vivo", 15000) && (await banner(page)) === "", "the page is live again and the warning is gone");
  check(await until(async () => (await page.locator(".layer").first().locator(".chip").textContent()) === "Apagada"), "and shows the layer as off");
  await page.context().close();

  // ---------------------------------------------------------------------------------------------------- 3. the answer is lost: the retry must not repeat the action
  o = await api("overlays", "POST", body());
  page = await open(o, { ws: false });
  let lost = 0;
  let hits = 0;
  await page.route(/\/c\/[^/]+\/cmd/, async (route) => {
    hits++;
    const response = await route.fetch(); // the server receives and applies it...
    if (lost < 2) { lost++; return route.abort("connectionreset"); } // ...but the phone never hears back
    return route.fulfill({ response });
  });
  await until(async () => (await page.locator(".layer").count()) === 3);
  await openMore(page, 0);
  await page.locator(".layer").first().locator(".switch").click(); // toggle: applying it twice would undo it
  await page.keyboard.press("Escape");
  check(await until(async () => (await page.locator(".layer").first().locator(".chip").textContent()) === "Apagada", 20000), "after two lost answers the change is confirmed");
  check(hits >= 3, `the phone sent it again (${hits} copies)`);
  check((await enabled(o, "logo")) === false, "and the server applied it exactly once (a second copy would have switched it back on)");
  await page.context().close();

  // ---------------------------------------------------------------------------------------------------- 4. a slow network
  o = await api("overlays", "POST", body());
  page = await open(o, { ws: false });
  await page.route(/\/c\/[^/]+\//, async (route) => { await sleep(2500); await route.continue(); });
  await page.locator(".layer").nth(1).locator(".main").click();
  check((await page.locator(".layer").nth(1).locator(".main .act").textContent()) === "Enviando…" && (await page.locator(".layer").nth(1).locator(".main").isDisabled()), "on a slow network the button shows Enviando… and cannot be pressed twice");
  check(await until(async () => (await page.locator(".layer").nth(1).locator(".main .act").textContent()) === "Ocultar", 20000), "and ends consistent when the slow answer arrives");
  await page.context().close();

  // ---------------------------------------------------------------------------------------------------- 5. the server refuses forever: the person is told, nothing hangs
  o = await api("overlays", "POST", body());
  page = await open(o, { ws: false });
  await page.route(/\/c\/[^/]+\/cmd/, (route) => route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ ok: false, error: "layer not found" }) }));
  await openMore(page, 0);
  await page.locator(".layer").first().locator(".switch").click();
  await page.keyboard.press("Escape");
  check(await until(async () => /No se pudo aplicar: layer not found/.test(await page.locator("#toast").textContent())), "a refusal is shown to the person");
  check(await until(async () => !(await page.locator(".layer").first().locator(".main").isDisabled())), "and the button is free again");
  await page.context().close();

  // ---------------------------------------------------------------------------------------------------- 6. a socket that connects and then goes silent
  o = await api("overlays", "POST", body());
  const ctx6 = await browser.newContext({ viewport: { width: 390, height: 800 } });
  page = await ctx6.newPage();
  page.wsAttempts = 0;
  let mute = false;
  await page.routeWebSocket(/ws\/overlay/, (sock) => {
    page.wsAttempts++;
    const server = sock.connectToServer();
    server.onMessage((m) => { if (!mute) sock.send(m); });
    sock.onMessage((m) => { if (!mute) server.send(m); });
  });
  await page.goto(`${base}/c/${o.ctlKey}?fast=1`);
  await page.waitForSelector(".layer");
  await until(async () => (await conn(page)) === "En vivo");
  const before = page.wsAttempts;
  mute = true; // from now on nothing arrives: a half-dead connection the phone still thinks is open
  check(await until(() => page.wsAttempts > before, 15000), "a socket that goes silent is dropped and replaced");
  mute = false;
  check(await until(async () => (await conn(page)) === "En vivo", 15000), "and the page is live again");
  await ctx6.close();

  // ---------------------------------------------------------------------------------------------------- 7. a burst of commands
  o = await api("overlays", "POST", body());
  page = await open(o);
  await until(async () => (await conn(page)) === "En vivo");
  await page.evaluate(() => { const [a, b] = document.querySelectorAll(".scene"); for (let i = 0; i < 34; i++) (i % 2 ? b : a).click(); });
  check(await until(async () => (await view(o)).scene === "b" || (await view(o)).scene === "a", 5000), "a burst of 34 commands starts getting through");
  check(await until(async () => (await page.locator("#toast").isHidden()) && (await (await view(o)).scene) === "b", 30000), "the server's limit delays the rest instead of dropping it: the last one wins in the end");
  check(!/No se pudo/.test(await page.locator("#toast").textContent()), "and the person is not shown an error for it");
  await page.context().close();

  // ---------------------------------------------------------------------------------------------------- 8. hide-all asks twice
  o = await api("overlays", "POST", body());
  page = await open(o);
  await until(async () => (await conn(page)) === "En vivo");
  await page.locator("#hideAll").click();
  check(/Toca otra vez/.test(await page.locator("#hideAll").textContent()), "the first tap on Ocultar todo only asks");
  await sleep(500);
  check((await page.locator(".layer").first().locator(".chip").textContent()) === "En pantalla", "and nothing was hidden");
  await page.locator("#hideAll").click();
  check(await until(async () => (await page.locator(".layer").first().locator(".chip").textContent()) !== "En pantalla"), "the second tap hides what is on air");
  await sleep(3500);
  check((await page.locator("#hideAll").textContent()) === "Ocultar todo", "an unconfirmed ask goes back to normal by itself");

  // Pause: stops what appears by itself (the layers that follow a schedule), asks twice, and resumes with one tap.
  o = await api("overlays", "POST", body());
  await page.context().close();
  page = await open(o);
  await until(async () => (await conn(page)) === "En vivo");
  check((await page.locator("#pauseAll").textContent()) === "Pausar automáticas", "the dock offers to pause the automatic layers");
  await page.locator("#pauseAll").click();
  check(/Toca otra vez/.test(await page.locator("#pauseAll").textContent()), "the first tap on Pausar only asks");
  await sleep(400);
  check((await enabled(o, "logo")) === true, "and nothing was paused");
  await page.locator("#pauseAll").click();
  check(await until(async () => (await enabled(o, "logo")) === false && (await enabled(o, "turns")) === false), "the second tap switches every automatic layer off");
  check(await until(async () => (await page.locator("#pauseAll").textContent()) === "Reanudar automáticas"), "and the button turns into Reanudar");
  check(await until(async () => /Apagada/.test(await page.locator(".layer").first().locator(".chip").textContent())), "each layer shows as off");
  await page.locator("#pauseAll").click();
  check(await until(async () => (await enabled(o, "logo")) === true && (await enabled(o, "turns")) === true), "Reanudar puts them all back with a single tap (nothing on air was at risk)");
  await page.context().close();

  // ---------------------------------------------------------------------------------------------------- 9. the link is revoked
  o = await api("overlays", "POST", body());
  page = await open(o);
  await until(async () => (await conn(page)) === "En vivo");
  await api(`overlays/${o.id}/regenerate`, "POST", {});
  check(await until(async () => /ya no es válido/.test(await banner(page)), 10000), "a revoked link is announced");
  check(await page.locator(".layer").first().locator(".main").isDisabled(), "the buttons are disabled");
  const attempts = page.wsAttempts;
  await sleep(4000);
  check(page.wsAttempts === attempts, "and the page stops trying to reconnect");
  await page.context().close();

  // ---------------------------------------------------------------------------------------------------- 10. the first load fails
  o = await api("overlays", "POST", body());
  const ctx10 = await browser.newContext({ viewport: { width: 390, height: 800 } });
  page = await ctx10.newPage();
  let calls = 0;
  await page.routeWebSocket(/ws\/overlay/, (sock) => sock.close());
  await page.route(/\/c\/[^/]+\/state/, (route) => (++calls <= 2 ? route.abort("connectionrefused") : route.continue()));
  await page.goto(`${base}/c/${o.ctlKey}?fast=1`);
  check(await until(async () => (await page.locator(".layer").count()) === 3, 20000), "if the first loads fail the page keeps trying and shows the layers when one gets through");
  await ctx10.close();

  // ---------------------------------------------------------------------------------------------------- 10b. the theme: light by default, and it can be changed
  o = await api("overlays", "POST", body());
  const darkPhone = await browser.newContext({ viewport: { width: 390, height: 800 }, colorScheme: "dark" });
  page = await darkPhone.newPage();
  const consoleErrors = [];
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
  await page.goto(`${base}/c/${o.ctlKey}`);
  await page.waitForSelector(".layer");
  const bgOf = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  check((await page.evaluate(() => document.documentElement.getAttribute("data-theme"))) === "light" && (await bgOf()) === "rgb(244, 243, 251)", "even on a phone set to dark, the page opens in the normal (light) look");
  check((await page.locator("#themeBtn").textContent()) === "Tema: Claro", "and the theme button says so");
  await page.locator("#themeBtn").click();
  check((await page.locator("#themeBtn").textContent()) === "Tema: Oscuro" && (await bgOf()) === "rgb(10, 10, 18)", "one tap changes it to dark");
  await page.reload();
  await page.waitForSelector(".layer");
  check((await bgOf()) === "rgb(10, 10, 18)", "and the choice is remembered");
  await page.locator("#themeBtn").click();
  check((await page.locator("#themeBtn").textContent()) === "Tema: Automático" && (await page.evaluate(() => document.documentElement.hasAttribute("data-theme"))) === false && (await bgOf()) === "rgb(10, 10, 18)", "a third tap follows the phone (here dark)");
  await page.locator("#themeBtn").click();
  check((await page.locator("#themeBtn").textContent()) === "Tema: Claro" && (await bgOf()) === "rgb(244, 243, 251)", "and a fourth is back to light");
  check(consoleErrors.length === 0, `the control page runs without console errors, security policy included (${consoleErrors.join("; ") || "none"})`);
  await darkPhone.close();

  // ---------------------------------------------------------------------------------------------------- 10c. customising the buttons, and choosing an element
  o = await api("overlays", "POST", body());
  page = await open(o);
  await until(async () => (await conn(page)) === "En vivo");
  const nameOf = (i) => page.locator(".layer").nth(i).locator(".main .name").textContent();
  await page.locator(".layer").first().locator(".more").click();
  await page.locator(".open").getByLabel("Nombre del botón").fill("Mi logo");
  await page.locator(".open").getByRole("button", { name: "Cambiar nombre" }).click();
  check(await until(async () => (await nameOf(0)) === "Mi logo"), "a button can be renamed from the control (its real name is untouched)");
  check(await page.locator(".layer").first().locator(".extra").isVisible(), "and the sheet stays open on that button while it is being customised");
  await page.locator(".open").getByRole("button", { name: "Rosa" }).click();
  check(await until(async () => (await page.locator(".layer").first().evaluate((n) => n.style.getPropertyValue("--pad-ink"))) === "#ec4899"), "a colour tints it");
  await page.locator(".open").getByRole("button", { name: /Después/ }).click();
  check(await until(async () => (await nameOf(1)) === "Mi logo"), "and it moves one place after (the order of the buttons, not the stacking of the layers)");
  check(((await api(`overlays/${o.id}`)).layers.map((l) => l.id).join()) === "logo,spot,turns", "the layers themselves keep their order");
  await page.locator(".open").getByRole("button", { name: "Ocultar este botón" }).click();
  check(await until(async () => (await page.locator(".layer").count()) === 2), "a button can be hidden");
  check((await page.locator("#hiddenBtn").isVisible()) && /\(1\)/.test(await page.locator("#hiddenBtn").textContent()), "and the page says how many are hidden, one tap to bring them back");
  await page.locator("#hiddenBtn").click();
  check(await until(async () => (await page.locator(".layer.ghost").count()) === 1), "showing hidden buttons draws them dim, marked");
  await page.locator(".layer.ghost .more").click();
  await page.locator(".open").getByRole("button", { name: "Mostrar este botón" }).click();
  check(await until(async () => (await page.locator(".layer.ghost").count()) === 0), "and one of them can be shown again for good");
  await page.keyboard.press("Escape");
  // A scene too.
  await page.locator(".scenewrap").first().locator(".more").click();
  await page.locator(".open").getByLabel("Nombre del botón").fill("Arranque");
  await page.locator(".open").getByRole("button", { name: "Cambiar nombre" }).click();
  check(await until(async () => (await page.locator(".scenewrap .scene").first().textContent()) === "Arranque"), "a scene pad can be renamed in the same way");
  await page.keyboard.press("Escape");
  // The elements of a layer, offered by name: tap one and exactly that one goes on air.
  const turnsIdx = await page.locator(".layer").evaluateAll((nodes) => nodes.findIndex((n) => n.getAttribute("data-pad") === "layer:turns"));
  await page.locator(".layer").nth(turnsIdx).locator(".more").click();
  check((await page.locator(".layer").nth(turnsIdx).locator(".element").count()) === 2, "a layer with two elements lists them in its sheet");
  await page.locator(".layer").nth(turnsIdx).locator(".element").nth(1).click();
  check(await until(async () => { const l = (await view(o)).layers.find((x) => x.id === "turns"); return l.state.triggeredAt !== null && l.state.triggerSlide === 1; }), "tapping the second puts exactly that element on air");
  await page.keyboard.press("Escape");
  await page.context().close();

  // ---------------------------------------------------------------------------------------------------- 11. a closed calendar is told, with when it opens
  const offset = 0;
  const nowMin = Math.floor((Date.now() % 86_400_000) / 60_000);
  const startMin = (nowMin + 120) % 1440; // opens in two hours (UTC)
  const sch = { layer: layer("late", "always", [zone("r", "box", 0, 0, 20, 20, { bg: "#0000ff" })], [slide("a", 5000)]), };
  sch.layer.schedule = { from: null, to: null, days: [], daily: { start: startMin, end: (startMin + 60) % 1440 || 1440 }, utcOffsetMin: offset };
  const ended = layer("ended", "always", [zone("r", "box", 0, 0, 20, 20, { bg: "#00ff00" })], [slide("a", 5000)]);
  ended.schedule = { from: null, to: Date.now() - 60_000, days: [], daily: null, utcOffsetMin: 0 };
  o = await api("overlays", "POST", { name: "Calendario", layers: [sch.layer, ended] });
  page = await open(o);
  await until(async () => (await conn(page)) === "En vivo");
  const chip = (i) => page.locator(".layer").nth(i).locator(".chip");
  check(await until(async () => /^Fuera de horario · abre (mañana )?\d\d:\d\d$/.test(await chip(0).textContent())), "a layer whose calendar is closed says when it opens");
  check(await until(async () => (await chip(1).textContent()) === "Fuera de horario"), "and one whose calendar ended says only that");
  check((await page.locator(".layer").first().locator(".main .act").textContent()) === "Mostrar ahora", "its button still offers Mostrar ahora (a person's order ignores the calendar)");
  await page.locator(".layer").first().locator(".main").click();
  check(await until(async () => (await chip(0).textContent()) === "En pantalla"), "and pressing it puts the layer on air");
  await page.context().close();

  await browser.close();
  await app.close?.();
  rmSync(work, { recursive: true, force: true });
  console.log(failures ? `${failures} check(s) failed` : "all checks passed");
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
