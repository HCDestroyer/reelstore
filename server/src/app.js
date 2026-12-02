import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import { WebSocketServer } from "ws";
import { canViewMedia, makeActor } from "./access.js";
import { createAdmin } from "./admin.js";
import { createAuth, LoginError, sameSecret } from "./auth.js";
import { Db } from "./db.js";
import { HttpError, sendJson } from "./http.js";
import { buildManifest, visibleCarousels } from "./manifest.js";
import { classify, extensionOf, ORIENTATIONS, ValidationError } from "./model.js";
import { hashPassword } from "./passwords.js";

const HEARTBEAT_MS = 30_000;

/** The installer's stamp (`VERSION` next to src/): which ref and commit are installed. Absent when run from a checkout. */
async function readVersion() {
    try {
        const v = JSON.parse(await readFile(fileURLToPath(new URL("../VERSION", import.meta.url)), "utf8"));
        return { ref: String(v.ref ?? ""), commit: String(v.commit ?? "").slice(0, 7), installedAt: String(v.installedAt ?? ""), app: String(v.app ?? "") };
    } catch {
        return { ref: "dev", commit: "", installedAt: "", app: "" };
    }
}

const PUBLIC_DIR = fileURLToPath(new URL("../public", import.meta.url));
const STATIC_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

/**
 * Creates the content server.
 *
 * @param {object} options
 * @param {string} options.dataDir          where db.json and media/ live
 * @param {string} [options.playerToken]    token the players present; empty means players need no token
 * @param {string} [options.adminToken]     token for /api/admin/* (scripts); generated when missing (see `app.adminToken`)
 * @param {string} [options.adminUser]      user name of the first administrator, created only when there are no users yet
 * @param {string} [options.adminPassword]  its password (generated when missing, see `app.adminPassword`); once users
 *                                          exist the password lives in the database and this is ignored
 * @param {boolean} [options.trustProxy]    behind ONE reverse proxy (Nginx, NPM): take the client address from X-Forwarded-For
 * @param {string} [options.publicDir]      folder with the built admin panel (served at /admin/)
 * @param {number} [options.maxUploadBytes] upload limit, 2 GiB by default
 */
