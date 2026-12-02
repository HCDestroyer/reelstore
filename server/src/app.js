import { createServer } from "node:http";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { WebSocketServer } from "ws";
import { Db } from "./db.js";
import { buildManifest } from "./manifest.js";
import { classify, extensionOf, ORIENTATIONS, parseCarousel, ValidationError } from "./model.js";

const MAX_JSON_BYTES = 256 * 1024;
const HEARTBEAT_MS = 30_000;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function same(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Creates the content server.
 *
 * @param {object} options
 * @param {string} options.dataDir          where db.json and media/ live
 * @param {string} [options.playerToken]    token the players present; empty means players need no token
 * @param {string} [options.adminToken]     token for /api/admin/*; generated when missing (see `app.adminToken`)
 * @param {number} [options.maxUploadBytes] upload limit, 2 GiB by default
 */
export async function createApp({ dataDir, playerToken = "", adminToken = "", maxUploadBytes = 2 * 1024 ** 3 }) {
  const db = await new Db(dataDir).load();
  const admin = adminToken || randomBytes(18).toString("base64url");

  /** Players connected through WebSocket: socket -> { orientation, version }. */
  const sockets = new Map();

  const isAdmin = (req, url) => {
    const header = req.headers.authorization ?? "";
    return header.startsWith("Bearer ") && same(header.slice(7), admin);
  };

  const isPlayer = (req, url) => {
    if (isAdmin(req, url)) return true;
    if (!playerToken) return true;
    const header = req.headers.authorization ?? "";
    const given = header.startsWith("Bearer ") ? header.slice(7) : (url.searchParams.get("token") ?? "");
    return same(given, playerToken);
  };

  const orientationOf = (url) => {
    const value = url.searchParams.get("orientation") ?? "landscape";
    if (!ORIENTATIONS.includes(value)) throw new HttpError(400, `orientation must be one of ${ORIENTATIONS.join(", ")}`);
    return value;
  };

  /** Tells every connected player whose manifest changed. Called after each mutation. */
  function broadcast() {
    for (const [socket, state] of sockets) {
      const { version } = buildManifest(db, state.orientation);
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
    if (url.pathname !== "/ws" || !isPlayer(req, url)) {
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
      const state = { orientation, version: buildManifest(db, orientation).version, alive: true };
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

    // ---- player API
    if (path === "/api/v1/manifest" && req.method === "GET") {
      if (!isPlayer(req, url)) throw new HttpError(401, "invalid token");
      return sendJson(res, 200, buildManifest(db, orientationOf(url)));
    }
    if (path.startsWith("/media/") && (req.method === "GET" || req.method === "HEAD")) {
      if (!isPlayer(req, url)) throw new HttpError(401, "invalid token");
      return serveMedia(req, res, path.slice("/media/".length));
    }

    // ---- admin API
    if (path.startsWith("/api/admin/")) {
      if (!isAdmin(req, url)) throw new HttpError(401, "invalid admin token");
      return handleAdmin(req, res, url, path.slice("/api/admin/".length));
    }
    throw new HttpError(404, "not found");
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
          db.carousels.splice(index, 1);
          await commit();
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
