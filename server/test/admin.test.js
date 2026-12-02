import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.js";
import { createAuth } from "../src/auth.js";
import { hashPassword } from "../src/passwords.js";

let dir, publicDir, app, base;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "reelstore-admin-"));
  publicDir = join(dir, "public");
  await mkdir(join(publicDir, "admin", "assets"), { recursive: true });
  await writeFile(join(publicDir, "admin", "index.html"), "<!doctype html><title>panel</title>");
  await writeFile(join(publicDir, "admin", "assets", "app-1a2b.js"), "console.log(1)");
  await writeFile(join(dir, "secret.txt"), "top secret");
  app = await createApp({
    dataDir: join(dir, "data"),
    adminToken: "tok",
    adminUser: "boss",
    adminPassword: "s3cret pass",
    playerToken: "player",
    publicDir,
  });
  const { port } = await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${port}`;
});
afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const login = (username, password) =>
  fetch(`${base}/api/admin/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password }) });
const bearer = (token) => ({ Authorization: `Bearer ${token}` });

test("login returns a session that works like the admin token", async () => {
  const res = await login("boss", "s3cret pass");
  assert.equal(res.status, 200);
  const { token, user } = await res.json();
  assert.equal(user.username, "boss");
  assert.equal(user.role, "admin");
  assert.equal(user.passHash, undefined, "the hash never leaves the server");
  assert.equal((await fetch(`${base}/api/admin/media`, { headers: bearer(token) })).status, 200);
  assert.equal((await fetch(`${base}/api/admin/status`, { headers: bearer(token) })).status, 200);
});

test("wrong user or password is refused, without saying which", async () => {
  for (const [u, p] of [["boss", "nope"], ["nobody", "s3cret pass"], ["", ""]]) {
    const res = await login(u, p);
    assert.equal(res.status, 401);
    assert.equal((await res.json()).error, "wrong username or password");
  }
});

test("repeated failures lock that address for a while, even for the right password", async () => {
  for (let i = 0; i < 5; i++) assert.equal((await login("boss", "bad")).status, 401);
  const locked = await login("boss", "s3cret pass");
  assert.equal(locked.status, 429);
  assert.ok(Number(locked.headers.get("retry-after")) >= 1);
});

test("a tampered or malformed session token is rejected", async () => {
  const { token } = await (await login("boss", "s3cret pass")).json();
  const [payload, signature] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ u: "boss", exp: Date.now() + 1e9 })).toString("base64url");
  for (const bad of [`${forged}.${signature}`, `${payload}.AAAA`, payload, `${token}.x`, "garbage", ""]) {
    assert.equal((await fetch(`${base}/api/admin/media`, { headers: bearer(bad) })).status, 401, bad.slice(0, 20));
  }
});

test("sessions expire, survive a restart of the auth module, and end when the password changes or the user goes", async () => {
  let now = 1_000_000;
  const users = [{ id: "u1", username: "u", passHash: await hashPassword("password one"), pwv: 1 }];
  const make = () => createAuth({ dataDir: join(dir, "data"), getUser: (id) => users.find((u) => u.id === id), now: () => now });
  const a = await make();
  const { token } = await a.login("u", "password one", "x", (name) => users.find((u) => u.username === name));
  assert.equal(a.verify(token)?.id, "u1");
  assert.equal((await make()).verify(token)?.id, "u1", "same key from disk");

  users[0].pwv++; // password changed
  assert.equal(a.verify(token), null, "a password change ends the session");
  users[0].pwv--;
  users[0].disabled = true;
  assert.equal(a.verify(token), null, "a disabled user's session ends");
  users[0].disabled = false;
  users.length = 0;
  assert.equal(a.verify(token), null, "a deleted user's session ends");
  users.push({ id: "u1", username: "u", passHash: "x", pwv: 1 });

  now += 13 * 60 * 60 * 1000;
  assert.equal(a.verify(token), null, "expired after 12 h");
});

test("the panel can preview media with the session in the query", async () => {
  const { token } = await (await login("boss", "s3cret pass")).json();
  const up = await fetch(`${base}/api/admin/media?name=a.png`, { method: "PUT", headers: bearer(token), body: Buffer.from("png") });
  const media = await up.json();
  assert.equal((await fetch(`${base}/media/${media.id}.png`)).status, 401);
  assert.equal((await fetch(`${base}/media/${media.id}.png?token=${token}`)).status, 200);
});