export async function createApp({
  dataDir,
  playerToken = "",
  adminToken = "",
  adminUser = "admin",
  adminPassword = "",
  trustProxy = false,
  publicDir = PUBLIC_DIR,
  maxUploadBytes = 2 * 1024 ** 3,
}) {
  const db = await new Db(dataDir).load();
  const admin = adminToken || randomBytes(18).toString("base64url");
  const startedAt = Date.now();

  // First start: create the first administrator from the settings. After that the database is the source of truth
  // (passwords are changed in the panel), so a changed REELSTORE_ADMIN_PASSWORD no longer does anything.
  let bootstrapPassword = "";
  if (db.users.length === 0) {
    bootstrapPassword = adminPassword || randomBytes(12).toString("base64url");
    db.users.push({
      id: Db.newId(),
      username: adminUser,
      name: adminUser,
      role: "admin",
      passHash: await hashPassword(bootstrapPassword),
      pwv: 1,
      disabled: false,
      createdAt: new Date().toISOString(),
    });
  }
  // Data written before users existed belonged to "the administrator".
  db.migrate((db.users.find((u) => u.role === "admin") ?? db.users[0]).id);
  await db.save();
  const auth = await createAuth({ dataDir, getUser: (id) => db.user(id) });

  /** Players connected through WebSocket: socket -> { orientation, version }. */
  const sockets = new Map();

  /**
   * Who is really calling. Behind a trusted reverse proxy that is the LAST X-Forwarded-For entry: the proxy appends
   * the address it saw, while anything before it was written by the client and can be forged. Without `trustProxy`
   * the header is ignored, otherwise anyone could dodge the login throttle by inventing addresses.
   */
  const clientAddress = (req) => {
    if (trustProxy) {
      const forwarded = String(req.headers["x-forwarded-for"] ?? "").split(",").pop()?.trim();
      if (forwarded) return forwarded;
    }
    return req.socket.remoteAddress ?? "";
  };

  const bearer = (req) => {
    const header = req.headers.authorization ?? "";
    return header.startsWith("Bearer ") ? header.slice(7) : "";
  };

  /**
   * The user behind a credential: a panel session, or the static admin token (scripts), which acts as the first active
   * administrator. Null when it is neither.
   */
  const actorFromToken = (given) => {
    if (!given) return null;
    if (sameSecret(given, admin)) {
      const user = db.users.find((u) => u.role === "admin" && !u.disabled);
      return user ? { ...makeActor(db, user), viaToken: true } : null;
    }
    const user = auth.verify(given);
    return user ? makeActor(db, user) : null;
  };

  /** Carousel ids a device token may play: null = all of them. */
  const allowedOf = (token) => (token.carouselIds === null ? null : new Set(token.carouselIds));

  /**
   * What a screen may do: null when its token is not accepted, otherwise `{ allowed, token }`. A device token (made in the
   * panel) limits the screen to the carousels assigned to it; the shared player token, the admin token and a panel
   * session see everything. With no shared token configured the server is open to any screen.
   */
  const playerAccess = (req, url) => {
    const given = bearer(req) || (url.searchParams.get("token") ?? "");
    const device = given ? db.tokens.find((t) => sameSecret(given, t.token)) : undefined;
    if (device) return { allowed: allowedOf(device), token: device };
    // The panel previews media with <video src>, which cannot send headers, so it passes its session in the query.
    const actor = actorFromToken(bearer(req)) ?? actorFromToken(url.searchParams.get("token"));
    if (actor) return { allowed: null, actor };
    if (!playerToken) return { allowed: null };
    return given && sameSecret(given, playerToken) ? { allowed: null } : null;
  };

  /** The carousels a screen asked for (`?carousels=a,b`); null = no preference. Never widens what its token allows. */
  const selectionOf = (url) => {
    const raw = url.searchParams.get("carousels");
    if (!raw) return null;
    return new Set(raw.split(",").map((id) => id.trim()).filter(Boolean));
  };

  const orientationOf = (url) => {
    const value = url.searchParams.get("orientation") ?? "landscape";
    if (!ORIENTATIONS.includes(value)) throw new HttpError(400, `orientation must be one of ${ORIENTATIONS.join(", ")}`);
    return value;
  };

  /** What a connected screen is entitled to now; null when its token was deleted meanwhile. */
  const filterFor = (state) => {
    if (!state.tokenId) return { allowed: null, selected: state.selected };
    const token = db.tokens.find((t) => t.id === state.tokenId);
    return token ? { allowed: allowedOf(token), selected: state.selected } : null;
  };

  /** Tells every connected player whose manifest changed. Called after each mutation. */
  function broadcast() {
    for (const [socket, state] of sockets) {
      const filter = filterFor(state);
      if (!filter) {
        // Its token was deleted: it must not keep receiving updates.
        sockets.delete(socket);
        socket.close(1008, "token revoked");
        continue;
      }
      const { version } = buildManifest(db, state.orientation, filter);
      if (version !== state.version && socket.readyState === socket.OPEN) {
        state.version = version;
        socket.send(JSON.stringify({ type: "update", version }));
      }
    }
  }

  async function commit() {
    await db.save();
    broadcast();
  }

  const version = await readVersion();
  const adminApi = createAdmin({ db, auth, commit, sockets, playerToken, maxUploadBytes, startedAt, version });

  const server = createServer((req, res) => {
    handle(req, res).catch((error) => {
      const status = error instanceof HttpError || error instanceof LoginError ? error.status : error instanceof ValidationError ? 400 : 500;
      if (status === 500) console.error(error);
      if (res.headersSent) return res.destroy();
      if (error instanceof LoginError && error.retryAfterMs) res.setHeader("Retry-After", Math.ceil(error.retryAfterMs / 1000));
      sendJson(res, status, { error: status === 500 ? "internal error" : error.message });
    });
  });

  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://x");
    const access = url.pathname === "/ws" ? playerAccess(req, url) : null;
    if (!access) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      return socket.destroy();
    }
    let orientation;
    try {
      orientation = orientationOf(url);
    } catch {
      socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const selected = selectionOf(url);
      const state = {
        orientation,
        selected,
        tokenId: access.token?.id ?? null,
        version: buildManifest(db, orientation, { allowed: access.allowed, selected }).version,
        alive: true,
        address: clientAddress(req),
        since: Date.now(),
      };
      sockets.set(ws, state);
      ws.on("pong", () => (state.alive = true));
      ws.on("close", () => sockets.delete(ws));
      ws.on("error", () => sockets.delete(ws));
      ws.send(JSON.stringify({ type: "hello", version: state.version }));
    });
  });

  // Dead connections (a player that lost power) are found with ping/pong, so they do not pile up.
  const heartbeat = setInterval(() => {
    for (const [socket, state] of sockets) {
      if (!state.alive) {
        socket.terminate();
        sockets.delete(socket);
        continue;
      }
      state.alive = false;
      socket.ping();
    }
  }, HEARTBEAT_MS);
  heartbeat.unref();

  async function handle(req, res) {
    const url = new URL(req.url ?? "/", "http://x");
    const path = url.pathname;

    // Players run in a WebView whose origin differs from the server's, so CORS is open; auth is by token.
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Range");
    res.setHeader("Access-Control-Allow-Methods", "GET, PUT, POST, DELETE, OPTIONS");
    res.setHeader("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges, ETag");
    if (req.method === "OPTIONS") {
      res.writeHead(204).end();
      return;
    }

    if (path === "/health") return sendJson(res, 200, { ok: true });
    if (path === "/") return void res.writeHead(302, { Location: "/admin/" }).end();
    if (path === "/admin") return void res.writeHead(302, { Location: "/admin/" }).end();
    if (path.startsWith("/admin/") && (req.method === "GET" || req.method === "HEAD")) return servePanel(req, res, path);

    // ---- player API
    if (path === "/api/v1/manifest" && req.method === "GET") {
      const access = playerAccess(req, url);
      if (!access) throw new HttpError(401, "invalid token");
      return sendJson(res, 200, buildManifest(db, orientationOf(url), { allowed: access.allowed, selected: selectionOf(url) }));
    }
    // The playlists this screen could choose from (its own token's, or all for a shared token), for the app's settings.
    if (path === "/api/v1/carousels" && req.method === "GET") {
      const access = playerAccess(req, url);
      if (!access) throw new HttpError(401, "invalid token");
      const list = visibleCarousels(db, orientationOf(url), access.allowed).map((c) => ({
        id: c.id,
        name: c.name,
        orientation: c.orientation,
        items: c.items.length,
      }));
      return sendJson(res, 200, list);
    }
    if (path.startsWith("/media/") && (req.method === "GET" || req.method === "HEAD")) {
      const access = playerAccess(req, url);
      if (!access) throw new HttpError(401, "invalid token");
      return serveMedia(req, res, path.slice("/media/".length), access.actor);
    }

    // ---- admin API
    if (path === "/api/admin/login" && req.method === "POST") return adminApi.login(req, res, clientAddress(req));
    if (path.startsWith("/api/admin/")) {
      const actor = actorFromToken(bearer(req));
      if (!actor) throw new HttpError(401, "invalid admin token or session");
      return adminApi.handle(req, res, url, path.slice("/api/admin/".length), actor);
    }
    throw new HttpError(404, "not found");
  }

  /** The built admin panel: static files, HTML never cached, hashed assets cached for a year. */
  async function servePanel(req, res, path) {
    const relative = path === "/admin/" ? "index.html" : path.slice("/admin/".length);
    const root = resolve(publicDir, "admin");
    const file = resolve(root, relative);
    if (file !== root && !file.startsWith(root + sep)) throw new HttpError(404, "not found");
    let data;
    try {
      data = await readFile(file);
    } catch {
      throw new HttpError(404, "not found");
    }
    const type = STATIC_TYPES[extname(file)] ?? "application/octet-stream";
    res.writeHead(200, {
      "Content-Type": type,
      "Content-Length": data.length,
      "Cache-Control": relative.startsWith("assets/") ? "public, max-age=31536000, immutable" : "no-cache",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    });
    res.end(req.method === "HEAD" ? undefined : data);
  }

  /** `actor` is set when the caller is a panel user: they may only open files they can see (or that sit in a playlist they see). */
  async function serveMedia(req, res, file, actor) {
    const id = file.replace(/\.[^.]+$/, "");
    const media = db.media.find((m) => m.id === id);
    // The extension is checked too, so only the exact URL from the manifest works.
    if (!media || file !== `${media.id}${extensionOf(media.filename)}`) throw new HttpError(404, "not found");
    if (actor && !canViewMedia(db, actor, media)) throw new HttpError(404, "not found");
    const path = join(db.mediaDir, file);
    const { size } = await stat(path).catch(() => {
      throw new HttpError(404, "file missing");
    });
    const etag = `"${media.sha256}"`;
    const headers = {
      "Content-Type": classify(media.filename)?.mime ?? "application/octet-stream",
      "Accept-Ranges": "bytes",
      ETag: etag,
      "Cache-Control": "public, max-age=31536000, immutable", // the file name never changes for the same content
    };
    if (req.headers["if-none-match"] === etag) return void res.writeHead(304, headers).end();

    let start = 0;
    let end = size - 1;
    let status = 200;
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
    if (range) {
      const [, a, b] = range;
      if (a === "" && b !== "") start = Math.max(0, size - Number(b));
      else {
        start = Number(a);
        if (b !== "") end = Math.min(end, Number(b));
      }
      if (start > end || start >= size) {
        res.writeHead(416, { "Content-Range": `bytes */${size}` }).end();
        return;
      }
      status = 206;
      headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
    }
    headers["Content-Length"] = end - start + 1;
    res.writeHead(status, headers);
    if (req.method === "HEAD") return void res.end();
    await pipeline(createReadStream(path, { start, end }), res).catch(() => {});
  }

  return {
    server,
    db,
    adminToken: admin,
    adminUser,
    /** The initial password, only when this start created the first administrator; otherwise "". */
    adminPassword: bootstrapPassword,
    bootstrapped: bootstrapPassword !== "",
    listen: (port, host) => new Promise((resolve) => server.listen(port, host, () => resolve(server.address()))),
    close: async () => {
      clearInterval(heartbeat);
      for (const socket of sockets.keys()) socket.terminate();
      wss.close();
      await new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      });
      await db.save();
    },
  };
}
