import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { WebSocketServer } from "ws";
import { createAuth, LoginError, sameSecret } from "./auth.js";
import { Db } from "./db.js";
import { buildManifest, visibleCarousels } from "./manifest.js";
import { classify, extensionOf, ORIENTATIONS, parseCarousel, parseToken, ValidationError } from "./model.js";

const MAX_JSON_BYTES = 256 * 1024;
const HEARTBEAT_MS = 30_000;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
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
 * @param {string} [options.adminUser]      panel login user name, "admin" by default
 * @param {string} [options.adminPassword]  panel login password; generated when missing (see `app.adminPassword`)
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
  const password = adminPassword || randomBytes(12).toString("base64url");
  const auth = await createAuth({ dataDir, user: adminUser, password });
  const startedAt = Date.now();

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

  /** The admin token (scripts) or a session token from the panel's login. */
  const isAdmin = (req) => {
    const given = bearer(req);
    return given !== "" && (sameSecret(given, admin) || auth.verify(given));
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
    if (isAdmin(req)) return { allowed: null };
    // The panel previews media with <video src>, which cannot send headers, so it passes its session in the query.
    if (auth.verify(url.searchParams.get("token"))) return { allowed: null };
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

  const server = createServer((req, res) => {
    handle(req, res).catch((error) => {
      const status = error instanceof HttpError ? error.status : error instanceof ValidationError ? 400 : 500;
      if (status === 500) console.error(error);
      if (res.headersSent) return res.destroy();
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
      if (!playerAccess(req, url)) throw new HttpError(401, "invalid token");
      return serveMedia(req, res, path.slice("/media/".length));
    }

    // ---- admin API
    if (path === "/api/admin/login" && req.method === "POST") return login(req, res);
    if (path.startsWith("/api/admin/")) {
      if (!isAdmin(req)) throw new HttpError(401, "invalid admin token or session");
      return handleAdmin(req, res, url, path.slice("/api/admin/".length));
    }
    throw new HttpError(404, "not found");
  }

  async function login(req, res) {
    const body = await readJson(req);
    try {
      const session = auth.login(body?.username, body?.password, clientAddress(req));
      return sendJson(res, 200, { ...session, user: adminUser });
    } catch (error) {
      if (!(error instanceof LoginError)) throw error;
      if (error.retryAfterMs) res.setHeader("Retry-After", Math.ceil(error.retryAfterMs / 1000));
      throw new HttpError(error.status, error.message);
    }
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

  async function serveMedia(req, res, file) {
    const id = file.replace(/\.[^.]+$/, "");
    const media = db.media.find((m) => m.id === id);
    // The extension is checked too, so only the exact URL from the manifest works.
    if (!media || file !== `${media.id}${extensionOf(media.filename)}`) throw new HttpError(404, "not found");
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

  async function handleAdmin(req, res, url, route) {
    const [collection, id] = route.split("/");

    if (collection === "status" && req.method === "GET" && !id) {
      return sendJson(res, 200, {
        uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
        media: { count: db.media.length, bytes: db.media.reduce((sum, m) => sum + m.size, 0) },
        carousels: { total: db.carousels.length, active: db.carousels.filter((c) => c.active).length },
        // The admin may need it to set up a screen; the panel shows it behind a reveal button.
        playerToken,
        tokens: db.tokens.length,
        players: [...sockets.values()].map((s) => ({
          orientation: s.orientation,
          address: s.address,
          since: s.since,
          tokenId: s.tokenId,
          tokenName: s.tokenId ? (db.tokens.find((t) => t.id === s.tokenId)?.name ?? null) : null,
        })),
      });
    }

    if (collection === "media") {
      if (req.method === "GET" && !id) return sendJson(res, 200, db.media);
      if (req.method === "PUT" && !id) return uploadMedia(req, res, url);
      if (req.method === "DELETE" && id) {
        const removed = db.removeMedia(id);
        if (!removed) throw new HttpError(404, "media not found");
        await rm(join(db.mediaDir, `${removed.id}${extensionOf(removed.filename)}`), { force: true });
        await commit();
        return void res.writeHead(204).end();
      }
    }

    if (collection === "carousels") {
      const mediaIds = new Set(db.media.map((m) => m.id));
      if (req.method === "GET" && !id) return sendJson(res, 200, db.carousels);
      if (req.method === "POST" && !id) {
        const carousel = { id: Db.newId(), ...parseCarousel(await readJson(req), mediaIds) };
        db.carousels.push(carousel);
        await commit();
        return sendJson(res, 201, carousel);
      }
      if (id) {
        const index = db.carousels.findIndex((c) => c.id === id);
        if (index < 0) throw new HttpError(404, "carousel not found");
        if (req.method === "GET") return sendJson(res, 200, db.carousels[index]);
        if (req.method === "PUT") {
          const carousel = { id, ...parseCarousel(await readJson(req), mediaIds) };
          db.carousels[index] = carousel;
          await commit();
          return sendJson(res, 200, carousel);
        }
        if (req.method === "DELETE") {
          db.removeCarousel(id);
          await commit();
          return void res.writeHead(204).end();
        }
      }
    }
    if (collection === "tokens") {
      const carouselIds = new Set(db.carousels.map((c) => c.id));
      if (req.method === "GET" && !id) return sendJson(res, 200, db.tokens);
      if (req.method === "POST" && !id) {
        const token = { id: Db.newId(), token: Db.newToken(), createdAt: new Date().toISOString(), ...parseToken(await readJson(req), carouselIds) };
        db.tokens.push(token);
        await commit();
        return sendJson(res, 201, token);
      }
      if (id) {
        const index = db.tokens.findIndex((t) => t.id === id);
        if (index < 0) throw new HttpError(404, "token not found");
        if (req.method === "PUT") {
          // The secret itself never changes here; to replace it, delete the token and make another.
          db.tokens[index] = { ...db.tokens[index], ...parseToken(await readJson(req), carouselIds) };
          await commit();
          return sendJson(res, 200, db.tokens[index]);
        }
        if (req.method === "DELETE") {
          db.tokens.splice(index, 1);
          await commit(); // also disconnects the screens that were using it
          return void res.writeHead(204).end();
        }
      }
    }
    throw new HttpError(404, "not found");
  }

  async function uploadMedia(req, res, url) {
    const name = (url.searchParams.get("name") ?? "").split(/[\\/]/).pop().trim();
    const kind = name ? classify(name) : null;
    if (!kind) throw new HttpError(400, "name is required and must end in a supported extension (mp4, webm, mkv, mov, m4v, jpg, png, webp, gif)");
    const declared = Number(req.headers["content-length"] ?? 0);
    if (declared > maxUploadBytes) throw new HttpError(413, "file too large");

    const id = Db.newId();
    const final = join(db.mediaDir, `${id}${extensionOf(name)}`);
    const partial = `${final}.part`;
    const hash = createHash("sha256");
    let size = 0;
    const meter = new Transform({
      transform(chunk, _enc, done) {
        size += chunk.length;
        if (size > maxUploadBytes) return done(new HttpError(413, "file too large"));
        hash.update(chunk);
        done(null, chunk);
      },
    });
    try {
      await pipeline(req, meter, createWriteStream(partial));
      if (size === 0) throw new HttpError(400, "empty body");
      await rename(partial, final);
    } catch (error) {
      await rm(partial, { force: true });
      throw error;
    }
    const entry = { id, filename: name, type: kind.type, size, sha256: hash.digest("hex"), uploadedAt: new Date().toISOString() };
    db.addMedia(entry);
    await commit();
    sendJson(res, 201, entry);
  }

  async function readJson(req) {
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
      total += chunk.length;
      if (total > MAX_JSON_BYTES) throw new HttpError(413, "body too large");
      chunks.push(chunk);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw new HttpError(400, "body is not valid JSON");
    }
  }

  return {
    server,
    db,
    adminToken: admin,
    adminUser,
    adminPassword: password,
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

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data), "Cache-Control": "no-store" });
  res.end(data);
}
