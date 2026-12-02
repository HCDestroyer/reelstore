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

/**
 * Validates and normalises a carousel body.
 * `mediaIds` is the set of media that exist, so that an item cannot point at nothing.
 */
export function parseCarousel(body, mediaIds) {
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
    if (typeof raw.mediaId !== "string" || !mediaIds.has(raw.mediaId)) {
      throw new ValidationError(`${label}.mediaId does not match any media`);
    }
    const item = { mediaId: raw.mediaId };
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
