// Shared vocabulary of the server. The player (app/src/core/types.ts) mirrors these values.

export const ORIENTATIONS = ["portrait", "landscape"];
/** What a carousel may target: one orientation, or any player. */
export const CAROUSEL_ORIENTATIONS = [...ORIENTATIONS, "any"];
export const TRANSITIONS = ["none", "fade", "slide-left", "slide-up", "zoom"];

export const DEFAULT_TRANSITION = { type: "fade", durationMs: 600 };
export const MAX_TRANSITION_MS = 5000;
export const MAX_IMAGE_MS = 10 * 60 * 1000;

const EXT_TYPES = {
  ".mp4": ["video", "video/mp4"],
  ".webm": ["video", "video/webm"],
  ".mkv": ["video", "video/x-matroska"],
  ".mov": ["video", "video/quicktime"],
  ".m4v": ["video", "video/mp4"],
  ".jpg": ["image", "image/jpeg"],
  ".jpeg": ["image", "image/jpeg"],
  ".png": ["image", "image/png"],
  ".webp": ["image", "image/webp"],
  ".gif": ["image", "image/gif"],
};

/** Returns { type, mime } for a file name, or null when the extension is not supported. */
export function classify(filename) {
  const dot = filename.lastIndexOf(".");
  if (dot < 0) return null;
  const hit = EXT_TYPES[filename.slice(dot).toLowerCase()];
  return hit ? { type: hit[0], mime: hit[1] } : null;
}

export function extensionOf(filename) {
  return filename.slice(filename.lastIndexOf(".")).toLowerCase();
}

/** Throws a `ValidationError` unless `value` is a valid transition ({ type, durationMs }). */
export function parseTransition(value, label = "transition") {
  if (typeof value !== "object" || value === null) throw new ValidationError(`${label} must be an object`);
  if (!TRANSITIONS.includes(value.type)) throw new ValidationError(`${label}.type must be one of ${TRANSITIONS.join(", ")}`);
  const ms = value.type === "none" ? 0 : value.durationMs;
  if (!Number.isInteger(ms) || ms < 0 || ms > MAX_TRANSITION_MS) {
    throw new ValidationError(`${label}.durationMs must be an integer between 0 and ${MAX_TRANSITION_MS}`);
  }
  return { type: value.type, durationMs: ms };
}

export class ValidationError extends Error {}

/**
 * Where a live source can come from. Only these schemes are ever handed to ffmpeg: `file:`, `concat:`, `pipe:`, `subfile:`,
 * `data:`... would let a stream address read files of the server.
 */
export const STREAM_SCHEMES = {
  "http:": "http",
  "https:": "http",
  "rtmp:": "rtmp",
  "rtmps:": "rtmp",
  "rtsp:": "rtsp",
  "rtsps:": "rtsp",
  "srt:": "srt",
  "udp:": "udp",
};
export const STREAM_MODES = ["auto", "direct", "server"];

/**
 * Priority: a stream the server designates to take over the screen. `mode`: `live` (only while the source is really
 * broadcasting, checked by the server) or `always`. `interrupt`: `now` (cut the current item) or `after-item` (wait for it
 * to end). `rank` 1-9 decides between several (higher wins). `target`: every screen, or only the screens of the listed tokens.
 */
export const PRIORITY_MODES = ["live", "always"];
export const PRIORITY_INTERRUPTS = ["now", "after-item"];
export const PRIORITY_TARGETS = ["all", "tokens"];
export const DEFAULT_PRIORITY = Object.freeze({ enabled: false, mode: "live", interrupt: "now", rank: 5, target: "all", tokenIds: [] });

/** `tokenIds` is the set of screen tokens that exist. */
export function parsePriority(raw, tokenIds = new Set()) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new ValidationError("priority must be an object");
  const merged = { ...DEFAULT_PRIORITY, ...raw };
  if (typeof merged.enabled !== "boolean") throw new ValidationError("priority.enabled must be true or false");
  if (!PRIORITY_MODES.includes(merged.mode)) throw new ValidationError(`priority.mode must be one of ${PRIORITY_MODES.join(", ")}`);
  if (!PRIORITY_INTERRUPTS.includes(merged.interrupt)) throw new ValidationError(`priority.interrupt must be one of ${PRIORITY_INTERRUPTS.join(", ")}`);
  if (!Number.isInteger(merged.rank) || merged.rank < 1 || merged.rank > 9) throw new ValidationError("priority.rank must be a whole number from 1 to 9");
  if (!PRIORITY_TARGETS.includes(merged.target)) throw new ValidationError(`priority.target must be one of ${PRIORITY_TARGETS.join(", ")}`);
  if (!Array.isArray(merged.tokenIds)) throw new ValidationError("priority.tokenIds must be an array");
  merged.tokenIds.forEach((id, i) => {
    if (typeof id !== "string" || !tokenIds.has(id)) throw new ValidationError(`priority.tokenIds[${i}] does not match any screen token`);
  });
  return { enabled: merged.enabled, mode: merged.mode, interrupt: merged.interrupt, rank: merged.rank, target: merged.target, tokenIds: [...new Set(merged.tokenIds)] };
}

