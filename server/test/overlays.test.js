import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { createApp } from "../src/app.js";

const STATIC = "static-admin-token";
let dir, app, base, root;

const bearer = (token) => ({ Authorization: `Bearer ${token}` });
const jsonInit = (token, method, body) => ({ method, headers: { ...bearer(token), "Content-Type": "application/json" }, body: JSON.stringify(body) });
const api = async (token, path, method = "GET", body) => {
  const res = await fetch(`${base}/api/admin/${path}`, body === undefined ? { method, headers: bearer(token) } : jsonInit(token, method, body));
  return { status: res.status, body: res.status === 204 ? null : await res.json().catch(() => null) };
};
const login = async (username, password) => (await (await fetch(`${base}/api/admin/login`, jsonInit("", "POST", { username, password }))).json()).token;
const upload = async (token, name) => {
  const res = await fetch(`${base}/api/admin/media?name=${name}`, { method: "PUT", headers: bearer(token), body: Buffer.from(`data-${name}-${Math.random()}`) });
  return res.json();
};
const get = async (path) => {
  const res = await fetch(`${base}${path}`);
  return { status: res.status, headers: res.headers, text: await res.text() };
};
const getJson = async (path) => {
  const r = await get(path);
  return { status: r.status, body: JSON.parse(r.text || "null") };
};
const post = async (path, body) => {
  const res = await fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};

async function start(options = {}) {
  app = await createApp({ dataDir: dir, adminToken: STATIC, adminUser: "root", adminPassword: "root password", playerToken: "player", ...options });
  const { port } = await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${port}`;
}

async function newUser(username, role = "user") {
  const created = await api(root, "users", "POST", { username, name: username, role, password: `password-${username}` });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  return { id: created.body.id, token: await login(username, `password-${username}`) };
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "reelstore-overlays-"));
  await start();
  root = await login("root", "root password");
});
afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const slide = (id, durationMs, contents = {}) => ({ id, durationMs, contents });
const zone = (id, role, extra = {}) => ({ id, role, x: 10, y: 10, w: 30, h: 20, ...extra });
const logoLayer = (extra = {}) => ({
  id: "logo",
  name: "Logo",
  format: "recurring-logo",
  zones: [zone("brand", "image")],
  slides: [slide("s1", 10_000)],
  timing: { mode: "recurring", delayMs: 0, everyMs: 60_000, gapMs: 0 },
  ...extra,
});
const overlayBody = (extra = {}) => ({ name: "Partido", layers: [logoLayer()], ...extra });
const create = async (token, body = overlayBody()) => {
  const r = await api(token, "overlays", "POST", body);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
};

/** A WebSocket on the overlay channel that remembers what it was told. */
function connect(key) {
  const ws = new WebSocket(`${base.replace("http", "ws")}/ws/overlay?key=${key}`);
  const messages = [];
  const waiting = [];
  ws.on("message", (raw) => {
    const message = JSON.parse(String(raw));
    messages.push(message);
    for (const w of [...waiting]) if (w.test(message)) { waiting.splice(waiting.indexOf(w), 1); w.resolve(message); }
  });
  const next = (test) =>
    new Promise((resolve, reject) => {
      const found = messages.find(test);
      if (found) return resolve(found);
      const entry = { test, resolve };
      waiting.push(entry);
      setTimeout(() => reject(new Error("timed out waiting for a message")), 3000).unref();
    });
  const opened = new Promise((resolve, reject) => {
    ws.on("open", () => resolve());
    ws.on("unexpected-response", (_, res) => reject(Object.assign(new Error(`status ${res.statusCode}`), { status: res.statusCode })));
    ws.on("error", reject);
  });
  return { ws, messages, next, opened };
}

test("every format of the catalogue is a valid layer", async () => {
  const formats = (await api(root, "overlays/formats")).body;
  assert.deepEqual(
    formats.map((f) => f.format),
    ["recurring-logo", "bottom-banner", "l-frame", "spot", "segment-sponsor", "sponsor-break", "thanks", "custom"],
  );
  const made = await create(root, { name: "Todo", layers: formats });
  assert.equal(made.layers.length, 8);
  const l = made.layers.find((x) => x.format === "l-frame");
  assert.ok(l.zones.some((z) => z.role === "window"), "the L has its window");
  const waiting = made.layers.find((x) => x.format === "sponsor-break");
  assert.equal(waiting.slides[0].durationMs, 0, "a waiting screen stays until someone takes it off");
});

test("an overlay is created with two different secret links and a live state", async () => {
  const o = await create(root);
  assert.match(o.outKey, /^ou_[\w-]{20,}$/);
  assert.match(o.ctlKey, /^oc_[\w-]{20,}$/);
  assert.notEqual(o.outKey, o.ctlKey);
  assert.deepEqual(Object.keys(o.live.layers), ["logo"]);
  assert.equal(o.live.layers.logo.enabled, true);
});

test("what the server refuses (bad geometry, bad timing, foreign zones, wrong media, reserved ids)", async () => {
  const image = await upload(root, "a.png");
  const video = await upload(root, "v.mp4");
  const bad = async (patch, why) => {
    const r = await api(root, "overlays", "POST", overlayBody(patch));
    assert.equal(r.status, 400, `${why}: ${JSON.stringify(r.body)}`);
  };
  await bad({ layers: [logoLayer({ zones: [zone("brand", "image", { x: 120, w: 10 })] })] }, "a zone completely outside the canvas");
  await bad({ layers: [logoLayer({ zones: [zone("brand", "image", { x: -50, w: 40 })] })] }, "a zone completely left of the canvas");
  await bad({ layers: [logoLayer({ zones: [zone("brand", "image", { x: 50, w: 280 })] })] }, "a zone more than a canvas away");
  await bad({ layers: [logoLayer({ zones: [zone("brand", "image", { w: 0 })] })] }, "a zone with no size");
  await bad({ layers: [logoLayer({ slides: [slide("s1", 0)] })] }, "0 seconds on a recurring layer");
  await bad({ layers: [logoLayer({ slides: [slide("s1", 500)] })] }, "less than a second");
  await bad({ layers: [logoLayer({ slides: [slide("s1", 5000, { nope: null })] })] }, "a slide with a zone that does not exist");
  await bad({ layers: [logoLayer({ timing: { mode: "sometimes" } })] }, "an unknown mode");
  await bad({ layers: [logoLayer({ zones: [zone("brand", "image", { content: { type: "media", mediaId: video.id } })] })] }, "a video in an image zone");
  await bad({ layers: [logoLayer({ zones: [zone("brand", "video", { content: { type: "media", mediaId: image.id } })] })] }, "an image in a video zone");
  await bad({ layers: [logoLayer({ zones: [zone("brand", "image", { content: { type: "media", mediaId: "nope" } })] })] }, "a file that does not exist");
  await bad({ layers: [logoLayer({ zones: [zone("brand", "image", { content: { type: "sponsor", sponsorId: "nope" } })] })] }, "a sponsor that does not exist");
  await bad({ layers: [logoLayer({ zones: [zone("t", "text", { content: { type: "text", text: "x".repeat(501) } })] })] }, "a text that is too long");
  await bad({ layers: [logoLayer({ id: "__proto__" })] }, "a reserved id");
  await bad({ layers: [logoLayer({ zones: [zone("a", "box"), zone("a", "box")] })] }, "two zones with the same id");
  await bad({ layers: [logoLayer({ zones: [zone("brand", "box", { bg: "red" })] })] }, "a colour that is not hex");
  await bad({ layers: Array.from({ length: 13 }, (_, i) => logoLayer({ id: `l${i}` })) }, "too many layers");
  await bad({ scenes: [{ id: "x", name: "X", layers: { ghost: true } }] }, "a scene with a layer that does not exist");
  await bad({ layers: [logoLayer({ transition: { in: { type: "teleport", durationMs: 100 }, out: { type: "fade", durationMs: 100 } } })] }, "an unknown transition");
  // A waiting screen may have no end, but only its last slide, and only on a manual layer.
  await bad({ layers: [logoLayer({ timing: { mode: "manual" }, slides: [slide("a", 0), slide("b", 5000)] })] }, "0 seconds before the last slide");
  assert.equal((await api(root, "overlays", "POST", overlayBody({ layers: [logoLayer({ timing: { mode: "manual" }, slides: [slide("a", 5000), slide("b", 0)] })] }))).status, 201);
});

test("the output page's data holds the layout and the resolved files, and never a key or an owner", async () => {
  const logo = await upload(root, "logo.png");
  const sponsor = (await api(root, "sponsors", "POST", { name: "ACME", logoMediaIds: [logo.id], color: "#ff6600" })).body;
  const o = await create(
    root,
    overlayBody({
      layers: [
        logoLayer({
          zones: [zone("brand", "image", { content: { type: "sponsor", sponsorId: sponsor.id } }), zone("t", "text", { content: { type: "text", text: "Gracias a:" } })],
          slides: [slide("s1", 8000, { t: { type: "text", text: "Hola" } }), slide("s2", 8000)],
        }),
      ],
    }),
  );
  const { status, body } = await getJson(`/o/${o.outKey}/state`);
  assert.equal(status, 200);
  assert.equal(body.name, "Partido");
  const layer = body.layers[0];
  assert.deepEqual(layer.slides[0].contents.t, { type: "text", text: "Hola" }, "a slide's own content wins");
  assert.deepEqual(layer.slides[1].contents.t, { type: "text", text: "Gracias a:" }, "otherwise the zone's default");
  assert.equal(layer.slides[0].contents.brand.type, "image");
  assert.match(layer.slides[0].contents.brand.url, new RegExp(`^/media/${logo.id}\\.png\\?ov=${o.outKey}$`));
  assert.equal(layer.state.enabled, true);
  const text = JSON.stringify(body);
  for (const secret of [o.ctlKey, o.ownerId, "ownerId", "ctlKey"]) assert.ok(!text.includes(secret), `the page's data must not contain ${secret}`);
});

