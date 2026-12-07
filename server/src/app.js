import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import { WebSocketServer } from "ws";
import { canViewMedia, canViewStream, makeActor } from "./access.js";
import { createAdmin } from "./admin.js";
import { createAuth, LoginError, sameSecret } from "./auth.js";
import { Db } from "./db.js";
import { HttpError, readJson, sendJson } from "./http.js";
import { createLive, LiveError } from "./live.js";
import { createPairing } from "./pairing.js";
import { appliesTo } from "./priority.js";
import { createPriorityWatcher } from "./priority-watch.js";
import { createProbe } from "./probe.js";
import { buildManifest, visibleCarousels } from "./manifest.js";
import { classify, extensionOf, ORIENTATIONS, ValidationError, viaOf } from "./model.js";
import { hashPassword } from "./passwords.js";
import { createOverlays, newScoreKey } from "./overlays.js";
import { createConverter } from "./media-convert.js";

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
  ".webm": "video/webm",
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
 * @param {string} [options.ffmpegPath]    ffmpeg binary used to convert RTMP/SRT/RTSP/UDP sources to HLS (default: "ffmpeg")
 * @param {number} [options.liveMaxStreams] how many sources may be converted at once (default 4)
 * @param {number} [options.liveIdleSeconds] a converted source stops after this long without viewers (default 30)
 * @param {number} [options.priorityCheckSeconds] how often a priority source is checked for being live (default 15)
 * @param {number} [options.priorityFailuresToDrop] bad checks in a row before a source stops counting as live (default 2)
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
  ffmpegPath = "ffmpeg",
  liveMaxStreams = 4,
  liveIdleSeconds = 30,
  liveSpawn,
  priorityCheckSeconds = 15,
  priorityFailuresToDrop = 2,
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
  // Overlays made before the scorer's link existed get one now (it is the credential of that link, so it must be stored).
  for (const overlay of db.overlays) if (!overlay.scoreKey) overlay.scoreKey = newScoreKey();
  await db.save();
  const auth = await createAuth({ dataDir, getUser: (id) => db.user(id) });
  // Converted live streams live in a work folder that is emptied at every start.
  const live = createLive({ dir: join(dataDir, "live"), ffmpegPath, maxStreams: liveMaxStreams, idleMs: liveIdleSeconds * 1000, ...(liveSpawn ? { spawn: liveSpawn } : {}) });
  await live.reset();
  const probe = createProbe({ live });
  // Which "when live" priority sources are really broadcasting; it only works while screens are connected or asking.
  const priorityWatcher = createPriorityWatcher({
    db,
    live,
    probe,
    intervalMs: priorityCheckSeconds * 1000,
    failuresToDrop: priorityFailuresToDrop,
    hasDemand: () => sockets.size > 0,
    onChange: () => broadcast(),
  });

  /** Players connected through WebSocket: socket -> { orientation, version }. */
  const sockets = new Map();

  /** Overlays: the output and control links, and their live channel. */
  const overlays = createOverlays({ db, save: () => db.save(), historyDir: join(dataDir, "overlay-history") });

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

  /** What the screen says it can show beyond files (`?caps=stream`); older apps send nothing and get files only. */
  const capsOf = (url) => new Set((url.searchParams.get("caps") ?? "").split(",").map((c) => c.trim()).filter(Boolean));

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
    const common = { selected: state.selected, caps: state.caps, tokenId: state.tokenId, isLive: priorityWatcher.isLive };
    if (!state.tokenId) return { allowed: null, ...common };
    const token = db.tokens.find((t) => t.id === state.tokenId);
    return token ? { allowed: allowedOf(token), ...common } : null;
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
    overlays.broadcastChanged();
  }

  const version = await readVersion();
  const pairing = createPairing();
  // Videos a browser cannot show (HEVC, ProRes, 10-bit...) are converted to H.264 when they are uploaded; needs ffmpeg.
  const converter = createConverter({ db, ffmpegPath, commit });
  await converter.recover();
  const adminApi = createAdmin({ pairing, db, auth, commit, overlays, converter, sockets, playerToken, maxUploadBytes, startedAt, version, live, probe, watcher: priorityWatcher });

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
    // The overlay channel: the link in `?key=` is the credential (OBS and the phone apps cannot log in).
    if (url.pathname === "/ws/overlay") {
      const key = url.searchParams.get("key") ?? "";
      if (!overlays.byKey(key)) {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        return socket.destroy();
      }
      return wss.handleUpgrade(req, socket, head, (ws) => {
        if (!overlays.accept(ws, key)) ws.close(1008, "not accepted");
      });
    }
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
      const caps = capsOf(url);
      const state = {
        orientation,
        selected,
        caps,
        tokenId: access.token?.id ?? null,
        version: buildManifest(db, orientation, { allowed: access.allowed, selected, caps, tokenId: access.token?.id ?? null, isLive: priorityWatcher.isLive }).version,
        alive: true,
        address: clientAddress(req),
        since: Date.now(),
      };
      sockets.set(ws, state);
      // A screen just arrived: find out now whether a "when live" priority source is live, instead of at the next round.
      if (caps.has("priority")) priorityWatcher.kick();
      ws.on("pong", () => (state.alive = true));
      ws.on("close", () => sockets.delete(ws));
      ws.on("error", () => sockets.delete(ws));
      ws.send(JSON.stringify({ type: "hello", version: state.version }));
    });
  });

  // Dead connections (a player that lost power) are found with ping/pong, so they do not pile up.
  const heartbeat = setInterval(() => {
    overlays.heartbeat();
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

    // ---- linking a screen with a code (no credentials yet: that is the point)
    if (path === "/api/v1/pair" && req.method === "POST") {
      let body = {};
      try {
        body = await readJson(req);
      } catch {
        body = {};
      }
      const started = pairing.start({ name: body?.name, address: clientAddress(req) });
      if (!started) throw new HttpError(429, "too many screens waiting to be linked");
      return sendJson(res, 201, started);
    }
    if (path.startsWith("/api/v1/pair/") && req.method === "GET") {
      return sendJson(res, 200, pairing.status(decodeURIComponent(path.slice("/api/v1/pair/".length)), bearer(req)));
    }

    // ---- player API
    if (path === "/api/v1/manifest" && req.method === "GET") {
      const access = playerAccess(req, url);
      if (!access) throw new HttpError(401, "invalid token");
      const caps = capsOf(url);
      if (caps.has("priority") && db.streams.some((s) => s.priority?.enabled)) {
        priorityWatcher.markDemand();
        priorityWatcher.kick();
      }
      return sendJson(
        res,
        200,
        buildManifest(db, orientationOf(url), { allowed: access.allowed, selected: selectionOf(url), caps, tokenId: access.token?.id ?? null, isLive: priorityWatcher.isLive }),
      );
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
    // The overlay pages cannot send headers: their media is asked with the link (`?ov=`), and only what THAT overlay uses is served.
    if (path.startsWith("/media/") && (req.method === "GET" || req.method === "HEAD") && url.searchParams.has("ov")) {
      return serveOverlayMedia(req, res, path.slice("/media/".length), url.searchParams.get("ov") ?? "");
    }
    // A file shared with a link (made in the library): no account, only the secret address.
    if (path.startsWith("/s/") && (req.method === "GET" || req.method === "HEAD")) return serveShare(req, res, url, path);
    if (path.startsWith("/o/") || path.startsWith("/c/") || path.startsWith("/m/")) return serveOverlayPublic(req, res, url, path);
    if (path.startsWith("/media/") && (req.method === "GET" || req.method === "HEAD")) {
      const access = playerAccess(req, url);
      if (!access) throw new HttpError(401, "invalid token");
      return serveMedia(req, res, path.slice("/media/".length), access.actor);
    }

    // Live streams converted to HLS by the server (RTMP, SRT, RTSP, UDP...).
    if (path.startsWith("/live/") && (req.method === "GET" || req.method === "HEAD")) {
      const access = playerAccess(req, url);
      if (!access) throw new HttpError(401, "invalid token");
      return serveLive(req, res, url, path, access);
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
  /** The file a share link points at, or null when the link is wrong, taken away or expired (the three look the same from outside). */
  function sharedFile(key) {
    const media = key ? db.media.find((m) => m.share && sameSecret(key, m.share.key)) : undefined;
    if (!media) return null;
    if (media.share.expiresAt && Date.parse(media.share.expiresAt) <= Date.now()) return null;
    return media;
  }

  /** /s/<key>: a small page with the file and a download button; /s/<key>/file[?download=1]: the file itself (with Range, so a video can be scrubbed). */
  async function serveShare(req, res, url, path) {
    const parts = path.split("/"); // ["", "s", key] or ["", "s", key, "file"]: nothing else is an address
    if (parts.length < 3 || parts.length > 4 || (parts.length === 4 && parts[3] !== "file")) throw new HttpError(404, "not found");
    const key = parts[2];
    const rest = parts[3] ?? "";
    const media = sharedFile(decodeURIComponent(key));
    if (!media) throw new HttpError(404, "not found");
    const common = { "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow", "X-Content-Type-Options": "nosniff" };
    if (rest === "file") {
      const download = url.searchParams.get("download") === "1";
      const extra = { ...common };
      if (download) extra["Content-Disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(`${media.name}${extensionOf(media.filename)}`)}`;
      return serveMedia(req, res, `${media.id}${extensionOf(media.filename)}`, null, "private, max-age=300", extra);
    }
    if (rest !== "") throw new HttpError(404, "not found");
    const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    const file = `/s/${encodeURIComponent(media.share.key)}/file`;
    const viewer = media.type === "video" ? `<video src="${file}" controls playsinline preload="metadata"></video>` : `<img src="${file}" alt="${esc(media.name)}">`;
    const expires = media.share.expiresAt ? `<p class="note">Este enlace caduca el ${esc(new Date(media.share.expiresAt).toISOString().replace("T", " ").slice(0, 16))} UTC.</p>` : "";
    const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer"><title>${esc(media.name)}</title>
<style>body{margin:0;min-height:100dvh;background:#0f0f14;color:#f4f3fb;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;display:flex;flex-direction:column;align-items:center;gap:16px;padding:20px;box-sizing:border-box}main{width:100%;max-width:960px;display:flex;flex-direction:column;gap:16px}h1{font-size:20px;margin:0;overflow-wrap:anywhere}video,img{width:100%;max-height:75dvh;object-fit:contain;background:#000;border-radius:14px}a.btn{align-self:flex-start;background:#5b4bf0;color:#fff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:12px}.note{color:#a7a5b8;font-size:13px;margin:0}</style></head>
<body><main><h1>${esc(media.name)}</h1>${viewer}<a class="btn" href="${file}?download=1">Descargar</a>${expires}</main></body></html>`;
    res.writeHead(200, { ...common, "Content-Type": "text/html; charset=utf-8", "Content-Length": Buffer.byteLength(html), "Cache-Control": "private, no-store", "Content-Security-Policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" });
    res.end(req.method === "HEAD" ? undefined : html);
  }

  /** A media file for an overlay page: only if the link is valid and that overlay really uses the file. */
  async function serveOverlayMedia(req, res, file, key) {
    const found = overlays.byKey(key);
    const id = file.replace(/\.[^.]+$/, "");
    if (!found || !overlays.mediaIdsOf(found.overlay).has(id)) throw new HttpError(404, "not found");
    res.setHeader("Referrer-Policy", "no-referrer");
    // Not "immutable" for a whole year as for screens: the link can be regenerated and the file removed from the overlay.
    return serveMedia(req, res, file, null, "private, max-age=3600");
  }

  /** The pages and the small API of the two links: /o/<outKey>[/state] and /c/<ctlKey>[/state | /cmd]. */
  async function serveOverlayPublic(req, res, url, path) {
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const parts = path.split("/").filter(Boolean); // ["o", key, "state"]
    const kind = parts[0];
    // Shared scripts of the pages (the same rules file the server uses).
    if (kind === "o" && parts[1] === "assets" && parts.length === 3 && req.method === "GET") return serveOverlayAsset(res, parts[2]);
    const found = overlays.byKey(decodeURIComponent(parts[1] ?? ""));
    const role = kind === "o" ? "out" : kind === "m" ? "score" : "ctl";
    if (!found || found.role !== role) throw new HttpError(404, "not found");
    const { overlay } = found;
    const rest = parts[2];
    if (!rest && (req.method === "GET" || req.method === "HEAD")) return serveOverlayPage(req, res, role);
    if (rest === "state" && req.method === "GET") {
      res.setHeader("Cache-Control", "no-store");
      return sendJson(res, 200, role === "out" ? overlays.outputView(overlay) : overlays.controlView(overlay, Date.now(), role));
    }
    if (rest === "cmd" && role !== "out" && req.method === "POST") {
      const result = await overlays.command(overlay, await readJson(req), role);
      return sendJson(res, result.ok ? 200 : 400, result);
    }
    if (rest === "do" && role === "ctl" && (req.method === "GET" || req.method === "POST")) {
      // One request, one command: for Stream Deck, phone shortcuts, Companion. Never cached; the link is the credential.
      const segments = parts.slice(3).map((p) => {
        try {
          return decodeURIComponent(p);
        } catch {
          throw new HttpError(400, "bad path");
        }
      });
      const made = overlays.trigger(overlay, segments, new URL(req.url, "http://x").searchParams);
      res.setHeader("Cache-Control", "no-store");
      if (made.error) return sendJson(res, made.error.endsWith("not found") ? 404 : 400, { ok: false, error: made.error });
      const result = await overlays.command(overlay, made.cmd);
      return sendJson(res, result.ok ? 200 : result.error?.startsWith("too many") ? 429 : 400, result);
    }
    throw new HttpError(404, "not found");
  }

  const OVERLAY_ASSETS = { "core.js": ["overlay-core.cjs", "src"], "anim.js": ["overlay-anim.cjs", "src"], "anim-draw.js": ["anim-draw.js", "public"], "output.js": ["output.js", "public"], "control.js": ["control.js", "public"], "panel.js": ["panel.js", "public"], "overlay.css": ["overlay.css", "public"], "tokens.css": ["tokens.css", "public"], "check.html": ["check.html", "public"], "preview.html": ["output.html", "public"], "theme.js": ["theme.js", "public"], "alpha-test.webm": ["alpha-test.webm", "public"], "alpha-test.png": ["alpha-test.png", "public"], "logo-symbol-small.svg": ["logo-symbol-small.svg", "public"], "favicon.svg": ["favicon.svg", "public"] };

  async function serveOverlayAsset(res, name) {
    const entry = OVERLAY_ASSETS[name];
    if (!entry) throw new HttpError(404, "not found");
    const file = entry[1] === "src" ? fileURLToPath(new URL(`./${entry[0]}`, import.meta.url)) : join(publicDir, "overlay", entry[0]);
    const data = await readFile(file).catch(() => {
      throw new HttpError(404, "not found");
    });
    res.writeHead(200, { "Content-Type": STATIC_TYPES[extname(name)] ?? "application/octet-stream", "Content-Length": data.length, "Cache-Control": "no-cache" });
    res.end(data);
  }

  async function serveOverlayPage(req, res, role) {
    const data = await readFile(join(publicDir, "overlay", role === "out" ? "output.html" : "control.html")).catch(() => {
      throw new HttpError(404, "not found");
    });
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Length": data.length,
      "Cache-Control": "no-store",
      // The page may be embedded by any streaming app; it loads only from this server and never runs anything it was handed.
      "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self'; connect-src 'self' ws: wss:; base-uri 'none'; form-action 'none'",
    });
    res.end(req.method === "HEAD" ? undefined : data);
  }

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

  /** Whether this screen/person may watch the stream: through a playlist its token allows, or one the person can see. */
  function streamAllowed(access, stream) {
    // A priority stream is watched by the screens it takes over, whether or not it is in their playlists.
    if (appliesTo(stream, access.token?.id ?? null)) return true;
    if (access.actor) return canViewStream(db, access.actor, stream);
    if (access.allowed === null) return true;
    return db.carousels.some((c) => access.allowed.has(c.id) && c.items.some((i) => i.streamId === stream.id));
  }

  async function serveLive(req, res, url, path, access) {
    const match = /^\/live\/([A-Za-z0-9]+)\/([^/]+)$/.exec(path);
    const stream = match ? db.streams.find((s) => s.id === match[1]) : undefined;
    // Only streams delivered through the server exist here; the rest are opened by the screen itself.
    if (!stream || viaOf(stream) !== "server" || !streamAllowed(access, stream)) throw new HttpError(404, "not found");
    const name = match[2];
    live.touch(stream.id);
    try {
      if (name === "index.m3u8") await live.ensure(stream);
    } catch (error) {
      if (!(error instanceof LiveError)) throw error;
      // The player's own retry reconnects; tell it when to try again.
      if (error.status === 502 || error.status === 503) res.setHeader("Retry-After", "3");
      throw new HttpError(error.status, error.message);
    }
    const file = live.file(stream.id, name);
    if (!file) throw new HttpError(404, "not found");
    let data;
    try {
      data = await readFile(file);
    } catch {
      throw new HttpError(404, "not found");
    }
    if (name === "index.m3u8") {
      // Segment addresses are relative, and a <video> or the HLS library cannot add a header to them: when the screen
      // authenticated with ?token=, the same token is appended to every segment address.
      const token = url.searchParams.get("token");
      const text = token
        ? data.toString("utf8").split("\n").map((line) => (line && !line.startsWith("#") ? `${line}?token=${encodeURIComponent(token)}` : line)).join("\n")
        : data.toString("utf8");
      res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl", "Cache-Control": "no-store", "Content-Length": Buffer.byteLength(text) });
      return void res.end(req.method === "HEAD" ? undefined : text);
    }
    res.writeHead(200, { "Content-Type": "video/mp2t", "Cache-Control": "public, max-age=30", "Content-Length": data.length });
    res.end(req.method === "HEAD" ? undefined : data);
  }

  /** `actor` is set when the caller is a panel user: they may only open files they can see (or that sit in a playlist they see). */
  async function serveMedia(req, res, file, actor, cacheControl = "public, max-age=31536000, immutable", extraHeaders = {}) {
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
      "Cache-Control": cacheControl, // for screens: the file name never changes for the same content
      ...extraHeaders,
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
    live,
    overlays,
    priorityWatcher,
    adminToken: admin,
    adminUser,
    /** The initial password, only when this start created the first administrator; otherwise "". */
    adminPassword: bootstrapPassword,
    bootstrapped: bootstrapPassword !== "",
    listen: (port, host) => new Promise((resolve) => server.listen(port, host, () => resolve(server.address()))),
    close: async () => {
      clearInterval(heartbeat);
      priorityWatcher.close();
      await live.close();
      for (const socket of sockets.keys()) socket.terminate();
      await overlays.shutdown();
      wss.close();
      await new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      });
      await db.save();
    },
  };
}
