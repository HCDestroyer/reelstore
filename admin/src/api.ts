// All network access of the panel goes through this module.
import { useSession } from "./store/session";
import type { Animation, GalleryAnimation, Team, TeamDraft, Carousel, CarouselDraft, Category, DeviceToken, Group, Media, Overlay, OverlayCommand, OverlayDraft, OverlayLayer, OverlayReport, OverlayTimeline, ServerStatus, Sponsor, SponsorDraft, Stream, StreamCapabilities, StreamDraft, StreamTestResult, TokenDraft, User } from "./types";
import { fileExtension } from "./format";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Seconds to wait, when the server asked for it (429). */
    readonly retryAfter = 0,
  ) {
    super(message);
  }
}

async function failure(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return new ApiError(res.status, body?.error ?? res.statusText, Number(res.headers.get("retry-after") ?? 0));
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { token } = useSession.getState();
  const res = await fetch(`/api/admin/${path}`, {
    ...init,
    headers: { ...(init.body && typeof init.body === "string" ? { "Content-Type": "application/json" } : {}), Authorization: `Bearer ${token}`, ...init.headers },
  });
  if (res.status === 401) {
    useSession.getState().signOut(); // the session expired or was revoked: back to the login
    throw await failure(res);
  }
  if (!res.ok) throw await failure(res);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export async function login(username: string, password: string) {
  const res = await fetch("/api/admin/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  if (!res.ok) throw await failure(res);
  return (await res.json()) as { token: string; user: User; expiresAt: number };
}

export const api = {
  status: () => call<ServerStatus>("status"),
  listMedia: () => call<Media[]>("media"),
  /** Convert a video to what a browser can show (H.264 in MP4, or VP9 in WebM when it has transparency); it runs in the background. */
  convertMedia: (id: string) => call<Media>(`media/${id}/convert`, { method: "POST" }),
  shareMedia: (id: string, expiresInMinutes: number | null) => call<Media>(`media/${id}/share`, { method: "POST", body: JSON.stringify({ expiresInMinutes }) }),
  unshareMedia: (id: string) => call<Media>(`media/${id}/share`, { method: "DELETE" }),
  lightMedia: (id: string) => call<Media>(`media/${id}/light`, { method: "POST" }),
  animateMedia: (id: string, options: { fps?: number; maxWidth?: number; loop?: boolean } = {}) => call<Media>(`media/${id}/animation`, { method: "POST", body: JSON.stringify(options) }),
  deleteMedia: (id: string) => call<void>(`media/${id}`, { method: "DELETE" }),
  listCarousels: () => call<Carousel[]>("carousels"),
  createCarousel: (draft: CarouselDraft) => call<Carousel>("carousels", { method: "POST", body: JSON.stringify(draft) }),
  updateCarousel: (id: string, draft: CarouselDraft) => call<Carousel>(`carousels/${id}`, { method: "PUT", body: JSON.stringify(draft) }),
  deleteCarousel: (id: string) => call<void>(`carousels/${id}`, { method: "DELETE" }),
  listTokens: () => call<DeviceToken[]>("tokens"),
  createToken: (draft: TokenDraft) => call<DeviceToken>("tokens", { method: "POST", body: JSON.stringify(draft) }),
  updateToken: (id: string, draft: TokenDraft) => call<DeviceToken>(`tokens/${id}`, { method: "PUT", body: JSON.stringify(draft) }),
  /** Which screen shows this code (name and address), to check before linking it. */
  pairingInfo: (code: string) => call<{ name: string; address: string }>(`pairing/${code}`),
  /** Makes the token for the screen that shows `code`; the screen collects it by itself. */
  linkScreen: (draft: TokenDraft & { code: string }) => call<DeviceToken>("pairing", { method: "POST", body: JSON.stringify(draft) }),
  deleteToken: (id: string) => call<void>(`tokens/${id}`, { method: "DELETE" }),

  me: () => call<User>("me"),
  /** Returns a fresh session: changing the password ends every other one. */
  changePassword: (current: string, password: string) =>
    call<{ token: string; expiresAt: number }>("me/password", { method: "POST", body: JSON.stringify({ current, password }) }),

  listUsers: () => call<User[]>("users"),
  createUser: (draft: { username: string; name: string; role: User["role"]; password: string }) =>
    call<User>("users", { method: "POST", body: JSON.stringify(draft) }),
  updateUser: (id: string, patch: Partial<Pick<User, "name" | "role" | "disabled">>) =>
    call<User>(`users/${id}`, { method: "PUT", body: JSON.stringify(patch) }),
  resetPassword: (id: string, password: string) => call<void>(`users/${id}/password`, { method: "POST", body: JSON.stringify({ password }) }),
  deleteUser: (id: string) => call<void>(`users/${id}`, { method: "DELETE" }),

  listGroups: () => call<Group[]>("groups"),
  createGroup: (draft: { name: string; memberIds: string[] }) => call<Group>("groups", { method: "POST", body: JSON.stringify(draft) }),
  updateGroup: (id: string, draft: { name: string; memberIds: string[] }) => call<Group>(`groups/${id}`, { method: "PUT", body: JSON.stringify(draft) }),
  deleteGroup: (id: string) => call<void>(`groups/${id}`, { method: "DELETE" }),

  listCategories: () => call<Category[]>("categories"),
  createCategory: (name: string) => call<Category>("categories", { method: "POST", body: JSON.stringify({ name }) }),
  renameCategory: (id: string, name: string) => call<Category>(`categories/${id}`, { method: "PUT", body: JSON.stringify({ name }) }),
  deleteCategory: (id: string) => call<void>(`categories/${id}`, { method: "DELETE" }),

  updateMedia: (id: string, patch: { name?: string; categoryId?: string | null; groupIds?: string[] }) =>
    call<Media>(`media/${id}`, { method: "PUT", body: JSON.stringify(patch) }),
  listStreams: () => call<Stream[]>("streams"),
  streamCapabilities: () => call<StreamCapabilities>("streams/capabilities"),
  createStream: (draft: StreamDraft) => call<Stream>("streams", { method: "POST", body: JSON.stringify(draft) }),
  updateStream: (id: string, draft: StreamDraft) => call<Stream>(`streams/${id}`, { method: "PUT", body: JSON.stringify(draft) }),
  deleteStream: (id: string) => call<void>(`streams/${id}`, { method: "DELETE" }),
  /** Reads the source once, from the server, and says whether it works. */
  testStream: (draft: Pick<StreamDraft, "url" | "mode" | "transcode">) => call<StreamTestResult>("streams/test", { method: "POST", body: JSON.stringify(draft) }),
  listOverlays: () => call<Overlay[]>("overlays"),
  getOverlay: (id: string) => call<Overlay>(`overlays/${id}`),
  /** A fresh layer of every format of the catalogue (the editor's starting points). */
  overlayFormats: () => call<OverlayLayer[]>("overlays/formats"),
  duplicateOverlay: (id: string, name?: string) => call<Overlay & { droppedContent?: number }>(`overlays/${id}/duplicate`, { method: "POST", body: JSON.stringify(name ? { name } : {}) }),
  createOverlay: (draft: OverlayDraft) => call<Overlay>("overlays", { method: "POST", body: JSON.stringify(draft) }),
  updateOverlay: (id: string, draft: OverlayDraft) => call<Overlay>(`overlays/${id}`, { method: "PUT", body: JSON.stringify(draft) }),
  deleteOverlay: (id: string) => call<void>(`overlays/${id}`, { method: "DELETE" }),
  /** New secret links: the old ones stop working at once. */
  regenerateOverlay: (id: string, which: "out" | "ctl" | "score" | "both") => call<Overlay>(`overlays/${id}/regenerate`, { method: "POST", body: JSON.stringify({ which }) }),
  controlOverlay: (id: string, command: OverlayCommand) => call<Overlay>(`overlays/${id}/control`, { method: "POST", body: JSON.stringify(command) }),
  overlayReport: (id: string, from: number, to: number) => call<OverlayReport>(`overlays/${id}/report?from=${from}&to=${to}`),
  /** The report as a CSV file: fetched with the session (a plain link cannot send it) and handed to the browser as a download. */
  downloadOverlayReport: async (id: string, from: number, to: number) => {
    const res = await fetch(`/api/admin/overlays/${id}/report?from=${from}&to=${to}&format=csv`, { headers: { Authorization: `Bearer ${useSession.getState().token}` } });
    if (res.status === 401) useSession.getState().signOut();
    if (!res.ok) throw await failure(res);
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = "overlay-report.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
  overlayTimeline: (id: string, minutes = 10) => call<OverlayTimeline>(`overlays/${id}/timeline?minutes=${minutes}`),
  listAnimations: () => call<Animation[]>("animations"),
  animationGallery: () => call<GalleryAnimation[]>("animations/gallery"),
  useGalleryAnimation: (galleryId: string, name?: string) => call<Animation>("animations", { method: "POST", body: JSON.stringify({ galleryId, ...(name ? { name } : {}) }) }),
  createAnimation: (body: unknown) => call<Animation>("animations", { method: "POST", body: JSON.stringify(body) }),
  updateAnimation: (id: string, body: unknown) => call<Animation>(`animations/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  duplicateAnimation: (id: string) => call<Animation>(`animations/${id}/duplicate`, { method: "POST" }),
  shareAnimation: (animation: Animation, groupIds: string[]) => call<Animation>(`animations/${animation.id}`, { method: "PUT", body: JSON.stringify({ ...animation, groupIds }) }),
  deleteAnimation: (id: string) => call<void>(`animations/${id}`, { method: "DELETE" }),
  listTeams: () => call<Team[]>("teams"),
  createTeam: (draft: TeamDraft) => call<Team>("teams", { method: "POST", body: JSON.stringify(draft) }),
  updateTeam: (id: string, draft: TeamDraft) => call<Team>(`teams/${id}`, { method: "PUT", body: JSON.stringify(draft) }),
  deleteTeam: (id: string) => call<void>(`teams/${id}`, { method: "DELETE" }),
  listSponsors: () => call<Sponsor[]>("sponsors"),
  createSponsor: (draft: SponsorDraft) => call<Sponsor>("sponsors", { method: "POST", body: JSON.stringify(draft) }),
  updateSponsor: (id: string, draft: SponsorDraft) => call<Sponsor>(`sponsors/${id}`, { method: "PUT", body: JSON.stringify(draft) }),
  deleteSponsor: (id: string) => call<void>(`sponsors/${id}`, { method: "DELETE" }),
  duplicateCarousel: (id: string, name?: string) =>
    call<Carousel>(`carousels/${id}/duplicate`, { method: "POST", body: JSON.stringify(name ? { name } : {}) }),
};

/**
 * Uploads one file with progress (fetch cannot report upload progress, XHR can).
 * The body is the raw file, exactly what the server's `PUT /api/admin/media?name=` expects.
 */
export function uploadMedia(file: File, onProgress: (fraction: number) => void, options: { categoryId?: string | null; signal?: AbortSignal } = {}): Promise<Media> {
  const { categoryId, signal } = options;
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", `/api/admin/media?name=${encodeURIComponent(file.name)}${categoryId ? `&category=${encodeURIComponent(categoryId)}` : ""}`);
    xhr.setRequestHeader("Authorization", `Bearer ${useSession.getState().token}`);
    xhr.upload.onprogress = (event) => event.lengthComputable && onProgress(event.loaded / event.total);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve(JSON.parse(xhr.responseText) as Media);
      if (xhr.status === 401) useSession.getState().signOut();
      let message = xhr.statusText;
      try {
        message = (JSON.parse(xhr.responseText) as { error?: string }).error ?? message;
      } catch {
        // Not JSON; keep the status text.
      }
      reject(new ApiError(xhr.status, message));
    };
    xhr.onerror = () => reject(new ApiError(0, "network error"));
    xhr.onabort = () => reject(new ApiError(0, "cancelled"));
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}

/** URL to show a stored file in the panel. `<img>` and `<video>` cannot send headers, so the session goes in the query. */
export const mediaUrl = (media: Pick<Media, "id" | "filename">): string =>
  `/media/${media.id}${fileExtension(media.filename)}?token=${encodeURIComponent(useSession.getState().token)}`;