test("the two links are not interchangeable and a wrong link finds nothing", async () => {
  const o = await create(root);
  assert.equal((await get(`/o/${o.outKey}/state`)).status, 200);
  assert.equal((await get(`/c/${o.ctlKey}/state`)).status, 200);
  assert.equal((await get(`/o/${o.ctlKey}/state`)).status, 404, "the control link is not an output link");
  assert.equal((await get(`/c/${o.outKey}/state`)).status, 404, "the output link cannot be used to control");
  assert.equal((await post(`/c/${o.outKey}/cmd`, { cmd: "toggle", layerId: "logo" })).status, 404);
  assert.equal((await get(`/o/${o.outKey}x/state`)).status, 404);
  assert.equal((await get(`/o/short/state`)).status, 404);
  assert.equal((await get(`/o/${"a".repeat(30)}/state`)).status, 404);
});

test("the control link needs no account: it operates the overlay, and the output reads the change", async () => {
  const o = await create(root);
  assert.equal((await post(`/c/${o.ctlKey}/cmd`, { cmd: "toggle", layerId: "logo", enabled: false })).status, 200);
  assert.equal((await getJson(`/o/${o.outKey}/state`)).body.layers[0].state.enabled, false);
  assert.equal((await getJson(`/c/${o.ctlKey}/state`)).body.layers[0].enabled, false);
  assert.equal((await post(`/c/${o.ctlKey}/cmd`, { cmd: "toggle", layerId: "nope" })).status, 400);
  assert.equal((await post(`/c/${o.ctlKey}/cmd`, { cmd: "explode" })).status, 400);
});

test("media is served by the link, and only what THAT overlay uses", async () => {
  const used = await upload(root, "used.png");
  const unused = await upload(root, "unused.png");
  const o = await create(root, overlayBody({ layers: [logoLayer({ zones: [zone("brand", "image", { content: { type: "media", mediaId: used.id } })] })] }));
  const other = await create(root, overlayBody({ name: "Otro" }));
  assert.equal((await get(`/media/${used.id}.png?ov=${o.outKey}`)).status, 200);
  assert.equal((await get(`/media/${used.id}.png?ov=${o.ctlKey}`)).status, 200, "the control page may show thumbnails");
  assert.equal((await get(`/media/${unused.id}.png?ov=${o.outKey}`)).status, 404, "a file of the library the overlay does not use");
  assert.equal((await get(`/media/${used.id}.png?ov=${other.outKey}`)).status, 404, "another overlay's link");
  assert.equal((await get(`/media/${used.id}.png?ov=wrong-wrong-wrong-wrong-wrong`)).status, 404);
  assert.equal((await get(`/media/${used.id}.png`)).status, 401, "without a link it still needs a token");
  const res = await get(`/media/${used.id}.png?ov=${o.outKey}`);
  assert.equal(res.headers.get("referrer-policy"), "no-referrer", "the link must not leak in a Referer");
  assert.match(res.headers.get("cache-control"), /private/);
  assert.notEqual(res.headers.get("access-control-allow-origin"), null);
  // Take the file out of the overlay: the same link no longer gets it.
  await api(root, `overlays/${o.id}`, "PUT", overlayBody({ layers: [logoLayer()] }));
  assert.equal((await get(`/media/${used.id}.png?ov=${o.outKey}`)).status, 404);
});

test("the sponsor's logos reach the overlay through the sponsor", async () => {
  const logo = await upload(root, "logo.png");
  const sponsor = (await api(root, "sponsors", "POST", { name: "ACME", logoMediaIds: [logo.id] })).body;
  const o = await create(root, overlayBody({ layers: [logoLayer({ zones: [zone("brand", "image", { content: { type: "sponsor", sponsorId: sponsor.id } })] })] }));
  assert.equal((await get(`/media/${logo.id}.png?ov=${o.outKey}`)).status, 200);
});

