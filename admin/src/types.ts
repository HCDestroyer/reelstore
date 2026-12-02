// Mirrors server/src/model.js.

export type CarouselOrientation = "portrait" | "landscape" | "any";
export const CAROUSEL_ORIENTATIONS: readonly CarouselOrientation[] = ["landscape", "portrait", "any"];

export type TransitionType = "none" | "fade" | "slide-left" | "slide-up" | "zoom";
export const TRANSITION_TYPES: readonly TransitionType[] = ["none", "fade", "slide-left", "slide-up", "zoom"];

export interface Transition {
  type: TransitionType;
  durationMs: number;
}

export interface Media {
  id: string;
  filename: string;
  type: "video" | "image";
  size: number;
  sha256: string;
  uploadedAt: string;
}

export interface CarouselItem {
  mediaId: string;
  durationMs?: number;
  transition?: Transition;
}

export interface Carousel {
  id: string;
  name: string;
  active: boolean;
  orientation: CarouselOrientation;
  transition: Transition;
  items: CarouselItem[];
}

export type CarouselDraft = Omit<Carousel, "id">;

/** A screen's credential. `carouselIds: null` means every carousel; an array means exactly those. */
export interface DeviceToken {
  id: string;
  name: string;
  token: string;
  carouselIds: string[] | null;
  createdAt: string;
}

export interface TokenDraft {
  name: string;
  carouselIds: string[] | null;
}

export interface ServerStatus {
  uptimeSeconds: number;
  media: { count: number; bytes: number };
  carousels: { total: number; active: number };
  playerToken: string;
  tokens: number;
  players: { orientation: "portrait" | "landscape"; address: string; since: number; tokenId: string | null; tokenName: string | null }[];
}
