import { createHash } from "node:crypto";
import { extensionOf, streamProtocol, viaOf } from "./model.js";
import { pickPriority, priorityEntry } from "./priority.js";

/**
 * The active carousels that target `orientation` and that the caller may play.
 * `allowed` is the set of carousel ids a device token is limited to; null means no limit.
 */
export function visibleCarousels(db, orientation, allowed = null) {
  return db.carousels.filter(
    (c) => c.active && (c.orientation === "any" || c.orientation === orientation) && (allowed === null || allowed.has(c.id)),
  );
}

/**
 * The manifest is what one player needs to know: the active carousels that target its orientation,
 * with every item resolved to a downloadable file.
 *
 * `version` is a hash of the content, so it only changes when something the player would notice changes.
 * URLs are relative to the server, the player resolves them against the address it was configured with.
 */
export function buildManifest(db, orientation, { allowed = null, selected = null, caps = new Set(), tokenId = null, isLive = () => false } = {}) {
  const mediaById = new Map(db.media.map((m) => [m.id, m]));
  const streamById = new Map(db.streams.map((s) => [s.id, s]));
  const carousels = visibleCarousels(db, orientation, allowed)
    .filter((c) => selected === null || selected.has(c.id))
    .map((c) => ({
      id: c.id,
      name: c.name,
      transition: c.transition,
      items: c.items.flatMap((item) => {
        if (item.streamId !== undefined) {
          // Screens from before live streams would reject a manifest with an item they do not know, so they never get one.
          const stream = streamById.get(item.streamId);
          if (!stream || !caps.has("stream")) return [];
          const via = viaOf(stream);
          return [
            {
              id: stream.id,
              type: "stream",
              name: stream.name,
              protocol: streamProtocol(stream.url),
              via,
              // Through the server the screen only sees our address (and never the source's password).
              url: via === "server" ? `/live/${stream.id}/index.m3u8` : stream.url,
              ...(item.durationMs !== undefined ? { durationMs: item.durationMs } : {}),
              ...(item.transition ? { transition: item.transition } : {}),
            },
          ];
        }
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
  // Only apps that understand priorities get one (and only when this screen has one right now); the version covers it, so
  // a screen is told to refresh the moment a priority starts or ends. Apps that do not ask keep the version they always had.
  const wantsPriority = caps.has("stream") && caps.has("priority");
  const chosen = wantsPriority ? pickPriority(db.streams, { tokenId, isLive }) : null;
  const priority = chosen ? priorityEntry(chosen) : null;
  const version = createHash("sha1").update(JSON.stringify(wantsPriority ? { carousels, priority } : carousels)).digest("hex").slice(0, 16);
  return { version, orientation, carousels, ...(wantsPriority ? { priority } : {}) };
}
