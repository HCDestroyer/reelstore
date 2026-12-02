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

/** A file the screen downloads and keeps. */
export interface FileItem {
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

export type StreamProtocol = "hls" | "http" | "rtmp" | "rtsp" | "srt" | "udp";

/**
 * A live stream: nothing is downloaded, the screen opens it when its turn comes. `via: "server"` streams are converted
 * to HLS by the server (`url` is then a path on the server); `direct` ones are opened at the source's own address.
 */
export interface StreamItem {
  id: string;
  type: "stream";
  name: string;
  protocol: StreamProtocol;
  via: "direct" | "server";
  url: string;
  /** How long it stays before the next item; a stream alone in the list stays forever. */
  durationMs?: number;
  transition?: Transition;
}

/** A stream the server designates to take over the screen; it is not part of any carousel. */
export interface PriorityStream extends StreamItem {
  /** `now` cuts the item on screen; `after-item` waits for it to end. */
  interrupt: "now" | "after-item";
  rank: number;
}

export type ManifestItem = FileItem | StreamItem;

export const isStream = (item: ManifestItem): item is StreamItem => item.type === "stream";
export const isFile = (item: ManifestItem): item is FileItem => item.type !== "stream";

/** What identifies the content of an item across updates: the file's hash, or the stream's id. */
export const contentKey = (item: ManifestItem): string => (isStream(item) ? `stream:${item.id}` : item.sha256);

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
  /** The stream taking over this screen right now; `null` = none. Absent when the server does not know priorities. */
  priority?: PriorityStream | null;
}

/** One slot of the flattened playlist, with every default already applied. */
export type PlayItem = ManifestItem & {
  /** Unique within the playlist (the same media can appear twice). */
  key: string;
  carouselId: string;
  transition: Transition;
  /** How long an image or stream stays; always set so the player does not need to know the default. */
  durationMs: number;
};

export type SyncStatus = "idle" | "syncing" | "online" | "offline";