test("the live channel: a control socket changes the state and the output socket is told at once", async () => {
  const o = await create(root);
  const out = connect(o.outKey);
  const ctl = connect(o.ctlKey);
  await Promise.all([out.opened, ctl.opened]);
  const first = await out.next((m) => m.type === "state");
  assert.equal(first.view.layers[0].state.enabled, true);
  assert.ok(typeof first.view.now === "number", "the server's clock, so the page can correct its own");
  ctl.ws.send(JSON.stringify({ type: "cmd", id: 7, cmd: { cmd: "toggle", layerId: "logo", enabled: false } }));
  const ack = await ctl.next((m) => m.type === "ack");
  assert.deepEqual([ack.id, ack.ok], [7, true]);
  const changed = await out.next((m) => m.type === "state" && m.view.layers[0].state.enabled === false);
  assert.ok(changed.view.rev > first.view.rev);
  // The output link is read only.
  out.ws.send(JSON.stringify({ type: "cmd", id: 8, cmd: { cmd: "toggle", layerId: "logo", enabled: true } }));
  const refused = await out.next((m) => m.type === "ack");
  assert.equal(refused.ok, false);
  assert.equal((await getJson(`/o/${o.outKey}/state`)).body.layers[0].state.enabled, false, "and nothing changed");
  // A bad command is answered, not thrown.
  ctl.ws.send(JSON.stringify({ type: "cmd", id: 9, cmd: { cmd: "explode" } }));
  assert.equal((await ctl.next((m) => m.type === "ack" && m.id === 9)).ok, false);
  out.ws.close();
  ctl.ws.close();
});

test("a socket with a wrong link is refused", async () => {
  await create(root);
  const bad = connect("ou_" + "z".repeat(24));
  await assert.rejects(bad.opened, (e) => e.status === 401);
});

test("an edit in the panel reaches the connected pages, and regenerating a link cuts the old one", async () => {
  const o = await create(root);
  const out = connect(o.outKey);
  await out.opened;
  await out.next((m) => m.type === "state");
  const edited = await api(root, `overlays/${o.id}`, "PUT", overlayBody({ name: "Final", layers: [logoLayer({ timing: { mode: "always" } })] }));
  assert.equal(edited.status, 200);
  const told = await out.next((m) => m.type === "state" && m.view.name === "Final");
  assert.equal(told.view.layers[0].timing.mode, "always");
  // New links: the old socket is closed and the old link finds nothing.
  const closed = new Promise((resolve) => out.ws.on("close", (code) => resolve(code)));
  const fresh = (await api(root, `overlays/${o.id}/regenerate`, "POST", { which: "out" })).body;
  assert.equal(await closed, 1008);
  assert.notEqual(fresh.outKey, o.outKey);
  assert.equal(fresh.ctlKey, o.ctlKey, "only the output link was regenerated");
  assert.equal((await get(`/o/${o.outKey}/state`)).status, 404);
  assert.equal((await get(`/o/${fresh.outKey}/state`)).status, 200);
});

test("deleting an overlay closes its pages and its links stop working", async () => {
  const o = await create(root);
  const out = connect(o.outKey);
  await out.opened;
  const closed = new Promise((resolve) => out.ws.on("close", (code) => resolve(code)));
  assert.equal((await api(root, `overlays/${o.id}`, "DELETE")).status, 204);
  assert.equal(await closed, 1008);
  assert.equal((await get(`/o/${o.outKey}/state`)).status, 404);
  assert.equal((await get(`/c/${o.ctlKey}/state`)).status, 404);
});

test("commands are throttled, so a control page that goes wild cannot flood the viewers", async () => {
  const o = await create(root);
  let refused = 0;
  for (let i = 0; i < 40; i++) {
    const r = await post(`/c/${o.ctlKey}/cmd`, { cmd: "toggle", layerId: "logo" });
    if (r.status === 400) refused++;
  }
  assert.ok(refused >= 9, `${refused} refused out of 40`);
});

test("a second user cannot see or touch somebody else's overlay or sponsor", async () => {
  const ana = await newUser("ana");
  const bob = await newUser("bob");
  const logo = await upload(ana.token, "l.png");
  const sponsor = (await api(ana.token, "sponsors", "POST", { name: "Mio", logoMediaIds: [logo.id] })).body;
  const o = await create(ana.token);
  assert.equal(o.canManage, true);
  assert.ok(o.outKey && o.ctlKey, "the owner sees the links");
  // Bob sees none of it.
  assert.deepEqual((await api(bob.token, "overlays")).body, []);
  assert.deepEqual((await api(bob.token, "sponsors")).body, []);
  for (const [method, path, body] of [
    ["GET", `overlays/${o.id}`],
    ["PUT", `overlays/${o.id}`, overlayBody()],
    ["DELETE", `overlays/${o.id}`],
    ["POST", `overlays/${o.id}/regenerate`, {}],
    ["POST", `overlays/${o.id}/duplicate`, {}],
    ["POST", `overlays/${o.id}/control`, { cmd: "toggle", layerId: "logo" }],
    ["GET", `overlays/${o.id}/timeline`],
    ["GET", `sponsors/${sponsor.id}`],
    ["PUT", `sponsors/${sponsor.id}`, { name: "Robado", logoMediaIds: [] }],
    ["DELETE", `sponsors/${sponsor.id}`],
  ]) {
    assert.equal((await api(bob.token, path, method, body)).status, 404, `${method} ${path}`);
  }
  // He cannot use her file or her sponsor in his own overlay.
  const own = await api(bob.token, "overlays", "POST", overlayBody({ layers: [logoLayer({ zones: [zone("brand", "image", { content: { type: "media", mediaId: logo.id } })] })] }));
  assert.equal(own.status, 400);
  const own2 = await api(bob.token, "overlays", "POST", overlayBody({ layers: [logoLayer({ zones: [zone("brand", "image", { content: { type: "sponsor", sponsorId: sponsor.id } })] })] }));
  assert.equal(own2.status, 400);
  assert.equal((await get(`/o/${o.outKey}/state`)).status, 200, "the link itself is the credential, by design");
});

test("a shared overlay: members operate and edit it, but cannot hand it out, delete it or re-share it", async () => {
  const ana = await newUser("ana");
  const bob = await newUser("bob");
  const group = (await api(root, "groups", "POST", { name: "Tienda", memberIds: [ana.id, bob.id] })).body;
  const o = await create(ana.token, overlayBody({ groupIds: [group.id] }));
  const seen = (await api(bob.token, `overlays/${o.id}`)).body;
  assert.equal(seen.canManage, false);
  assert.equal(seen.outKey, undefined, "a member does not get the links");
  assert.equal(seen.ctlKey, undefined);
  assert.equal((await api(bob.token, `overlays/${o.id}/control`, "POST", { cmd: "toggle", layerId: "logo", enabled: false })).status, 200);
  assert.equal((await api(bob.token, `overlays/${o.id}`, "PUT", { ...overlayBody({ name: "Editado por Bob" }), groupIds: [group.id] })).status, 200);
  assert.equal((await api(bob.token, `overlays/${o.id}`, "PUT", overlayBody({ groupIds: [] }))).status, 403, "cannot un-share");
  assert.equal((await api(bob.token, `overlays/${o.id}/regenerate`, "POST", {})).status, 403);
  assert.equal((await api(bob.token, `overlays/${o.id}`, "DELETE")).status, 403);
});

