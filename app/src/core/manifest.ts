import { ORIENTATIONS, TRANSITION_TYPES, type Manifest, type ManifestItem, type Transition } from "./types";

export class ManifestError extends Error {}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function transition(raw: unknown, where: string): Transition {
  if (!isRecord(raw) || !TRANSITION_TYPES.includes(raw.type as never) || typeof raw.durationMs !== "number" || raw.durationMs < 0) {
    throw new ManifestError(`${where}: invalid transition`);
  }
  return { type: raw.type as Transition["type"], durationMs: raw.durationMs };
}

function item(raw: unknown, where: string): ManifestItem {
  if (!isRecord(raw)) throw new ManifestError(`${where}: not an object`);
  const { id, type, url, sha256, size, durationMs } = raw;
  if (typeof id !== "string" || !id) throw new ManifestError(`${where}: missing id`);
  if (type !== "video" && type !== "image") throw new ManifestError(`${where}: unknown type`);
  if (typeof url !== "string" || !url.startsWith("/")) throw new ManifestError(`${where}: url must be a server path`);
  if (typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) throw new ManifestError(`${where}: invalid sha256`);
  if (typeof size !== "number" || !Number.isFinite(size) || size < 1) throw new ManifestError(`${where}: invalid size`);
  const out: ManifestItem = { id, type, url, sha256, size };
  if (durationMs !== undefined) {
    if (typeof durationMs !== "number" || durationMs < 1) throw new ManifestError(`${where}: invalid durationMs`);
    out.durationMs = durationMs;
  }
  if (raw.transition !== undefined) out.transition = transition(raw.transition, `${where}.transition`);
  return out;
}

/** Checks a server response before the player trusts it; anything unexpected is an error, never a guess. */
export function parseManifest(raw: unknown): Manifest {
  if (!isRecord(raw)) throw new ManifestError("manifest is not an object");
  if (typeof raw.version !== "string" || !raw.version) throw new ManifestError("missing version");
  if (!ORIENTATIONS.includes(raw.orientation as never)) throw new ManifestError("invalid orientation");
  if (!Array.isArray(raw.carousels)) throw new ManifestError("carousels must be an array");
  return {
    version: raw.version,
    orientation: raw.orientation as Manifest["orientation"],
    carousels: raw.carousels.map((c, i) => {
      if (!isRecord(c) || typeof c.id !== "string" || typeof c.name !== "string" || !Array.isArray(c.items)) {
        throw new ManifestError(`carousels[${i}]: invalid`);
      }
      return {
        id: c.id,
        name: c.name,
        transition: transition(c.transition, `carousels[${i}].transition`),
        items: c.items.map((it, j) => item(it, `carousels[${i}].items[${j}]`)),
      };
    }),
  };
}
