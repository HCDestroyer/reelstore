import { contentKey, isFile, type FileItem, type Manifest, type PlayItem, type Transition, type TransitionType } from "./types";

export const DEFAULT_IMAGE_MS = 10_000;

export interface PlaylistOptions {
  /** `server` keeps what the server says; any other value forces that transition on every change. */
  transitionMode: "server" | TransitionType;
  /** Duration used when `transitionMode` forces a transition. */
  forcedTransitionMs: number;
  /** Used for images the server gave no duration to. */
  imageMs: number;
  /** When set, files are playable only if their sha256 is in the set (stored on the device). Streams need no download. */
  ready?: ReadonlySet<string>;
}

/** Carousels play one after another, in server order; the whole list then loops. */
export function buildPlaylist(manifest: Manifest | null, options: PlaylistOptions): PlayItem[] {
  if (!manifest) return [];
  const out: PlayItem[] = [];
  for (const carousel of manifest.carousels) {
    carousel.items.forEach((item, index) => {
      if (options.ready && isFile(item) && !options.ready.has(item.sha256)) return;
      const transition: Transition =
        options.transitionMode === "server"
          ? (item.transition ?? carousel.transition)
          : { type: options.transitionMode, durationMs: options.transitionMode === "none" ? 0 : options.forcedTransitionMs };
      out.push({
        ...item,
        key: `${carousel.id}/${index}/${contentKey(item)}`,
        carouselId: carousel.id,
        transition,
        durationMs: item.durationMs ?? options.imageMs,
      });
    });
  }
  return out;
}

export const nextIndex = (index: number, length: number): number => (length === 0 ? 0 : (index + 1) % length);
export const prevIndex = (index: number, length: number): number => (length === 0 ? 0 : (index - 1 + length) % length);

/**
 * Where to continue after the playlist changed under a playing item.
 * Same slot if it still exists, else the same media, else the same position (clamped), so a content
 * update never restarts the loop from the beginning.
 */
export function relocate(next: readonly PlayItem[], current: PlayItem | undefined, previousIndex: number): number {
  if (next.length === 0) return 0;
  if (current) {
    const byKey = next.findIndex((i) => i.key === current.key);
    if (byKey >= 0) return byKey;
    const byContent = next.findIndex((i) => contentKey(i) === contentKey(current));
    if (byContent >= 0) return byContent;
  }
  return Math.min(Math.max(previousIndex, 0), next.length - 1);
}

/**
 * Index of what plays after `current`: the slot after it; or, when an update moved it (an item inserted before it changes the
 * slot key of everything after) the slot after the same media, so it does not play again; and if it is gone altogether, the
 * item that took its place, so nothing is skipped and nothing repeats.
 */
export function indexAfter(list: readonly PlayItem[], current: PlayItem, currentIndex: number): number {
  if (list.length === 0) return 0;
  const hit = list.findIndex((i) => i.key === current.key);
  if (hit >= 0) return nextIndex(hit, list.length);
  const moved = list.findIndex((i) => contentKey(i) === contentKey(current));
  if (moved >= 0) return nextIndex(moved, list.length);
  return Math.min(Math.max(currentIndex, 0), list.length - 1);
}

/** The files (by sha256) that must be on the device for this manifest. Live streams are not stored. */
export function wantedItems(manifest: Manifest | null): FileItem[] {
  const seen = new Map<string, FileItem>();
  for (const carousel of manifest?.carousels ?? []) {
    for (const item of carousel.items) if (isFile(item) && !seen.has(item.sha256)) seen.set(item.sha256, item);
  }
  return [...seen.values()];
}