test("deleting a file or a sponsor empties the zones that used it, and the page is told", async () => {
  const logo = await upload(root, "logo.png");
  const sponsor = (await api(root, "sponsors", "POST", { name: "ACME", logoMediaIds: [logo.id] })).body;
  const direct = await upload(root, "banner.png");
  const o = await create(
    root,
    overlayBody({
      layers: [logoLayer({ zones: [zone("a", "image", { content: { type: "sponsor", sponsorId: sponsor.id } }), zone("b", "image", { content: { type: "media", mediaId: direct.id } })] })],
    }),
  );
  const out = connect(o.outKey);
  await out.opened;
  await out.next((m) => m.type === "state");
  assert.equal((await api(root, `media/${direct.id}`, "DELETE")).status, 204);
  const afterFile = await out.next((m) => m.type === "state" && m.view.layers[0].slides[0].contents.b === null);
  assert.ok(afterFile.view.layers[0].slides[0].contents.a, "the sponsor's logo is still there");
  assert.equal((await api(root, `sponsors/${sponsor.id}`, "DELETE")).status, 204);
  await out.next((m) => m.type === "state" && m.view.layers[0].slides[0].contents.a === null);
  const stored = (await api(root, `overlays/${o.id}`)).body;
  assert.equal(stored.layers[0].zones[0].content, null);
  out.ws.close();
});

test("a sponsor keeps its logos only while the files exist and checks they are images", async () => {
  const image = await upload(root, "a.png");
  const video = await upload(root, "v.mp4");
  assert.equal((await api(root, "sponsors", "POST", { name: "X", logoMediaIds: [video.id] })).status, 400, "a logo must be an image");
  assert.equal((await api(root, "sponsors", "POST", { name: "X", logoMediaIds: ["nope"] })).status, 400);
  assert.equal((await api(root, "sponsors", "POST", { name: "", logoMediaIds: [] })).status, 400);
  const s = (await api(root, "sponsors", "POST", { name: "X", logoMediaIds: [image.id], color: "#FF6600" })).body;
  assert.equal(s.color, "#ff6600");
  await api(root, `media/${image.id}`, "DELETE");
  assert.deepEqual((await api(root, `sponsors/${s.id}`)).body.logoMediaIds, []);
});

test("the panel operates an overlay with the same commands, and reads its timeline", async () => {
  const o = await create(root, overlayBody({ layers: [logoLayer({ timing: { mode: "recurring", delayMs: 0, everyMs: 30_000, gapMs: 0 } })] }));
  const shown = await api(root, `overlays/${o.id}/control`, "POST", { cmd: "show", layerId: "logo" });
  assert.equal(shown.status, 200);
  assert.ok(shown.body.live.layers.logo.triggeredAt > 0);
  assert.equal((await api(root, `overlays/${o.id}/control`, "POST", { cmd: "nope" })).status, 400);
  const timeline = (await api(root, `overlays/${o.id}/timeline?minutes=5`)).body;
  const windows = timeline.layers[0].windows;
  assert.ok(windows.length >= 1, "something is on screen in five minutes");
  assert.ok(windows.every((w) => w.end > w.start && w.end <= timeline.to));
});

test("scenes switch layers from the control link", async () => {
  const o = await create(
    root,
    overlayBody({
      layers: [logoLayer(), { ...logoLayer({ id: "break", name: "Espera", format: "sponsor-break", timing: { mode: "manual" }, slides: [slide("b", 0)] }) }],
      scenes: [{ id: "pausa", name: "Pausa", layers: { break: true } }, { id: "normal", name: "Normal", layers: { logo: true } }],
    }),
  );
  assert.equal((await post(`/c/${o.ctlKey}/cmd`, { cmd: "scene", sceneId: "pausa" })).status, 200);
  const control = (await getJson(`/c/${o.ctlKey}/state`)).body;
  assert.equal(control.scene, "pausa");
  const by = Object.fromEntries(control.layers.map((l) => [l.id, l]));
  assert.deepEqual([by.logo.enabled, by.break.enabled, by.break.visible], [false, true, true]);
  assert.deepEqual(control.scenes.map((s) => s.id), ["pausa", "normal"]);
});

test("a text typed on the control link is stored and shown by the output", async () => {
  const o = await create(root, overlayBody({ layers: [logoLayer({ zones: [zone("t", "text", { content: { type: "text", text: "Gracias a:" } })] })] }));
  assert.equal((await post(`/c/${o.ctlKey}/cmd`, { cmd: "text", layerId: "logo", zoneId: "t", text: "Gracias a: ACME" })).status, 200);
  assert.equal((await getJson(`/o/${o.outKey}/state`)).body.layers[0].slides[0].contents.t.text, "Gracias a: ACME");
  assert.equal((await api(root, `overlays/${o.id}`)).body.layers[0].zones[0].content.text, "Gracias a: ACME", "stored, not just in memory");
  const html = "<img src=x onerror=alert(1)>";
  await post(`/c/${o.ctlKey}/cmd`, { cmd: "text", layerId: "logo", zoneId: "t", text: html });
  assert.equal((await getJson(`/o/${o.outKey}/state`)).body.layers[0].slides[0].contents.t.text, html, "kept as text: the page draws it as text, never as markup");
});

test("overlays survive a restart: the links, the layout and the live state", async () => {
  const o = await create(root);
  await post(`/c/${o.ctlKey}/cmd`, { cmd: "toggle", layerId: "logo", enabled: false });
  await app.close();
  await start();
  root = await login("root", "root password");
  const again = (await api(root, "overlays")).body[0];
  assert.equal(again.outKey, o.outKey);
  assert.equal(again.live.layers.logo.enabled, false);
  assert.equal((await get(`/o/${o.outKey}/state`)).status, 200);
});

test("the shared rules file is served to the pages", async () => {
  const res = await get("/o/assets/core.js");
  assert.equal(res.status, 200);
  assert.match(res.text, /OverlayCore/);
  assert.match(res.headers.get("content-type"), /javascript/);
  const anim = await get("/o/assets/anim.js");
  assert.equal(anim.status, 200);
  assert.match(anim.text, /OverlayAnim/);
  assert.equal((await get("/o/assets/secret.js")).status, 404);
  assert.equal((await get("/o/assets/..%2Fapp.js")).status, 404);
});

test("a command sent again with the same id (a lost answer on a bad connection) is applied once", async () => {
  const o = await create(root);
  const state = async () => (await getJson(`/c/${o.ctlKey}/state`)).body.layers[0].enabled;
  assert.equal(await state(), true);
  // `toggle` with no explicit value flips: sending it twice without an id would end where it started.
  assert.equal((await post(`/c/${o.ctlKey}/cmd`, { cmd: "toggle", layerId: "logo", cid: "abc-1" })).status, 200);
  assert.equal(await state(), false);
  assert.equal((await post(`/c/${o.ctlKey}/cmd`, { cmd: "toggle", layerId: "logo", cid: "abc-1" })).status, 200, "the repeat gets the same answer");
  assert.equal(await state(), false, "and changes nothing");
  assert.equal((await post(`/c/${o.ctlKey}/cmd`, { cmd: "toggle", layerId: "logo", cid: "abc-2" })).status, 200);
  assert.equal(await state(), true, "a new id is a new command");
  // Without an id nothing is remembered.
  await post(`/c/${o.ctlKey}/cmd`, { cmd: "toggle", layerId: "logo" });
  await post(`/c/${o.ctlKey}/cmd`, { cmd: "toggle", layerId: "logo" });
  assert.equal(await state(), true);
});

test("two copies of the same command in flight at once still apply once", async () => {
  const o = await create(root);
  const body = { cmd: "toggle", layerId: "logo", cid: "race-1" };
  const [a, b] = await Promise.all([post(`/c/${o.ctlKey}/cmd`, body), post(`/c/${o.ctlKey}/cmd`, body)]);
  assert.deepEqual([a.status, b.status], [200, 200]);
  assert.equal((await getJson(`/c/${o.ctlKey}/state`)).body.layers[0].enabled, false);
});

