// End-to-end test of the live panel of an animation (control page, phase 2 of design/live-panel-plan.md): real server, real Chromium.
//   cd server && node e2e/panel.e2e.cjs
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { chromium } = require("playwright");

const STATIC = "static-e2e";
const work = mkdtempSync(join(tmpdir(), "reelstore-panel-e2e-"));
let app;
let base;
let failures = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function check(ok, message) {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures += 1;
}
async function api(path, method = "GET", body) {
  const res = await fetch(`${base}/api/admin/${path}`, { method, headers: { Authorization: `Bearer ${STATIC}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return res.status === 204 ? null : res.json();
}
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
  const open = async (url, viewport) => {
    const ctx = await browser.newContext({ viewport });
    const page = await ctx.newPage();
    page.errors = [];
    page.on("pageerror", (e) => page.errors.push(String(e)));
    page.on("console", (m) => m.type() === "error" && page.errors.push(m.text()));
    await page.goto(url);
    return page;
  };

  const team = await api("teams", "POST", { name: "Tigres FC", short: "TIG", color: "#f97316", color2: "#111111" });
  const anim = await api("animations", "POST", { galleryId: "marcador-esquina" });
  const slide = { id: "a", durationMs: 5000, contents: {} };
  const o = await api("overlays", "POST", {
    name: "Partido",
    controlTeams: [team.id],
    layers: [{ id: "sb", name: "Marcador", format: "custom", zones: [{ id: "z", role: "animation", x: 5, y: 5, w: 60, h: 16, content: { type: "animation", animationId: anim.id, params: {} } }], slides: [slide], timing: { mode: "manual", delayMs: 0, everyMs: 60000, gapMs: 0 }, transition: { in: { type: "none", durationMs: 0 }, out: { type: "none", durationMs: 0 } } }],
  });
  check(!!o.ctlKey, "overlay with a scoreboard created");

  const out = await open(`${base}/o/${o.outKey}`, { width: 1280, height: 720 });
  const outTexts = () => out.evaluate(() => [...document.querySelectorAll(".zone.animation > div")].map((e) => e.textContent).filter(Boolean));

  // ---------------------------------------------------------------------------------------- phone
  const page = await open(`${base}/c/${o.ctlKey}`, { width: 390, height: 844 });
  check(await until(() => page.locator("[data-panel]").count().then((n) => n === 1)), "the pad has a Panel button");
  await page.locator("[data-panel]").click();
  check(await page.locator("#panel").isVisible(), "the panel opens");
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && [...document.querySelectorAll("#panel button, #panel input, #panel select")].filter((e) => e.offsetParent).every((e) => { const r = e.getBoundingClientRect(); return r.left >= -1 && r.right <= window.innerWidth + 1; }));
  check(await fits(), "score tab fits a 390 px screen");

  await page.locator(".pvis").click();
  check(await until(async () => (await out.locator(".zone.animation > div").count()) > 0), "Mostrar puts the layer on air");

  // score
  await page.locator(".pscore").first().locator(".pbig").click();
  check(await until(async () => (await page.locator(".pvalue").first().textContent()) === "1"), "+1 changes the local score in the panel");
  check(await until(async () => (await outTexts()).some((t) => /1\s*-\s*0|^1$/.test(t))), `the output shows the new score (${JSON.stringify(await outTexts())})`);
  await page.locator("#panel .pvis").focus();
  await page.keyboard.press("ArrowRight");
  check(await until(async () => (await page.locator(".pvalue").nth(1).textContent()) === "1"), "the right arrow scores for the second team");
  await page.locator(".pscore").nth(1).locator(".pminus").click();
  await page.locator(".pscore").first().locator(".pminus").click();
  check(await until(async () => (await page.locator(".pvalue").first().textContent()) === "0"), "the minus button takes it back");
  check((await page.locator(".pscore").count()) === 2, "a 'remove one' control is not a cell of its own");

  // clock
  await page.locator('[data-tab="clock"]').click();
  check(await fits(), "clock tab fits a 390 px screen");
  await page.locator(".pchip", { hasText: "45 min" }).click();
  await page.locator(".pchip", { hasText: "Baja" }).click();
  check(await until(async () => (await page.locator(".pread").textContent()) === "45:00"), "a countdown of 45 min reads 45:00");
  for (const k of ["1", "0", "3", "0"]) await page.locator(".pkey", { hasText: new RegExp(`^${k}$`) }).click();
  check((await page.locator(".pkeyscreen").textContent()) === "10:30", "the keypad types like a microwave");
  await page.locator(".pset").click();
  check(await until(async () => (await page.locator(".pread").textContent()) === "10:30"), "Poner sets the clock");
  await page.getByRole("button", { name: "+1 min", exact: true }).click();
  check(await until(async () => (await page.locator(".pread").textContent()) === "11:30"), "+1 min moves it");
  await page.locator(".pgo").click();
  check(await until(async () => (await page.locator(".pgo").textContent()) === "Detener"), "Iniciar becomes Detener");
  const a = await page.locator(".pread").textContent();
  await sleep(2200);
  const b = await page.locator(".pread").textContent();
  check(a !== b, `the clock runs (${a} → ${b})`);
  await page.locator(".pgo").click();
  await page.locator(".pchip", { hasText: "Ampliar +1 min" }).click();
  check(await until(async () => (await page.locator(".pread").textContent()) !== "00:00"), "Ampliar +1 min keeps the clock reading");

  // the periods of a match set the clock: the second half starts at 45:00 and counts up
  await page.locator(".pperiod", { hasText: "2T" }).click();
  check(await until(async () => (await page.locator(".pread").textContent()) === "45:00"), "the 2T period puts the clock at 45:00");
  check(await until(async () => (await page.locator(".pchip", { hasText: "Sube" }).getAttribute("aria-pressed")) === "true"), "and makes it count up");
  check(await fits(), "periods fit a 390 px screen");

  // settings
  await page.locator('[data-tab="settings"]').click();
  check(await fits(), "settings tab fits a 390 px screen");
  await page.locator(".pselect").first().selectOption(team.id);
  check(await until(async () => (await outTexts()).some((t) => /TIG|Tigres/i.test(t))), `choosing a team of the short list changes the output (${JSON.stringify(await outTexts())})`);
  await page.locator(".pinput").nth(0).fill("LOS LEONES");
  await page.locator(".pfield").nth(0).getByRole("button", { name: "Aplicar" }).click();
  await sleep(300);
  const state = await (await fetch(`${base}/c/${o.ctlKey}/state`)).json();
  check(JSON.stringify(state.uses).includes("LOS LEONES"), "the typed name is stored as a live setting");

  // save as default writes the live settings into the design; undo is available too
  await page.getByRole("button", { name: "Guardar como predeterminado" }).click();
  check(await until(async () => JSON.stringify((await api(`overlays/${o.id}`)).layers[0].zones[0].content.params).includes("LOS LEONES")), "save as default folds the live settings into the design");
  await page.getByRole("button", { name: /Deshacer/ }).click();
  check(page.errors.length === 0, `no page errors (${page.errors.join(" | ")})`);
  await page.keyboard.press("Escape");
  check(!(await page.locator("#panel").isVisible()), "Escape closes the panel");

  // ---------------------------------------------------------------------------------------- basketball: quarters of 10 or 12 minutes
  const bAnim = await api("animations", "POST", { galleryId: "marcador-reloj-tiro" });
  const bo = await api("overlays", "POST", {
    name: "Basquet",
    layers: [{ id: "sb", name: "Marcador", format: "custom", zones: [{ id: "z", role: "animation", x: 5, y: 5, w: 60, h: 16, content: { type: "animation", animationId: bAnim.id, params: {} } }], slides: [slide], timing: { mode: "manual", delayMs: 0, everyMs: 60000, gapMs: 0 }, transition: { in: { type: "none", durationMs: 0 }, out: { type: "none", durationMs: 0 } } }],
  });
  const bp = await open(`${base}/c/${bo.ctlKey}`, { width: 390, height: 844 });
  await bp.locator("[data-panel]").click();
  await bp.locator('[data-tab="clock"]').click();
  check((await bp.locator(".pread").count()) === 2, "the basketball panel has the game clock and the 24 s clock");
  const game = bp.locator(".pclock").first();
  await game.locator(".pperiod", { hasText: "C2" }).click();
  check(await until(async () => (await game.locator(".pread").textContent()) === "12:00"), "C2 starts a 12-minute countdown");
  await game.locator(".pchip", { hasText: "10 min" }).click();
  await game.locator(".pperiod", { hasText: "C3" }).click();
  check(await until(async () => (await game.locator(".pread").textContent()) === "10:00"), "choosing 10 min first makes C3 a 10-minute quarter");
  check(await until(async () => (await (await fetch(`${base}/c/${bo.ctlKey}/state`)).json()).vars["sb:z|periodo"] === 3), "and writes the quarter number as a number");
  check(!(await bp.locator(".pclock").nth(1).textContent()).includes("Duración") && !(await bp.locator(".pclock").nth(1).textContent()).includes("Ampliar"), "the 24 s clock offers no minute presets nor added time");
  check(bp.errors.length === 0, "no page errors on the basketball panel");

  // ---------------------------------------------------------------------------------------- an animation zone: no leftover background, and a zoom
  const zo = await api("overlays", "POST", {
    name: "Zoom",
    layers: [{ id: "sb", name: "Marcador", format: "custom", zones: [{ id: "z", role: "animation", x: 10, y: 10, w: 40, h: 14, bg: "#ff0000", zoom: 2, content: { type: "animation", animationId: anim.id, params: {} } }], slides: [slide], timing: { mode: "always", delayMs: 0, everyMs: 60000, gapMs: 0 }, transition: { in: { type: "none", durationMs: 0 }, out: { type: "none", durationMs: 0 } } }],
  });
  const zp = await open(`${base}/o/${zo.outKey}`, { width: 1280, height: 720 });
  await until(() => zp.locator(".zone.animation").count().then((n) => n === 1));
  const zinfo = await zp.evaluate(() => { const z = document.querySelector(".zone.animation"); const cs = getComputedStyle(z); return { bg: cs.backgroundColor, m: new DOMMatrix(cs.transform).a }; });
  check(zinfo.bg === "rgba(0, 0, 0, 0)", `an old background does not show behind an animation (${zinfo.bg})`);
  check(Math.abs(zinfo.m - 2) < 0.01, `the zoom of the zone scales it (${zinfo.m})`);

  // a zone may stick out of the canvas edge (flush against the side): it is accepted, drawn from there and cut at the edge
  const eo = await api("overlays", "POST", {
    name: "Pegada",
    layers: [{ id: "sb", name: "Marcador", format: "custom", zones: [{ id: "z", role: "animation", x: -20, y: 10, w: 60, h: 14, content: { type: "animation", animationId: anim.id, params: {} } }], slides: [slide], timing: { mode: "always", delayMs: 0, everyMs: 60000, gapMs: 0 }, transition: { in: { type: "none", durationMs: 0 }, out: { type: "none", durationMs: 0 } } }],
  });
  check(!!eo.ctlKey && eo.layers[0].zones[0].x === -20, "a zone that starts left of the canvas is accepted");
  const ep = await open(`${base}/o/${eo.outKey}`, { width: 1280, height: 720 });
  await until(() => ep.locator(".zone.animation").count().then((n) => n === 1));
  const einfo = await ep.evaluate(() => { const z = document.querySelector(".zone.animation").getBoundingClientRect(); const st = document.getElementById("stage").getBoundingClientRect(); return { out: Math.round(st.left - z.left), clip: getComputedStyle(document.getElementById("stage")).overflow }; });
  check(einfo.out > 200 && einfo.clip === "hidden", `it is drawn ${einfo.out}px past the left edge and the stage cuts it (${einfo.clip})`);

  // ---------------------------------------------------------------------------------------- two scoreboards: each one has its own score
  const two = await api("overlays", "POST", {
    name: "Dos marcadores",
    layers: ["A", "B"].map((n) => ({ id: n, name: `Marcador ${n}`, format: "custom", zones: [{ id: "z", role: "animation", x: 5, y: n === "A" ? 5 : 40, w: 60, h: 16, content: { type: "animation", animationId: anim.id, params: {} } }], slides: [slide], timing: { mode: "always", delayMs: 0, everyMs: 60000, gapMs: 0 }, transition: { in: { type: "none", durationMs: 0 }, out: { type: "none", durationMs: 0 } } })),
  });
  const tp = await open(`${base}/o/${two.outKey}`, { width: 1280, height: 720 });
  await until(() => tp.locator(".zone.animation").count().then((n) => n === 2));
  const scores = () => tp.evaluate(() => [...document.querySelectorAll(".zone.animation")].map((z) => [...z.children].map((c) => c.textContent).find((t) => /^\d$/.test(t.trim())) ?? ""));
  const tc = await open(`${base}/c/${two.ctlKey}`, { width: 390, height: 844 });
  await until(() => tc.locator("[data-panel]").count().then((n) => n === 2));
  await tc.locator('[data-panel="A"]').click();
  await tc.locator(".pscore").first().locator(".pbig").click();
  await tc.locator(".pscore").first().locator(".pbig").click();
  check(await until(async () => (await tc.locator(".pvalue").first().textContent()) === "2"), "the first scoreboard's panel shows 2");
  await tc.keyboard.press("Escape");
  await tc.locator('[data-panel="B"]').click();
  check((await tc.locator(".pvalue").first().textContent()) === "0", "the second scoreboard's panel still reads 0");
  await tc.locator(".pscore").nth(1).locator(".pbig").click();
  check(await until(async () => { const s = await scores(); return s.some((x) => x === "2") && s.some((x) => x === "0") ; }), `on screen one scoreboard reads 2 and the other 0 (${JSON.stringify(await scores())})`);
  await tc.locator('[data-tab="clock"]').click();
  await tc.locator(".pgo").click();
  const live2 = await (await fetch(`${base}/c/${two.ctlKey}/state`)).json();
  check(live2.clocks["B:z|reloj"]?.running === true && live2.clocks["A:z|reloj"] === undefined, `only the second scoreboard's clock was started (${Object.keys(live2.clocks)})`);

  // ---------------------------------------------------------------------------------------- the scorer's link
  const scorer = await open(`${base}/m/${o.scoreKey}`, { width: 390, height: 844 });
  check(await until(() => scorer.locator("#panel .pscore").count().then((n) => n === 2)), "the scorer's link opens the panel by itself");
  check((await scorer.locator("#layers .layer, #dock").first().isVisible().catch(() => false)) === false, "and shows no pads or dock");
  check((await scorer.locator(".pvis").count()) === 0 && (await scorer.locator(".pclose").count()) === 0, "with no Mostrar/Ocultar and no close button");
  await scorer.locator(".pscore").first().locator(".pbig").click();
  check(await until(async () => (await scorer.locator(".pvalue").first().textContent()) === "1"), "a goal from the scorer's link counts");
  await scorer.keyboard.press("Escape");
  check(await scorer.locator("#panel").isVisible(), "Escape does not close the scorer's panel");
  check(scorer.errors.length === 0, `no page errors on the scorer's link (${scorer.errors.join(" | ")})`);

  // ---------------------------------------------------------------------------------------- wide screen
  const wide = await open(`${base}/c/${o.ctlKey}`, { width: 1366, height: 768 });
  await wide.locator("[data-panel]").click();
  const box = await wide.locator(".psheet").boundingBox();
  check(box.width <= 521 && box.x + box.width >= 1360, "on a wide screen the panel is a drawer on the right");
  // wide screens: the drawer is not a modal, the pads stay in reach while it is open
  await wide.locator("[data-panel]").first().waitFor();
  await wide.locator('[data-pad^="layer:"] .main').first().click();
  check(await until(async () => (await wide.locator('[data-pad^="layer:"].live').count()) === 1), "with the panel open, a pad still puts its layer on air");
  check((await wide.locator(".panel").evaluate((e) => getComputedStyle(e).pointerEvents)) === "none", "the area around the drawer lets clicks through");
  // the phone's Back button closes the panel instead of leaving the page
  const back = await open(`${base}/c/${o.ctlKey}`, { width: 390, height: 844 });
  await back.locator("[data-panel]").click();
  check(await back.locator("#panel").isVisible(), "(Back test) the panel is open");
  await back.goBack();
  check(await until(async () => !(await back.locator("#panel").isVisible())), "Back closes the panel and the page stays");
  check(back.url().includes(`/c/${o.ctlKey}`), "on the same page");
  await back.locator("[data-panel]").click();
  await back.locator(".pclose").click();
  check(await until(async () => !(await back.locator("#panel").isVisible())), "Cerrar closes it too (and takes its history entry out)");
  check(wide.errors.length === 0, "no page errors on the wide screen");

  await browser.close();
}

main()
  .catch((e) => { console.error(e); failures += 1; })
  .finally(async () => {
    try { await app?.close(); } catch {}
    rmSync(work, { recursive: true, force: true });
    console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
    process.exit(failures === 0 ? 0 : 1);
  });
