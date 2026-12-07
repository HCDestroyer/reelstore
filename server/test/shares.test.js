import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.js";

const STATIC = "static-admin-token";
let dir, app, base;

const bearer = (token) => ({ Authorization: `Bearer ${token}` });
const api = async (token, path, method = "GET", body) => {
  const res = await fetch(`${base}/api/admin/${path}`, { method, headers: { ...(token ? bearer(token) : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: res.status === 204 ? null : await res.json().catch(() => null) };
};
const login = async (username, password) => (await (await fetch(`${base}/api/admin/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password }) })).json());
const upload = async (token, name, bytes) => (await fetch(`${base}/api/admin/media?name=${name}`, { method: "PUT", headers: bearer(token), body: bytes })).json();
const BYTES = Buffer.from("0123456789".repeat(100));
let root;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "reelstore-shares-"));
  app = await createApp({ dataDir: dir, adminToken: STATIC, adminUser: "root", adminPassword: "root password", playerToken: "player" });
  base = `http://127.0.0.1:${(await app.listen(0, "127.0.0.1")).port}`;
  root = (await login("root", "root password")).token;
});
afterEach(async () => {
  mock.timers.reset();
  mock.restoreAll();
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

async function newUser(username) {
  const created = await api(root, "users", "POST", { username, name: username, role: "user", password: `password-${username}` });
  assert.equal(created.status, 201);
  return (await login(username, `password-${username}`)).token;
}

test("a file shared with a link opens without an account: a page, the file with Range, and a download", async () => {
  const file = await upload(root, "foto.png", BYTES);
  const made = await api(root, `media/${file.id}/share`, "POST", {});
  assert.equal(made.status, 200);
  const key = made.body.share.key;
  assert.match(key, /^sh_[\w-]{20,}$/);
  assert.equal(made.body.share.expiresAt, null);

  const page = await fetch(`${base}/s/${key}`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type"), /text\/html/);
  assert.equal(page.headers.get("referrer-policy"), "no-referrer");
  assert.match(page.headers.get("x-robots-tag"), /noindex/);
  assert.match(page.headers.get("content-security-policy"), /default-src 'none'/);
  const html = await page.text();
  assert.match(html, /foto/);
  assert.match(html, new RegExp(`/s/${key}/file\\?download=1`));

  const whole = await fetch(`${base}/s/${key}/file`);
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get("content-type"), "image/png");
  assert.ok(Buffer.from(await whole.arrayBuffer()).equals(BYTES));
  const part = await fetch(`${base}/s/${key}/file`, { headers: { Range: "bytes=10-19" } });
  assert.equal(part.status, 206);
  assert.equal(await part.text(), "0123456789");
  const down = await fetch(`${base}/s/${key}/file?download=1`);
  assert.match(down.headers.get("content-disposition"), /^attachment; filename\*=UTF-8''foto\.png$/);
});

test("a wrong, taken-away or other file's link finds nothing, and the file itself stays private", async () => {
  const a = await upload(root, "a.png", BYTES);
  const b = await upload(root, "b.png", BYTES);
  const key = (await api(root, `media/${a.id}/share`, "POST", {})).body.share.key;
  assert.equal((await fetch(`${base}/s/sh_nope`)).status, 404);
  assert.equal((await fetch(`${base}/s/${key}x`)).status, 404);
  assert.equal((await fetch(`${base}/s/${key}/file/extra`)).status, 404);
  assert.equal((await fetch(`${base}/media/${b.id}.png`)).status, 401, "sharing a was not sharing b");
  assert.equal((await fetch(`${base}/media/${a.id}.png`)).status, 401, "and the library address still needs a token");
  assert.equal((await fetch(`${base}/s/${key}`, { method: "POST" })).status, 404, "only GET and HEAD");
  const gone = await api(root, `media/${a.id}/share`, "DELETE");
  assert.equal(gone.status, 200);
  assert.equal(gone.body.share, null);
  assert.equal((await fetch(`${base}/s/${key}`)).status, 404, "taking the link away stops it at once");
  assert.equal((await fetch(`${base}/s/${key}/file`)).status, 404);
});

test("a new link replaces the old one", async () => {
  const f = await upload(root, "x.png", BYTES);
  const first = (await api(root, `media/${f.id}/share`, "POST", {})).body.share.key;
  const second = (await api(root, `media/${f.id}/share`, "POST", {})).body.share.key;
  assert.notEqual(first, second);
  assert.equal((await fetch(`${base}/s/${first}`)).status, 404);
  assert.equal((await fetch(`${base}/s/${second}`)).status, 200);
});

test("a link can expire: it works before and finds nothing after", async () => {
  const f = await upload(root, "x.png", BYTES);
  const made = await api(root, `media/${f.id}/share`, "POST", { expiresInMinutes: 60 });
  assert.equal(made.status, 200);
  assert.ok(Date.parse(made.body.share.expiresAt) > Date.now());
  const key = made.body.share.key;
  assert.equal((await fetch(`${base}/s/${key}`)).status, 200);
  const real = Date.now();
  mock.method(Date, "now", () => real + 61 * 60_000);
  assert.equal((await fetch(`${base}/s/${key}`)).status, 404, "expired");
  assert.equal((await fetch(`${base}/s/${key}/file`)).status, 404);
});

test("the expiry is validated, and an anonymous caller cannot make a link", async () => {
  const f = await upload(root, "x.png", BYTES);
  for (const bad of [0, -5, 1.5, 43_201, "7d"]) assert.equal((await api(root, `media/${f.id}/share`, "POST", { expiresInMinutes: bad })).status, 400, String(bad));
  assert.equal((await api("", `media/${f.id}/share`, "POST", {})).status, 401);
  assert.equal((await api("", `media/${f.id}/share`, "DELETE")).status, 401);
});

test("only whoever manages a file makes the link or sees it: a second user cannot, even when the file is shared with them", async () => {
  const f = await upload(root, "privado.png", BYTES);
  const other = await newUser("ana");
  assert.equal((await api(other, `media/${f.id}/share`, "POST", {})).status, 404, "she cannot even see the file");
  assert.equal((await api(other, `media/${f.id}/share`, "DELETE")).status, 404);

  // Shared with her through a group: she can see it, still cannot manage it, and the link (once the owner made one) is not in what she is sent.
  const group = (await api(root, "groups", "POST", { name: "equipo" })).body;
  const members = await api(root, `groups/${group.id}`, "PUT", { name: "equipo", memberIds: [(await api(root, "users")).body.find((u) => u.username === "ana").id] });
  assert.equal(members.status, 200, JSON.stringify(members.body));
  await api(root, `media/${f.id}`, "PUT", { groupIds: [group.id] });
  const key = (await api(root, `media/${f.id}/share`, "POST", {})).body.share.key;
  const seen = (await api(other, "media")).body.find((m) => m.id === f.id);
  assert.ok(seen, "she sees the shared file");
  assert.equal(seen.canManage, false);
  assert.equal(seen.share, null, "and the link is not shown to her");
  assert.ok(!JSON.stringify(await api(other, "media")).includes(key), "the secret is nowhere in her answer");
  assert.equal((await api(other, `media/${f.id}/share`, "POST", {})).status, 403);
  assert.equal((await api(other, `media/${f.id}/share`, "DELETE")).status, 403);
  assert.equal((await fetch(`${base}/s/${key}`)).status, 200, "her failed tries did not touch the owner's link");
});

test("deleting the file takes its link with it, and a name cannot inject markup into the page", async () => {
  const f = await upload(root, "x.png", BYTES);
  await api(root, `media/${f.id}`, "PUT", { name: `<script>alert(1)</script>"&` });
  const key = (await api(root, `media/${f.id}/share`, "POST", {})).body.share.key;
  const html = await (await fetch(`${base}/s/${key}`)).text();
  assert.ok(!html.includes("<script>alert(1)"), "escaped");
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;&quot;&amp;/);
  assert.equal((await api(root, `media/${f.id}`, "DELETE")).status, 204);
  assert.equal((await fetch(`${base}/s/${key}`)).status, 404);
});

test("a video's page has a player, and the link survives a restart", async () => {
  const f = await upload(root, "clip.mp4", BYTES);
  const key = (await api(root, `media/${f.id}/share`, "POST", { expiresInMinutes: 1440 })).body.share.key;
  assert.match(await (await fetch(`${base}/s/${key}`)).text(), /<video [^>]*controls/);
  await app.close();
  app = await createApp({ dataDir: dir, adminToken: STATIC, adminUser: "root", adminPassword: "root password", playerToken: "player" });
  base = `http://127.0.0.1:${(await app.listen(0, "127.0.0.1")).port}`;
  assert.equal((await fetch(`${base}/s/${key}`)).status, 200, "the link is stored, not just remembered");
});