test("a refused command is not remembered: the same id may succeed later, and ids are per overlay", async () => {
  const o = await create(root);
  const p = await create(root);
  assert.equal((await post(`/c/${o.ctlKey}/cmd`, { cmd: "toggle", layerId: "nope", cid: "x1" })).status, 400);
  assert.equal((await post(`/c/${o.ctlKey}/cmd`, { cmd: "toggle", layerId: "logo", cid: "x1" })).status, 200, "a refusal is not cached");
  assert.equal((await post(`/c/${p.ctlKey}/cmd`, { cmd: "toggle", layerId: "logo", cid: "x1" })).status, 200, "the same id on another overlay is a different command");
  assert.equal((await getJson(`/c/${p.ctlKey}/state`)).body.layers[0].enabled, false);
});

test("a command id over a socket is deduplicated too, and a very long id is ignored as an id", async () => {
  const o = await create(root);
  const ctl = connect(o.ctlKey);
  await ctl.next((m) => m.type === "state");
  const cmd = { cmd: "toggle", layerId: "logo", cid: "ws-1" };
  ctl.ws.send(JSON.stringify({ type: "cmd", id: 1, cmd }));
  ctl.ws.send(JSON.stringify({ type: "cmd", id: 2, cmd }));
  await ctl.next((m) => m.type === "ack" && m.id === 2);
  assert.equal(ctl.messages.filter((m) => m.type === "ack").length, 2);
  assert.ok(ctl.messages.filter((m) => m.type === "ack").every((a) => a.ok));
  assert.equal((await getJson(`/c/${o.ctlKey}/state`)).body.layers[0].enabled, false);
  const long = { cmd: "toggle", layerId: "logo", cid: "z".repeat(65) };
  await post(`/c/${o.ctlKey}/cmd`, long);
  await post(`/c/${o.ctlKey}/cmd`, long);
  assert.equal((await getJson(`/c/${o.ctlKey}/state`)).body.layers[0].enabled, false, "an over-long id is not remembered: both copies applied (off to on to off)");
  ctl.ws.close();
});

test("the compatibility page for the streaming apps is served without a link", async () => {
  const res = await fetch(`${base}/o/assets/check.html`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/html/);
  assert.match(await res.text(), /Prueba de compatibilidad/);
});

// ---------------------------------------------------------------------------------------------------------- trigger links
const triggerBody = () =>
  overlayBody({
    layers: [
      logoLayer(),
      { id: "banner", name: "Banda Inferior", format: "bottom-banner", zones: [zone("t", "text", { content: { type: "text", text: "viejo" } })], slides: [slide("b1", 5000)], timing: { mode: "manual", delayMs: 0, everyMs: 60_000, gapMs: 0 } },
    ],
    scenes: [{ id: "pausa", name: "Pausa", layers: { banner: true } }],
  });
const doReq = async (key, path, method = "GET") => {
  const res = await fetch(`${base}/c/${key}/do/${path}`, { method });
  return { status: res.status, cache: res.headers.get("cache-control"), body: await res.json().catch(() => null) };
};

test("a trigger link fires one command, by id or by name, with GET or POST, and is never cached", async () => {
  const o = await create(root, triggerBody());
  const r = await doReq(o.ctlKey, "layer/logo/toggle");
  assert.equal(r.status, 200);
  assert.equal(r.cache, "no-store");
  assert.equal((await getJson(`/c/${o.ctlKey}/state`)).body.layers[0].enabled, false);
  assert.equal((await doReq(o.ctlKey, "layer/LOGO/toggle", "POST")).status, 200, "a name, ignoring case, and POST too");
  assert.equal((await getJson(`/c/${o.ctlKey}/state`)).body.layers[0].enabled, true);
  assert.equal((await doReq(o.ctlKey, "layer/banda%20inferior/show")).status, 200, "a name with spaces");
  assert.notEqual((await getJson(`/c/${o.ctlKey}/state`)).body.layers[1].state.triggeredAt, null);
  assert.equal((await doReq(o.ctlKey, "layer/banner/hide")).status, 200);
  assert.equal((await getJson(`/c/${o.ctlKey}/state`)).body.layers[1].state.triggeredAt, null);
  assert.equal((await doReq(o.ctlKey, "scene/pausa")).status, 200);
  assert.equal((await getJson(`/c/${o.ctlKey}/state`)).body.scene, "pausa");
  assert.equal((await doReq(o.ctlKey, "layer/logo/reset")).status, 200);
  assert.equal((await doReq(o.ctlKey, "layer/logo/next")).status, 200);
});

test("a trigger link sets a text, with the first text zone by default, and rejects what makes no sense", async () => {
  const o = await create(root, triggerBody());
  const res = await fetch(`${base}/c/${o.ctlKey}/do/layer/banner/text?text=${encodeURIComponent("Gol de Pérez, 23'")}`);
  assert.equal(res.status, 200);
  assert.equal((await getJson(`/c/${o.ctlKey}/state`)).body.layers[1].texts[0].text, "Gol de Pérez, 23'");
  assert.equal((await doReq(o.ctlKey, "layer/banner/text")).status, 400, "no text given");
  assert.equal((await doReq(o.ctlKey, "layer/logo/text?text=x")).status, 400, "a layer with no text zone");
  assert.equal((await doReq(o.ctlKey, "layer/nope/show")).status, 404);
  assert.equal((await doReq(o.ctlKey, "layer/logo/explode")).status, 400);
  assert.equal((await doReq(o.ctlKey, "scene/nada")).status, 404);
  assert.equal((await doReq(o.ctlKey, "logo/show")).status, 400, "the path must say layer or scene");
  assert.equal((await doReq(o.ctlKey, "layer/%E0%A4%A/show")).status, 400, "a broken escape");
});

test("trigger links need the control link: the output link and a wrong link find nothing, HEAD and PUT do nothing", async () => {
  const o = await create(root, triggerBody());
  assert.equal((await doReq(o.outKey, "layer/logo/toggle")).status, 404);
  assert.equal((await doReq(`${o.ctlKey}x`, "layer/logo/toggle")).status, 404);
  assert.equal((await doReq(o.ctlKey, "layer/logo/toggle", "HEAD")).status, 404);
  assert.equal((await doReq(o.ctlKey, "layer/logo/toggle", "PUT")).status, 404);
  assert.equal((await getJson(`/c/${o.ctlKey}/state`)).body.layers[0].enabled, true, "nothing changed");
});

test("a trigger link with a cid is safe to repeat, two layers with one name must be asked by id, and the throttle answers 429", async () => {
  const o = await create(root, overlayBody({ layers: [logoLayer(), logoLayer({ id: "logo2" })] }));
  assert.equal((await doReq(o.ctlKey, "layer/logo/toggle?cid=t1")).status, 200);
  assert.equal((await doReq(o.ctlKey, "layer/logo/toggle?cid=t1")).status, 200);
  assert.equal((await getJson(`/c/${o.ctlKey}/state`)).body.layers[0].enabled, false, "applied once");
  const r = await doReq(o.ctlKey, "layer/Logo/toggle");
  assert.equal(r.status, 400, "both layers are called Logo");
  assert.match(r.body.error, /more than one/);
  let last = 200;
  for (let i = 0; i < 40 && last !== 429; i++) last = (await doReq(o.ctlKey, "layer/logo/reset")).status;
  assert.equal(last, 429, "past the limit the answer is 429");
});