/** hls | http | rtmp | rtsp | srt | udp, from the URL; null when it is not a usable stream address. */
export function streamProtocol(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const kind = STREAM_SCHEMES[parsed.protocol];
  if (!kind) return null;
  return kind === "http" && /\.m3u8$/i.test(parsed.pathname) ? "hls" : kind;
}

/**
 * How a screen gets the stream: `direct` (the screen opens the source itself: HLS or a plain video URL) or `server`
 * (this server converts it to HLS with ffmpeg). RTMP, SRT, RTSP and UDP cannot be played by a screen, so they are always `server`.
 */
export function viaOf(stream) {
  const protocol = streamProtocol(stream.url);
  if (stream.mode === "server") return "server";
  if (stream.mode === "direct") return "direct";
  return protocol === "hls" || protocol === "http" ? "direct" : "server";
}

/** The address with any password hidden, for people who may use a stream but not manage it. */
export function maskUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.password) parsed.password = "••••";
    if (parsed.username) parsed.username = "••••";
    return parsed.toString();
  } catch {
    return url;
  }
}

/** Body of "create/edit stream": name, address, how it is delivered, and whether to re-encode it. */
export function parseStream(body, tokenIds = new Set()) {
  if (typeof body !== "object" || body === null) throw new ValidationError("body must be an object");
  const name = text(body.name, "name", { max: 80 });
  const url = typeof body.url === "string" ? body.url.trim() : "";
  if (!url) throw new ValidationError("url is required");
  if (url.length > 2000 || /[\s\u0000-\u001f]/.test(url)) throw new ValidationError("url is not valid");
  const protocol = streamProtocol(url);
  if (!protocol) throw new ValidationError("url must start with http(s)://, rtmp(s)://, rtsp(s)://, srt:// or udp://");
  if (!new URL(url).hostname) throw new ValidationError("url needs a host");
  const mode = body.mode ?? "auto";
  if (!STREAM_MODES.includes(mode)) throw new ValidationError(`mode must be one of ${STREAM_MODES.join(", ")}`);
  if (mode === "direct" && protocol !== "hls" && protocol !== "http") {
    throw new ValidationError("a screen can only open HLS or http(s) addresses directly; RTMP, SRT, RTSP and UDP go through the server");
  }
  if (body.transcode !== undefined && typeof body.transcode !== "boolean") throw new ValidationError("transcode must be true or false");
  // Absent = leave the priority as it is (a new stream starts without one).
  return { name, url, mode, transcode: body.transcode === true, ...(body.priority !== undefined ? { priority: parsePriority(body.priority, tokenIds) } : {}) };
}

/**
 * Validates a device-token body: a name and which carousels the token may play.
 * `carouselIds: null` means every carousel; an array means exactly those (an empty array plays nothing).
 * `existing` is the set of carousel ids that exist.
 */
export function parseToken(body, existing) {
  if (typeof body !== "object" || body === null) throw new ValidationError("body must be an object");
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) throw new ValidationError("name is required");
  if (name.length > 60) throw new ValidationError("name must be at most 60 characters");
  const ids = body.carouselIds ?? null;
  if (ids !== null) {
    if (!Array.isArray(ids)) throw new ValidationError("carouselIds must be null or an array");
    ids.forEach((id, i) => {
      if (typeof id !== "string" || !existing.has(id)) throw new ValidationError(`carouselIds[${i}] does not match any carousel`);
    });
  }
  return { name, carouselIds: ids === null ? null : [...new Set(ids)] };
}

export const ROLES = ["admin", "user"];
const USERNAME_RE = /^[A-Za-z0-9._-]{3,32}$/;

const text = (value, label, { min = 1, max = 60 } = {}) => {
  const v = typeof value === "string" ? value.trim() : "";
  if (v.length < min) throw new ValidationError(`${label} is required`);
  if (v.length > max) throw new ValidationError(`${label} must be at most ${max} characters`);
  return v;
};

/** Checks `ids` is an array of strings that all exist (`known` is the set of allowed ids); returns them without duplicates. */
function idList(ids, known, label) {
  if (!Array.isArray(ids)) throw new ValidationError(`${label} must be an array`);
  ids.forEach((id, i) => {
    if (typeof id !== "string" || !known.has(id)) throw new ValidationError(`${label}[${i}] does not match anything you can use`);
  });
  return [...new Set(ids)];
}

