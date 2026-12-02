import type { Manifest, PlayItem, PriorityStream } from "./types";

/** `carouselId` of the item that stands for the priority stream in the playlist. */
export const PRIORITY_CAROUSEL = "priority";
/** A priority stream that failed is left out this long, then tried again if the server still says it is on. */
export const PRIORITY_RETRY_MS = 60_000;

/** The priority the screen should obey now: the server's, unless it failed recently. */
export function activePriority(manifest: Manifest | null, blockedUntil: number, now: number): PriorityStream | null {
  const priority = manifest?.priority ?? null;
  return priority && now >= blockedUntil ? priority : null;
}

/** The priority stream as a playlist slot. It stays on screen (it is alone in its playlist) until the server withdraws it. */
export function priorityPlayItem(priority: PriorityStream, transitionMode: "server" | string, forcedTransitionMs: number): PlayItem {
  const forced = transitionMode !== "server";
  return {
    ...priority,
    key: `${PRIORITY_CAROUSEL}/${priority.id}`,
    carouselId: PRIORITY_CAROUSEL,
    transition: forced
      ? { type: transitionMode as never, durationMs: transitionMode === "none" ? 0 : forcedTransitionMs }
      : { type: "fade", durationMs: 600 },
    durationMs: 60_000,
  };
}

/** What the player plays: the priority alone while there is one, else the normal playlist. */
export function effectivePlaylist(normal: readonly PlayItem[], priority: PlayItem | null): readonly PlayItem[] {
  return priority ? [priority] : normal;
}

/**
 * Whether the player must change over right now instead of letting the current item finish: when a priority ends or fails
 * (always), when one starts or is replaced and it says `now`.
 */
export function takeoverChange(previous: PriorityStream | null, next: PriorityStream | null): boolean {
  if ((previous?.id ?? null) === (next?.id ?? null)) return false;
  if (!next) return true;
  return next.interrupt === "now";
}
