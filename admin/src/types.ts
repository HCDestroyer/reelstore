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

/** A link anyone can open without an account (only whoever manages the file sees it). */
export interface MediaShare {
  key: string;
  createdAt: string;
  expiresAt: string | null;
}

export interface Media {
  id: string;
  /** The stored file name (its extension decides how it is served). */
  filename: string;
  /** What people see; editable. */
  name: string;
  type: "video" | "image";
  /** A video a browser cannot show is converted on upload: `checking` (just uploaded), `converting`, `failed`, or `unavailable` (the server has no ffmpeg). */
  processing?: "checking" | "converting" | "failed" | "unavailable" | null;
  processingNote?: string | null;
  /** What the file holds, for videos: the video codec, whether it has transparency, and what it was before the conversion. */
  codec?: string | null;
  alpha?: boolean;
  convertedFrom?: string;
  /** An animated picture made from a video (for apps that cannot show a video as an overlay): the video it came from. */
  animated?: boolean;
  animatedFrom?: string;
  /** A light copy (720 p, 30 fps) made from another video: the video it came from. */
  liteOf?: string;
  /** The share link of this file, for whoever manages it; null for everyone else and when there is none. */
  share?: MediaShare | null;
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

/** An item is a file (`mediaId`) or a live stream (`streamId`), never both. */
export interface CarouselItem {
  mediaId?: string;
  streamId?: string;
  durationMs?: number;
  transition?: Transition;
}

export type StreamProtocol = "hls" | "http" | "rtmp" | "rtsp" | "srt" | "udp";
/** How screens get a stream: `auto` decides from the address. */
export type StreamMode = "auto" | "direct" | "server";

/** What a playlist item shows about its stream, even when the stream is not in the viewer's own list. */
export interface StreamBrief {
  id: string;
  name: string;
  protocol: StreamProtocol | null;
  via: "direct" | "server";
}

export type PriorityMode = "live" | "always";
export type PriorityInterrupt = "now" | "after-item";
export type PriorityTarget = "all" | "tokens";

/** A stream the server makes take over the screens (above their playlists). */
export interface StreamPriority {
  enabled: boolean;
  /** `live`: only while the source is really broadcasting (the server checks); `always`: whenever enabled. */
  mode: PriorityMode;
  /** `now` cuts the item on screen; `after-item` waits for it to end. */
  interrupt: PriorityInterrupt;
  /** 1 to 9; with several priorities at once the higher one wins. */
  rank: number;
  target: PriorityTarget;
  /** Screen tokens it is aimed at when `target` is `tokens`. */
  tokenIds: string[];
}

export interface Stream {
  id: string;
  name: string;
  /** The real address for people who manage it; with the password hidden for those it is only shared with. */
  url: string;
  mode: StreamMode;
  transcode: boolean;
  protocol: StreamProtocol | null;
  via: "direct" | "server";
  ownerId: string;
  ownerName: string;
  groupIds: string[];
  createdAt: string;
  usedIn: number;
  mine: boolean;
  canManage: boolean;
  /** Only for streams the server converts: is it being converted right now. */
  live: { running: boolean; since: number | null; lastAccess: number | null; error: string | null };
  priority: StreamPriority;
  /** What the server last found out about a "when live" source; null when it has not checked (or does not need to). */
  priorityState: { live: boolean; checkedAt: number; error: string | null } | null;
}

export interface StreamDraft {
  name: string;
  url: string;
  mode: StreamMode;
  transcode: boolean;
  groupIds?: string[];
  priority?: StreamPriority;
}

export interface StreamCapabilities {
  ffmpeg: boolean;
  version: string;
  protocols: { rtmp: boolean; srt: boolean; rtsp: boolean };
  maxStreams: number;
}

export interface StreamTestResult {
  ok: boolean;
  error?: string;
}

export interface Carousel {
  id: string;
  name: string;
  active: boolean;
  orientation: CarouselOrientation;
  transition: Transition;
  items: (CarouselItem & { media: MediaBrief | null; stream: StreamBrief | null })[];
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

// ------------------------------------------------------------------------------------------------------------ overlays
// Mirrors server/src/overlay-model.js.

export const OVERLAY_FORMATS = ["recurring-logo", "bottom-banner", "l-frame", "spot", "segment-sponsor", "sponsor-break", "thanks", "custom"] as const;
export type OverlayFormat = (typeof OVERLAY_FORMATS)[number];
export type ZoneRole = "box" | "image" | "video" | "text" | "window" | "animation";
export const TIMING_MODES = ["always", "cycle", "recurring", "manual"] as const;
export type TimingMode = (typeof TIMING_MODES)[number];
export const OVERLAY_TRANSITIONS = ["none", "fade", "slide-left", "slide-right", "slide-up", "slide-down", "zoom"] as const;
export type OverlayTransitionType = (typeof OVERLAY_TRANSITIONS)[number];

export type ZoneContent = { type: "media"; mediaId: string } | { type: "sponsor"; sponsorId: string; logoIndex?: number } | { type: "text"; text: string } | { type: "animation"; animationId: string; params: Record<string, string | number> } | null;

export interface TextStyle {
  color: string;
  /** Percent of the canvas height. */
  size: number;
  weight: "normal" | "bold";
  italic: boolean;
  align: "left" | "center" | "right";
  font: "sans" | "serif" | "mono";
}

/** A rectangle of the canvas, in percent. */
export interface OverlayZone {
  id: string;
  /** Video zones: play again from the start until the element ends (default: once, then the zone is left empty). */
  loop?: boolean;
  sound?: boolean;
  canvas?: boolean;
  closePlayer?: boolean;
  audioDelayMs?: number;
  /** Animation zones: zoom around the centre of the zone (1 = as drawn). */
  zoom?: number;
  role: ZoneRole;
  x: number;
  y: number;
  w: number;
  h: number;
  fit: "contain" | "cover";
  bg: string | null;
  radius: number;
  opacity: number;
  content: ZoneContent;
  style?: TextStyle;
}

export interface OverlaySlide {
  id: string;
  /** 0 = until it is taken off (only the last slide of a manual layer). */
  durationMs: number;
  contents: Record<string, ZoneContent>;
}

export interface OverlayTiming {
  mode: TimingMode;
  /** Left out: a manual layer plays once per Show, the others repeat. */
  repeat?: "once" | "loop";
  delayMs: number;
  everyMs: number;
  gapMs: number;
}

export interface OverlayTransition {
  in: { type: OverlayTransitionType; durationMs: number };
  out: { type: OverlayTransitionType; durationMs: number };
}

/** When a layer may appear by itself: dates (epoch ms), weekdays (0 = Sunday), a daily window in minutes, on a fixed UTC offset. */
export interface OverlaySchedule {
  from: number | null;
  to: number | null;
  days: number[];
  daily: { start: number; end: number } | null;
  utcOffsetMin: number;
}

export interface OverlayLayer {
  id: string;
  name: string;
  format: OverlayFormat;
  zones: OverlayZone[];
  slides: OverlaySlide[];
  timing: OverlayTiming;
  schedule?: OverlaySchedule | null;
  transition: OverlayTransition;
}

export interface OverlayScene {
  id: string;
  name: string;
  layers: Record<string, boolean>;
}

export interface LayerState {
  enabled: boolean;
  epoch: number;
  triggeredAt: number | null;
  triggerSlide: number;
}

export interface Overlay {
  id: string;
  name: string;
  canvas: { w: number; h: number };
  layers: OverlayLayer[];
  scenes: OverlayScene[];
  controlTeams?: string[];
  rev: number;
  live: { layers: Record<string, LayerState>; scene: string | null };
  ownerId: string;
  ownerName: string;
  groupIds: string[];
  mine: boolean;
  canManage: boolean;
  createdAt: string;
  /** Only for whoever manages it. */
  outKey?: string;
  ctlKey?: string;
  scoreKey?: string;
}

export interface OverlayDraft {
  name: string;
  canvas: { w: number; h: number };
  layers: OverlayLayer[];
  scenes: OverlayScene[];
  /** The teams the control may pick from while on air (a short list; the control has no account). */
  controlTeams?: string[];
  groupIds?: string[];
}

export type OverlayCommand =
  | { cmd: "toggle"; layerId: string; enabled?: boolean }
  | { cmd: "show"; layerId: string; slide?: number }
  | { cmd: "hide"; layerId: string }
  | { cmd: "next"; layerId: string }
  | { cmd: "reset"; layerId: string }
  | { cmd: "scene"; sceneId: string }
  | { cmd: "text"; layerId: string; zoneId: string; text: string; slideId?: string };

export interface OverlayTimeline {
  now: number;
  to: number;
  layers: { layerId: string; windows: { start: number; end: number; slide: number; forced: boolean }[] }[];
}

export interface OverlayReportRow {
  id: string;
  name: string;
  ms: number;
  showings: number;
}
export interface OverlayReport {
  from: number;
  to: number;
  connectedMs: number;
  layers: OverlayReportRow[];
  sponsors: OverlayReportRow[];
}

export interface Sponsor {
  id: string;
  name: string;
  logoMediaIds: string[];
  color: string | null;
  ownerName: string;
  groupIds: string[];
  mine: boolean;
  canManage: boolean;
  usedIn: number;
}

export interface SponsorDraft {
  name: string;
  logoMediaIds: string[];
  color: string | null;
  groupIds?: string[];
}

// --------------------------------------------------------------------------------------------------------- animations
// Mirrors server/src/animation-model.js.

export const ANIMATION_CATEGORIES = ["marcador", "tercio", "evento", "logo", "estadistica", "pantalla", "otro"] as const;
export type AnimationCategory = (typeof ANIMATION_CATEGORIES)[number];
export type AnimationWeight = "light" | "medium" | "heavy";

export interface AnimationParam {
  id: string;
  label: string;
  type: "text" | "color" | "number" | "image" | "team";
  /** A team parameter: the colour used when no team of the library is chosen. */
  color?: string;
  /** An image parameter has no default: the picture is chosen from the library when the animation is used. */
  default: string | number | null;
}

export interface AnimationControl {
  id: string;
  label: string;
  kind: "add" | "set" | "event" | "clock";
  var?: string;
  delta?: number;
  /** A `set` button: the fixed value it gives the variable. */
  value?: string | number;
  event?: string;
  clock?: string;
  action?: "start" | "stop" | "reset";
}

export interface AnimationMotion {
  durationMs: number;
  tracks: { el: string; prop: string; keys: { t: number; v: number; ease?: string }[] }[];
}

/** The design and behaviour of an animation (what the output page needs to draw it). */
export interface AnimationPanelPeriod { label: string; clock: string; dir: "up" | "down"; limitMin: number; startMin: number; var?: string; text?: string }
/** How the live panel offers the clock: the lengths in minutes and the periods of the game. */
export interface AnimationPanel { presets: number[]; periods: AnimationPanelPeriod[] }

export interface AnimationDesign {
  elements: unknown[];
  motions: { in: AnimationMotion | null; out: AnimationMotion | null; loop: AnimationMotion | null; events: Record<string, AnimationMotion> };
  rules: { var: string; when: "increase" | "decrease" | "change"; event: string }[];
  params: AnimationParam[];
  controls: AnimationControl[];
  panel?: AnimationPanel | null;
}

export interface AnimationBody extends AnimationDesign {
  name: string;
  description: string;
  category: AnimationCategory;
  weight: AnimationWeight;
  /** The shape of the zone it is meant for: a bar (wide) or a column (tall). */
  aspect?: "wide" | "tall";
}

export interface GalleryAnimation extends AnimationBody {
  galleryId: string;
}

export interface Animation extends AnimationBody {
  id: string;
  rev: number;
  ownerName: string;
  groupIds: string[];
  mine: boolean;
  canManage: boolean;
}

// ------------------------------------------------------------------------------------------------------------- teams
// Mirrors server/src/team-model.js.

export interface TeamPlayer {
  id?: string;
  number: number;
  name: string;
  position: string;
  photoMediaId: string | null;
}

export interface Team {
  id: string;
  name: string;
  short: string;
  color: string;
  color2: string;
  logoMediaId: string | null;
  players: (TeamPlayer & { id: string })[];
  groupIds: string[];
  ownerName: string;
  mine: boolean;
  canManage: boolean;
  usedIn: number;
}

export interface TeamDraft {
  name: string;
  short: string;
  color: string;
  color2: string;
  logoMediaId: string | null;
  players: TeamPlayer[];
  groupIds?: string[];
}