test("status reports counts and connected players", async () => {
  const { WebSocket } = await import("ws");
  const ws = new WebSocket(`${base.replace("http", "ws")}/ws?orientation=portrait&token=player`);
  await new Promise((resolve) => ws.on("open", resolve));
  await new Promise((r) => setTimeout(r, 50));
  const status = await (await fetch(`${base}/api/admin/status`, { headers: bearer("tok") })).json();
  assert.deepEqual(status.media, { count: 0, bytes: 0 });
  assert.equal(status.playerToken, "player");
  assert.equal(status.players.length, 1);
  assert.equal(status.players[0].orientation, "portrait");
  ws.close();
});

test("the panel is served at /admin/ and / redirects there", async () => {
  const root = await fetch(`${base}/`, { redirect: "manual" });
  assert.equal(root.status, 302);
  assert.equal(root.headers.get("location"), "/admin/");
  const page = await fetch(`${base}/admin/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type"), /text\/html/);
  assert.equal(page.headers.get("cache-control"), "no-cache");
  assert.match(await page.text(), /panel/);
  const asset = await fetch(`${base}/admin/assets/app-1a2b.js`);
  assert.match(asset.headers.get("content-type"), /javascript/);
  assert.match(asset.headers.get("cache-control"), /immutable/);
});

test("the static route cannot read outside the panel folder", async () => {
  for (const path of ["/admin/../secret.txt", "/admin/%2e%2e/secret.txt", "/admin/..%2f..%2fsecret.txt", "/admin/assets/../../secret.txt"]) {
    const res = await fetch(`${base}${path}`);
    assert.notEqual(res.status, 200, path);
    assert.doesNotMatch(await res.text(), /top secret/);
  }
  assert.equal((await fetch(`${base}/admin/missing.js`)).status, 404);
});

const failLogin = (headers = {}) =>
  fetch(`${base}/api/admin/login`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify({ username: "boss", password: "bad" }) });

async function restart(options) {
  await app.close();
  app = await createApp({ dataDir: join(dir, "data"), adminToken: "tok", adminUser: "boss", adminPassword: "s3cret pass", playerToken: "player", publicDir, ...options });
  const { port } = await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${port}`;
}

test("without trustProxy, X-Forwarded-For is ignored: forging it cannot dodge the login throttle", async () => {
  for (let i = 0; i < 5; i++) await failLogin({ "X-Forwarded-For": `10.0.0.${i}` });
  const res = await failLogin({ "X-Forwarded-For": "10.9.9.9" });
  assert.equal(res.status, 429);
});

test("behind a trusted proxy, failures are counted per real client, not per proxy", async () => {
  await restart({ trustProxy: true });
  for (let i = 0; i < 5; i++) await failLogin({ "X-Forwarded-For": "203.0.113.7" });
  assert.equal((await failLogin({ "X-Forwarded-For": "203.0.113.7" })).status, 429, "the abusive client is locked");
  const other = await login("boss", "s3cret pass"); // direct address, a different "client"
  assert.equal(other.status, 200, "everyone else is unaffected");
  const viaProxy = await fetch(`${base}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "198.51.100.4" },
    body: JSON.stringify({ username: "boss", password: "s3cret pass" }),
  });
  assert.equal(viaProxy.status, 200);
});

test("behind a trusted proxy only the last entry counts, so a client cannot choose its own address", async () => {
  await restart({ trustProxy: true });
  // The client prepends fake addresses; the proxy appends the real one at the end.
  for (let i = 0; i < 5; i++) await failLogin({ "X-Forwarded-For": `10.1.1.${i}, 203.0.113.9` });
  assert.equal((await failLogin({ "X-Forwarded-For": "10.2.2.2, 203.0.113.9" })).status, 429);
});

test("behind a trusted proxy, the status shows the real address of each screen", async () => {
  await restart({ trustProxy: true });
  const { WebSocket } = await import("ws");
  const ws = new WebSocket(`${base.replace("http", "ws")}/ws?orientation=landscape&token=player`, { headers: { "X-Forwarded-For": "192.0.2.50" } });
  await new Promise((resolve) => ws.on("open", resolve));
  await new Promise((r) => setTimeout(r, 50));
  const status = await (await fetch(`${base}/api/admin/status`, { headers: bearer("tok") })).json();
  assert.equal(status.players[0].address, "192.0.2.50");
  ws.close();
});
