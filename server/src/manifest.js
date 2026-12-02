import { createHash } from "node:crypto";
import { extensionOf } from "./model.js";

/**
 * The manifest is what one player needs to know: the active carousels that target its orientation,
 * with every item resolved to a downloadable file.
 *
 * `version` is a hash of the content, so it only changes when something the player would notice changes.
 * URLs are relative to the server, the player resolves them against the address it was configured with.
 */
export function buildManifest(db, orientation) {
  const mediaById = new Map(db.media.map((m) => [m.id, m]));
  const carousels = db.carousels
    .filter((c) => c.active && (c.orientation === "any" || c.orientation === orientation))
    .map((c) => ({
      id: c.id,
      name: c.name,
      transition: c.transition,
      items: c.items.flatMap((item) => {
        const media = mediaById.get(item.mediaId);
        if (!media) return [];
        return [
          {
            id: media.id,
            type: media.type,
            url: `/media/${media.id}${extensionOf(media.filename)}`,
            sha256: media.sha256,
            size: media.size,
            ...(item.durationMs !== undefined ? { durationMs: item.durationMs } : {}),
            ...(item.transition ? { transition: item.transition } : {}),
          },
        ];
      }),
    }))
    .filter((c) => c.items.length > 0);
  const version = createHash("sha1").update(JSON.stringify(carousels)).digest("hex").slice(0, 16);
  return { version, orientation, carousels };
}
