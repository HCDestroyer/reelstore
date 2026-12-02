#!/usr/bin/env node
// Administration from the server's shell, for when nobody can sign in to the panel.
//
//   reelstore-admin status                   counts: files, playlists, screens connected, users
//   reelstore-admin users                    list the panel users
//   reelstore-admin passwd <user> [password] set a user's password (a random one is made and shown if none is given)
//
// It talks to the RUNNING server with the admin token (the database is never edited behind the server's back, which
// would be overwritten the next time the server saves). The installer puts a `reelstore-admin` wrapper in the PATH that
// loads the settings; to run it by hand: REELSTORE_ADMIN_TOKEN=... PORT=8080 node src/cli.js users
import { randomBytes } from "node:crypto";

const base = process.env.REELSTORE_URL ?? `http://127.0.0.1:${process.env.PORT ?? 8080}`;
const token = process.env.REELSTORE_ADMIN_TOKEN;

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}

async function call(path, method = "GET", body) {
  let res;
  try {
    res = await fetch(`${base}/api/admin/${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    fail(`cannot reach the server at ${base}. Is it running? (systemctl status reelstore)`);
  }
  if (res.status === 401) fail("the admin token was refused (REELSTORE_ADMIN_TOKEN)");
  if (!res.ok) fail(`${res.status} ${(await res.json().catch(() => ({}))).error ?? res.statusText}`);
  return res.status === 204 ? null : res.json();
}

const [command, ...args] = process.argv.slice(2);
if (!token) fail("REELSTORE_ADMIN_TOKEN is not set (use the reelstore-admin wrapper installed with the server)");

if (command === "status") {
  const s = await call("status");
  const mb = (s.media.bytes / 1024 / 1024).toFixed(1);
  console.log(`archivos: ${s.media.count} (${mb} MB)`);
  console.log(`playlists: ${s.carousels.active} activas de ${s.carousels.total}`);
  console.log(`usuarios: ${s.users ?? "-"}  ·  tokens de pantalla: ${s.tokens}`);
  const live = s.players;
  console.log(`pantallas conectadas ahora: ${live.length}${live.length ? ` (${live.map((p) => `${p.tokenName ?? "token compartido"} ${p.orientation}`).join(", ")})` : ""}`);
  const streams = await call("streams");
  const caps = await call("streams/capabilities");
  const converting = streams.filter((x) => x.live?.running).length;
  console.log(`transmisiones: ${streams.length}${streams.length ? ` (${converting} convirtiéndose ahora)` : ""}  ·  ffmpeg: ${caps.ffmpeg ? caps.version || "sí" : "no instalado"}`);
} else if (command === "users") {
  for (const u of await call("users")) {
    console.log(`${u.username.padEnd(20)} ${u.role.padEnd(6)} ${u.disabled ? "disabled" : "active  "}  ${u.name}`);
  }
} else if (command === "passwd") {
  const [username, given] = args;
  if (!username) fail("usage: reelstore-admin passwd <user> [new password]");
  const user = (await call("users")).find((u) => u.username.toLowerCase() === username.toLowerCase());
  if (!user) fail(`there is no user "${username}" (reelstore-admin users)`);
  const password = given ?? randomBytes(12).toString("base64url");
  await call(`users/${user.id}/password`, "POST", { password });
  console.log(`Password of "${user.username}" changed; their open sessions were closed.`);
  if (!given) console.log(`New password: ${password}`);
} else {
  console.log("usage: reelstore status | reelstore users | reelstore passwd <user> [new password]");
  process.exit(command ? 1 : 0);
}
