// Mirrors server/src/model.js and the shapes returned by server/src/admin.js.

export type CarouselOrientation = "portrait" | "landscape" | "any";
export const CAROUSEL_ORIENTATIONS: readonly CarouselOrientation[] = ["landscape", "portrait", "any"];

export type TransitionType = "none" | "fade" | "slide-left" | "slide-up" | "zoom";
export const TRANSITION_TYPES: readonly TransitionType[] = ["none", "fade", "slide-left", "slide-up", "zoom"];

export interface Transition {
  type: TransitionType;
  durationMs: number;
}

export type Role = "admin" | "user";

/** A panel user (never carries the password hash). */
export interface User {
  id: string;
  username: string;
  name: string;
  role: Role;
  disabled: boolean;
  groupIds: string[];
  createdAt: string;
}

export interface Group {
  id: string;
  name: string;
  memberIds: string[];
  members: { id: string; name: string; username: string }[];
  createdAt: string;
}

/** A library category; each user has their own. */
export interface Category {
  id: string;
  name: string;
  ownerId: string;
  ownerName?: string;
  /** How many files are in it. */
  media?: number;
}

export interface Media {
  id: string;
  /** The stored file name (its extension decides how it is served). */
  filename: string;
  /** What people see; editable. */
  name: string;
  type: "video" | "image";
  size: number;
  sha256: string;
  uploadedAt: string;
  ownerId: string;
  ownerName: string;
  categoryId: string | null;
  categoryName: string | null;
  groupIds: string[];
  /** In how many playlists (of anyone) it appears. */
  usedIn: number;
  mine: boolean;
  canManage: boolean;
}

/** What a playlist item shows about its file, even when the file is not in the viewer's library. */
export interface MediaBrief {
  id: string;
  name: string;
  filename: string;
  type: "video" | "image";
  size: number;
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
  items: (CarouselItem & { media: MediaBrief | null })[];
  ownerId: string;
  ownerName: string;
  /** Groups it is shared with. */
  groupIds: string[];
  mine: boolean;
  canManage: boolean;
}

/** What the editor sends. */
export interface CarouselDraft {
  name: string;
  active: boolean;
  orientation: CarouselOrientation;
  transition: Transition;
  items: CarouselItem[];
  /** Only the owner may change it; omitted = unchanged. */
  groupIds?: string[];
}

/** A screen's credential. `carouselIds: null` means every playlist; an array means exactly those. */
export interface DeviceToken {
  id: string;
  name: string;
  token: string;
  carouselIds: string[] | null;
  createdAt: string;
  ownerName?: string;
}

export interface TokenDraft {
  name: string;
  carouselIds: string[] | null;
}

export interface ServerStatus {
  uptimeSeconds: number;
  media: { count: number; bytes: number };
  carousels: { total: number; active: number };
  /** Only administrators get it. */
  playerToken: string | null;
  tokens: number;
  users: number | null;
  /** Installed version (administrators only). */
  version: { ref: string; commit: string; installedAt: string; app: string } | null;
  players: { orientation: "portrait" | "landscape"; address: string; since: number; tokenId: string | null; tokenName: string | null }[];
}