test("a second user's overlay cannot be triggered with another overlay's link", async () => {
  const a = await create(root, triggerBody());
  const b = await create(root, triggerBody());
  await doReq(a.ctlKey, "layer/logo/toggle");
  assert.equal((await getJson(`/c/${b.ctlKey}/state`)).body.layers[0].enabled, true, "B was not touched by A's link");
});

// ---------------------------------------------------------------------------------------------------------- broadcast report
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const reportOf = async (token, id, query = "") => api(token, `overlays/${id}/report${query}`);

test("the report counts the time an output was connected and what was on screen, and survives a restart", async () => {
  const o = await create(root, overlayBody({ layers: [logoLayer({ timing: { mode: "always", delayMs: 0, everyMs: 60_000, gapMs: 0 } })] }));
  const before = Date.now() - 1000;
  const out = connect(o.outKey);
  await out.next((m) => m.type === "state");
  await sleep(900);
  out.ws.close();
  await sleep(300);
  const r = await reportOf(root, o.id, `?from=${before}&to=${Date.now() + 5000}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.connectedMs >= 700 && r.body.connectedMs < 3000, `connected ${r.body.connectedMs} ms`);
  const logo = r.body.layers.find((l) => l.id === "logo");
  assert.ok(logo.ms >= 700 && logo.ms <= r.body.connectedMs + 50, `the always-on layer was on screen about as long as the output was connected (${logo.ms})`);
  assert.equal(logo.showings, 1);
  // Nobody is connected now: the report does not keep counting.
  const later = await reportOf(root, o.id, `?from=${before}&to=${Date.now() + 5000}`);
  assert.ok(Math.abs(later.body.connectedMs - r.body.connectedMs) < 300, "time after the output left is not counted");
  // A restart keeps the history (and an output that was connected when the server stopped is closed).
  const out2 = connect(o.outKey);
  await out2.next((m) => m.type === "state");
  await sleep(300);
  await app.close();
  await start({});
  root = await login("root", "root password");
  const afterRestart = await reportOf(root, o.id, `?from=${before}&to=${Date.now() + 5000}`);
  assert.ok(afterRestart.body.connectedMs >= r.body.connectedMs, "the history survived the restart");
});

test("commands show up in the report: a forced spot counts its own seconds", async () => {
  const spot = { id: "spot", name: "Spot", format: "spot", zones: [zone("v", "box")], slides: [slide("s", 2000)], timing: { mode: "manual", delayMs: 0, everyMs: 60_000, gapMs: 0 } };
  const o = await create(root, overlayBody({ layers: [spot] }));
  const from = Date.now() - 100;
  const out = connect(o.outKey);
  await out.next((m) => m.type === "state");
  assert.equal((await post(`/c/${o.ctlKey}/cmd`, { cmd: "show", layerId: "spot" })).status, 200);
  await sleep(2600);
  out.ws.close();
  await sleep(200);
  const r = await reportOf(root, o.id, `?from=${from}&to=${Date.now() + 1000}`);
  const row = r.body.layers[0];
  assert.ok(row.ms >= 1900 && row.ms <= 2100, `the 2 s spot counts about 2 s, not the time the output stayed (${row.ms})`);
  assert.equal(row.showings, 1);
});

test("the report as CSV, with a sensible range, and nobody else can read it", async () => {
  const ana = await newUser("ana");
  const bob = await newUser("bob");
  const o = await create(ana.token, overlayBody({ name: "Solo de Ana" }));
  const res = await fetch(`${base}/api/admin/overlays/${o.id}/report?format=csv`, { headers: bearer(ana.token) });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/csv/);
  assert.match(res.headers.get("content-disposition"), /attachment/);
  const text = await res.text();
  assert.ok(text.startsWith("overlay,from,to,kind,name,seconds_on_screen,showings"));
  assert.match(text, /Solo de Ana/);
  assert.equal((await reportOf(ana.token, o.id, "?from=10&to=5")).status, 400, "from must be before to");
  assert.equal((await reportOf(ana.token, o.id, `?from=0&to=${400 * 24 * 3600 * 1000}`)).status, 400, "no more than 90 days");
  assert.equal((await reportOf(ana.token, o.id, "?from=abc")).status, 400);
  assert.ok([403, 404].includes((await reportOf(bob.token, o.id)).status), "a user who cannot see the overlay cannot read its report");
  assert.equal((await fetch(`${base}/api/admin/overlays/${o.id}/report`)).status, 401, "and a request with no session cannot either");
});

test("deleting an overlay deletes its history", async () => {
  const o = await create(root);
  const out = connect(o.outKey);
  await out.next((m) => m.type === "state");
  out.ws.close();
  await sleep(300);
  const { readdir } = await import("node:fs/promises");
  const dirOf = join(dir, "overlay-history");
  assert.ok((await readdir(dirOf)).some((f) => f.startsWith(o.id)), "a history file exists");
  assert.equal((await api(root, `overlays/${o.id}`, "DELETE")).status, 204);
  await sleep(300);
  assert.ok(!(await readdir(dirOf)).some((f) => f.startsWith(o.id)), "and it is removed with the overlay");
});

// ---------------------------------------------------------------------------------------------------------- calendar schedule
test("a layer's schedule is stored, validated, and given to the output and control pages (and nowhere else)", async () => {
  const schedule = { from: null, to: null, days: [1, 2], daily: { start: 600, end: 700 }, utcOffsetMin: -180 };
  const o = await create(root, overlayBody({ layers: [logoLayer({ schedule })] }));
  assert.deepEqual(o.layers[0].schedule, { ...schedule, days: [1, 2] });
  assert.deepEqual((await getJson(`/o/${o.outKey}/state`)).body.layers[0].schedule, o.layers[0].schedule);
  assert.deepEqual((await getJson(`/c/${o.ctlKey}/state`)).body.layers[0].schedule, o.layers[0].schedule);
  const bad = await api(root, "overlays", "POST", overlayBody({ layers: [logoLayer({ schedule: { daily: { start: 5, end: 5 } } })] }));
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /schedule\.daily/);
  const none = await create(root);
  assert.equal(none.layers[0].schedule, null);
  assert.equal((await getJson(`/o/${none.outKey}/state`)).body.layers[0].schedule, null);
});

test("a closed calendar keeps a layer off the output's view, an open one lets it show, and the control page can tell which", async () => {
  const closed = { from: null, to: Date.now() - 1000, days: [], daily: null, utcOffsetMin: 0 };
  const o = await create(root, overlayBody({ layers: [logoLayer({ schedule: closed, timing: { mode: "always", delayMs: 0, everyMs: 60_000, gapMs: 0 } })] }));
  const view = (await getJson(`/c/${o.ctlKey}/state`)).body.layers[0];
  assert.equal(view.visible, false, "the server's own view agrees: it is not on air");
  const open = await create(root, overlayBody({ layers: [logoLayer({ schedule: { from: Date.now() - 1000, to: null, days: [], daily: null, utcOffsetMin: 0 }, timing: { mode: "always", delayMs: 0, everyMs: 60_000, gapMs: 0 } })] }));
  assert.equal((await getJson(`/c/${open.ctlKey}/state`)).body.layers[0].visible, true);
  // Show now ignores the calendar.
  assert.equal((await post(`/c/${o.ctlKey}/cmd`, { cmd: "show", layerId: "logo" })).status, 200);
  assert.equal((await getJson(`/c/${o.ctlKey}/state`)).body.layers[0].visible, true);
});

// ---------------------------------------------------------------------------------------------------------- the control's buttons
const twoLayers = () =>
  overlayBody({
    layers: [logoLayer(), { id: "banner", name: "Banner", format: "bottom-banner", zones: [zone("t", "text", { content: { type: "text", text: "viejo" } })], slides: [slide("b1", 5000, { t: { type: "text", text: "Primero" } }), slide("b2", 5000, { t: { type: "text", text: "Segundo" } })], timing: { mode: "manual", delayMs: 0, everyMs: 60_000, gapMs: 0 } }],
    scenes: [{ id: "pausa", name: "Pausa", layers: { banner: true } }],
  });

test("the control link can rename, recolour, hide and reorder buttons; the page gets them in order, and it survives a restart", async () => {
  const o = await create(root, twoLayers());
  const view = async () => (await getJson(`/c/${o.ctlKey}/state`)).body;
  assert.deepEqual((await view()).layers.map((l) => l.id), ["logo", "banner"]);
  assert.equal((await post(`/c/${o.ctlKey}/cmd`, { cmd: "pad", kind: "layer", id: "banner", label: "Gol", color: "red" })).status, 200);
  assert.equal((await post(`/c/${o.ctlKey}/cmd`, { cmd: "pad", kind: "layer", id: "banner", move: -1 })).status, 200);
  assert.equal((await post(`/c/${o.ctlKey}/cmd`, { cmd: "pad", kind: "layer", id: "logo", hidden: true })).status, 200);
  assert.equal((await post(`/c/${o.ctlKey}/cmd`, { cmd: "pad", kind: "scene", id: "pausa", label: "Descanso" })).status, 200);
  const v = await view();
  assert.deepEqual(v.layers.map((l) => l.id), ["banner", "logo"], "the order of the buttons");
  assert.deepEqual(v.layers[0].pad, { label: "Gol", color: "red", hidden: false });
  assert.equal(v.layers[1].pad.hidden, true);
  assert.equal(v.layers[0].name, "Banner", "the real name is still there");
  assert.equal(v.scenes[0].pad.label, "Descanso");
  // The owner sees the same in the panel (and the layers keep their stacking order).
  const stored = (await api(root, `overlays/${o.id}`)).body;
  assert.deepEqual(stored.layers.map((l) => l.id), ["logo", "banner"]);
  assert.deepEqual(stored.controlOrder.layers, ["banner", "logo"]);
  // A restart keeps it.
  await app.close();
  await start({});
  root = await login("root", "root password");
  assert.deepEqual((await view()).layers.map((l) => l.id), ["banner", "logo"]);
  // A save from the designer with the same draft keeps it too, and one without those fields clears it.
  const kept = await api(root, `overlays/${o.id}`, "PUT", { ...stored, layers: stored.layers, scenes: stored.scenes, controlOrder: stored.controlOrder });
  assert.equal(kept.status, 200, JSON.stringify(kept.body));
  assert.equal((await view()).layers[0].pad.label, "Gol");
});

test("the output link cannot change buttons, a refused value is a 400, and only buttons of this overlay can be named", async () => {
  const o = await create(root, twoLayers());
  const other = await create(root, twoLayers());
  assert.equal((await post(`/c/${o.outKey}/cmd`, { cmd: "pad", kind: "layer", id: "logo", label: "X" })).status, 404);
  assert.equal((await post(`/c/${o.ctlKey}/cmd`, { cmd: "pad", kind: "layer", id: "logo", color: "mauve" })).status, 400);
  assert.equal((await post(`/c/${o.ctlKey}/cmd`, { cmd: "pad", kind: "layer", id: "logo", label: "y".repeat(41) })).status, 400);
  assert.equal((await post(`/c/${o.ctlKey}/cmd`, { cmd: "pad", kind: "layer", id: "nope", label: "Z" })).status, 400);
  await post(`/c/${o.ctlKey}/cmd`, { cmd: "pad", kind: "layer", id: "logo", label: "Solo aquí" });
  assert.equal((await getJson(`/c/${other.ctlKey}/state`)).body.layers[0].pad.label, null, "another overlay is not touched");
  // The output page's view carries no labels at all.
  assert.equal(JSON.stringify((await getJson(`/o/${o.outKey}/state`)).body).includes("Solo aquí"), false);
});

test("the control page can choose which element of a layer goes on air, by name, without any access to the library", async () => {
  const o = await create(root, twoLayers());
  const banner = (await getJson(`/c/${o.ctlKey}/state`)).body.layers.find((l) => l.id === "banner");
  assert.deepEqual(banner.slides.map((s) => s.label), ["Primero", "Segundo"], "each element is offered by what it shows");
  assert.equal((await post(`/c/${o.ctlKey}/cmd`, { cmd: "show", layerId: "banner", slide: 1 })).status, 200);
  const now = (await getJson(`/c/${o.ctlKey}/state`)).body.layers.find((l) => l.id === "banner");
  assert.equal(now.visible, true);
  assert.equal(now.slide, 1, "the second element is on air");
});

test("an overlay is copied as a starting point: same design, new links, nothing shared, the original untouched", async () => {
  const ana = await newUser("ana");
  const o = await create(ana.token, overlayBody({ name: "Base", scenes: [{ id: "sc", name: "Escena", layers: { logo: true } }] }));
  await api(ana.token, `overlays/${o.id}/control`, "POST", { cmd: "toggle", layerId: "logo", enabled: false });
  const copy = await api(ana.token, `overlays/${o.id}/duplicate`, "POST", {});
  assert.equal(copy.status, 201, JSON.stringify(copy.body));
  const c = copy.body;
  assert.notEqual(c.id, o.id);
  assert.equal(c.name, "Base (copia)");
  assert.notEqual(c.outKey, o.outKey, "a link of its own");
  assert.notEqual(c.ctlKey, o.ctlKey);
  assert.deepEqual(c.groupIds, [], "not shared with the groups of the original");
  assert.equal(c.ownerId, ana.id);
  assert.deepEqual(c.layers.map((l) => l.id), ["logo"], "the same layers");
  assert.deepEqual(c.scenes.map((x) => x.name), ["Escena"], "and scenes");
  assert.equal(c.live.layers.logo.enabled, true, "a fresh live state: nothing carried over from the original");
  assert.equal(c.droppedContent, 0);
  const original = (await api(ana.token, `overlays/${o.id}`)).body;
  assert.equal(original.name, "Base");
  assert.equal(original.live.layers.logo.enabled, false, "the original keeps its own state");
  assert.equal((await get(`/o/${c.outKey}/state`)).status, 200, "the copy's links work");
  assert.equal((await get(`/o/${o.outKey}/state`)).status, 200, "and the original's still do");
  const named = await api(ana.token, `overlays/${o.id}/duplicate`, "POST", { name: "Segunda parte" });
  assert.equal(named.body.name, "Segunda parte");
  const long = await api(ana.token, `overlays/${o.id}/duplicate`, "POST", { name: "x".repeat(200) });
  assert.equal(long.status, 201, "a long name is cut to what is allowed");
  assert.ok(long.body.name.length <= 80);
  assert.equal((await api(ana.token, "overlays")).body.length, 4);
});

test("a copy keeps only what the copier can see: the owner's private files are dropped, not carried along", async () => {
  const ana = await newUser("ana");
  const bob = await newUser("bob");
  const group = (await api(root, "groups", "POST", { name: "Tienda", memberIds: [ana.id, bob.id] })).body;
  const secret = await upload(ana.token, "privado.png");
  const body = overlayBody({ name: "Con logo", groupIds: [group.id], layers: [logoLayer({ zones: [zone("brand", "image", { content: { type: "media", mediaId: secret.id } }), zone("txt", "text", { content: { type: "text", text: "Hola" } })], slides: [slide("s1", 10_000, { brand: { type: "media", mediaId: secret.id } })] })] });
  const o = await create(ana.token, body);
  const copy = await api(bob.token, `overlays/${o.id}/duplicate`, "POST", {});
  assert.equal(copy.status, 201, JSON.stringify(copy.body));
  const layer = copy.body.layers[0];
  assert.equal(copy.body.ownerId, bob.id, "the copy is Bob's");
  assert.equal(copy.body.droppedContent, 2, "the file in the zone and the one in the element were dropped");
  assert.equal(layer.zones.find((z) => z.id === "brand").content, null);
  assert.deepEqual(layer.slides[0].contents, {});
  assert.equal(layer.zones.find((z) => z.id === "txt").content.text, "Hola", "a text is kept");
  assert.ok(!JSON.stringify(copy.body).includes(secret.id), "no trace of her file in his copy");
  assert.deepEqual(copy.body.groupIds, []);
  assert.ok(copy.body.outKey && copy.body.ctlKey, "he made it, so he sees its links");
  // Her file is still hers: the copy gave him no way to it.
  assert.equal((await fetch(`${base}/media/${secret.id}.png?ov=${copy.body.outKey}`)).status, 404);
  // Whoever can see a file keeps it in the copy.
  await api(ana.token, `media/${secret.id}`, "PUT", { groupIds: [group.id] });
  const second = await api(bob.token, `overlays/${o.id}/duplicate`, "POST", {});
  assert.equal(second.body.droppedContent, 0);
  assert.equal(second.body.layers[0].zones.find((z) => z.id === "brand").content.mediaId, secret.id);
});

test("variables and clocks: set from the control link, shown in both views, kept over a restart, never writable from the output link", async () => {
  const o = await create(root);
  const cmd = (body) => post(`/c/${o.ctlKey}/cmd`, body);
  assert.equal((await cmd({ cmd: "var", name: "local.goles", delta: 1 })).status, 200);
  assert.equal((await cmd({ cmd: "var", name: "local.goles", delta: 1 })).status, 200);
  assert.equal((await cmd({ cmd: "var", name: "local.goles", delta: -5 })).status, 200);
  assert.equal((await getJson(`/o/${o.outKey}/state`)).body.vars["local.goles"], 0, "a score does not go below 0");
  assert.equal((await cmd({ cmd: "var", name: "local.nombre", value: "Tigres" })).status, 200);
  assert.equal((await cmd({ cmd: "clock", name: "reloj", action: "config", dir: -1, limitMs: 90_000 })).status, 200);
  assert.equal((await cmd({ cmd: "clock", name: "reloj", action: "start" })).status, 200);
  const out = (await getJson(`/o/${o.outKey}/state`)).body;
  assert.equal(out.vars["local.nombre"], "Tigres");
  assert.equal(out.clocks.reloj.running, true);
  assert.equal(out.clocks.reloj.baseMs, 90_000, "a countdown starts from its limit");
  assert.deepEqual((await getJson(`/c/${o.ctlKey}/state`)).body.vars, out.vars);

  // bad input
  for (const bad of [
    { cmd: "var", name: "__proto__", value: 1 },
    { cmd: "var", name: "a b", value: 1 },
    { cmd: "var", name: "x", value: { a: 1 } },
    { cmd: "var", name: "x", value: "y".repeat(101) },
    { cmd: "var", name: "x", delta: "1" },
    { cmd: "clock", name: "constructor", action: "start" },
    { cmd: "clock", name: "r2", action: "explode" },
    { cmd: "clock", name: "r2", action: "set", ms: -1 },
  ]) assert.equal((await cmd(bad)).status, 400, JSON.stringify(bad));
  for (let i = 0; i < 45; i++) await cmd({ cmd: "var", name: `v${i}`, value: i });
  assert.equal((await getJson(`/o/${o.outKey}/state`)).body.vars.v39, undefined, "at most 40 variables");

  // the output link cannot write
  assert.equal((await post(`/c/${o.outKey}/cmd`, { cmd: "var", name: "local.goles", delta: 1 })).status, 404);

  await app.close();
  await start();
  root = await login("root", "root password");
  const again = (await getJson(`/o/${o.outKey}/state`)).body;
  assert.equal(again.vars["local.nombre"], "Tigres");
  assert.equal(again.clocks.reloj.running, true, "a running clock keeps running across a restart (it is a function of the time)");
});

test("trigger links for scores, clocks and events: a script or a scoreboard device can drive an animation", async () => {
  const o = await create(root);
  const hit = (path, method = "GET") => fetch(`${base}/c/${o.ctlKey}/do/${path}`, { method });
  assert.equal((await hit("var/local.goles?delta=1")).status, 200);
  assert.equal((await hit("var/local.goles?delta=2", "POST")).status, 200);
  assert.equal((await hit("var/aviso?value=FALTA")).status, 200);
  assert.equal((await hit("var/ronda?value=7")).status, 200);
  assert.equal((await hit("clock/reloj/start")).status, 200);
  assert.equal((await hit("clock/tiro/start?down=24")).status, 200);
  assert.equal((await hit("clock/reloj/set?seconds=600")).status, 200);
  assert.equal((await hit("event/gol")).status, 200);
  const state = (await getJson(`/o/${o.outKey}/state`)).body;
  assert.equal(state.vars["local.goles"], 3);
  assert.equal(state.vars.aviso, "FALTA");
  assert.equal(state.vars.ronda, 7, "a number in the link is a number");
  assert.equal(state.clocks.tiro.dir, -1);
  assert.equal(state.clocks.tiro.limitMs, 24000);
  assert.equal(state.clocks.reloj.baseMs, 600000);
  assert.equal(state.events.gol.n, 1);
  for (const bad of ["var/x", "var/x?delta=1&value=2", "var/x?delta=abc", "var/__proto__?delta=1", "var/a b?delta=1", "clock/reloj/explode", "clock/reloj/set", "event/__proto__", "nada/x"]) {
    assert.equal((await hit(bad)).status, 400, bad);
  }
  // only the control link: the output link finds nothing
  assert.equal((await fetch(`${base}/c/${o.outKey}/do/var/x?delta=1`)).status, 404);
});
