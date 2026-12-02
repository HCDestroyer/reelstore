// Mirrors server/src/model.js and server/src/manifest.js.

export type Orientation = "portrait" | "landscape";
export const ORIENTATIONS: readonly Orientation[] = ["landscape", "portrait"];

export type TransitionType = "none" | "fade" | "slide-left" | "slide-up" | "zoom";
export const TRANSITION_TYPES: readonly TransitionType[] = ["none", "fade", "slide-left", "slide-up", "zoom"];

export interface Transition {
  type: TransitionType;
  durationMs: number;
}

export type MediaType = "video" | "image";

export interface ManifestItem {
  /** Media id on the server. */
  id: string;
  type: MediaType;
  /** Path relative to the server address, e.g. `/media/ab12.mp4`. */
  url: string;
  sha256: string;
  size: number;
  /** How long an image stays on screen; videos play to their end. */
  durationMs?: number;
  /** Overrides the carousel's transition for the change *into* this item. */
  transition?: Transition;
}

export interface ManifestCarousel {
  id: string;
  name: string;
  transition: Transition;
  items: ManifestItem[];
}

export interface Manifest {
  /** Changes whenever what the player would show changes. */
  version: string;
  orientation: Orientation;
  carousels: ManifestCarousel[];
}

/** One slot of the flattened playlist, with every default already applied. */
export interface PlayItem extends ManifestItem {
  /** Unique within the playlist (the same media can appear twice). */
  key: string;
  carouselId: string;
  transition: Transition;
  /** Seconds an image stays; always set so the player does not need to know the default. */
  durationMs: number;
}

export type SyncStatus = "idle" | "syncing" | "online" | "offline";