/** Body of "create user". The password itself is checked by the caller (`passwordProblem`). */
export function parseNewUser(body) {
  if (typeof body !== "object" || body === null) throw new ValidationError("body must be an object");
  const username = typeof body.username === "string" ? body.username.trim() : "";
  if (!USERNAME_RE.test(username)) throw new ValidationError("username must have 3 to 32 letters, digits, dots, dashes or underscores");
  const role = body.role ?? "user";
  if (!ROLES.includes(role)) throw new ValidationError(`role must be one of ${ROLES.join(", ")}`);
  return { username, name: body.name === undefined || body.name === "" ? username : text(body.name, "name"), role, password: body.password };
}

/** Body of "edit user": any of name, role, disabled. */
export function parseUserPatch(body) {
  if (typeof body !== "object" || body === null) throw new ValidationError("body must be an object");
  const patch = {};
  if (body.name !== undefined) patch.name = text(body.name, "name");
  if (body.role !== undefined) {
    if (!ROLES.includes(body.role)) throw new ValidationError(`role must be one of ${ROLES.join(", ")}`);
    patch.role = body.role;
  }
  if (body.disabled !== undefined) {
    if (typeof body.disabled !== "boolean") throw new ValidationError("disabled must be true or false");
    patch.disabled = body.disabled;
  }
  return patch;
}

/** Body of "create/edit group": a name and its members (`userIds` = users that exist). */
export function parseGroup(body, userIds) {
  if (typeof body !== "object" || body === null) throw new ValidationError("body must be an object");
  return { name: text(body.name, "name"), memberIds: idList(body.memberIds ?? [], userIds, "memberIds") };
}

export function parseCategory(body) {
  if (typeof body !== "object" || body === null) throw new ValidationError("body must be an object");
  return { name: text(body.name, "name", { max: 40 }) };
}

/**
 * Body of "edit media": any of name, categoryId (null = none) and groupIds (who it is shared with).
 * `categoryIds` and `groupIds` are the ones the caller may use.
 */
export function parseMediaPatch(body, { categoryIds, groupIds }) {
  if (typeof body !== "object" || body === null) throw new ValidationError("body must be an object");
  const patch = {};
  if (body.name !== undefined) patch.name = text(body.name, "name", { max: 120 });
  if (body.categoryId !== undefined) {
    if (body.categoryId !== null && !categoryIds.has(body.categoryId)) throw new ValidationError("categoryId does not match any of your categories");
    patch.categoryId = body.categoryId;
  }
  if (body.groupIds !== undefined) patch.groupIds = idList(body.groupIds, groupIds, "groupIds");
  return patch;
}

/** Groups a carousel is shared with; `groupIds` are the ones the caller may share with. */
export function parseShare(value, groupIds) {
  return value === undefined ? undefined : idList(value, groupIds, "groupIds");
}

/**
 * Validates and normalises a carousel body.
 * `mediaIds` / `streamIds` are the media and live streams the editor may use, so that an item cannot point at nothing.
 * An item is a file (`mediaId`) or a live stream (`streamId`), never both.
 */
export function parseCarousel(body, mediaIds, streamIds = new Set()) {
  if (typeof body !== "object" || body === null) throw new ValidationError("body must be an object");
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) throw new ValidationError("name is required");
  const orientation = body.orientation ?? "any";
  if (!CAROUSEL_ORIENTATIONS.includes(orientation)) {
    throw new ValidationError(`orientation must be one of ${CAROUSEL_ORIENTATIONS.join(", ")}`);
  }
  const transition = parseTransition(body.transition ?? DEFAULT_TRANSITION);
  if (!Array.isArray(body.items)) throw new ValidationError("items must be an array");
  const items = body.items.map((raw, i) => {
    const label = `items[${i}]`;
    if (typeof raw !== "object" || raw === null) throw new ValidationError(`${label} must be an object`);
    if (raw.mediaId !== undefined && raw.streamId !== undefined) throw new ValidationError(`${label} must have mediaId or streamId, not both`);
    let item;
    if (raw.streamId !== undefined) {
      if (typeof raw.streamId !== "string" || !streamIds.has(raw.streamId)) throw new ValidationError(`${label}.streamId does not match any stream you can use`);
      item = { streamId: raw.streamId };
    } else {
      if (typeof raw.mediaId !== "string" || !mediaIds.has(raw.mediaId)) throw new ValidationError(`${label}.mediaId does not match any media`);
      item = { mediaId: raw.mediaId };
    }
    if (raw.durationMs !== undefined) {
      if (!Number.isInteger(raw.durationMs) || raw.durationMs < 1000 || raw.durationMs > MAX_IMAGE_MS) {
        throw new ValidationError(`${label}.durationMs must be an integer between 1000 and ${MAX_IMAGE_MS}`);
      }
      item.durationMs = raw.durationMs;
    }
    if (raw.transition !== undefined) item.transition = parseTransition(raw.transition, `${label}.transition`);
    return item;
  });
  return { name, active: body.active !== false, orientation, transition, items };
}
