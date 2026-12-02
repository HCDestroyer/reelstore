// All network access of the panel goes through this module.
import { useSession } from "./store/session";
import type { Carousel, CarouselDraft, DeviceToken, Media, ServerStatus, TokenDraft } from "./types";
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
  return (await res.json()) as { token: string; user: string; expiresAt: number };
}

export const api = {
  status: () => call<ServerStatus>("status"),
  listMedia: () => call<Media[]>("media"),
  deleteMedia: (id: string) => call<void>(`media/${id}`, { method: "DELETE" }),
  listCarousels: () => call<Carousel[]>("carousels"),
  createCarousel: (draft: CarouselDraft) => call<Carousel>("carousels", { method: "POST", body: JSON.stringify(draft) }),
  updateCarousel: (id: string, draft: CarouselDraft) => call<Carousel>(`carousels/${id}`, { method: "PUT", body: JSON.stringify(draft) }),
  deleteCarousel: (id: string) => call<void>(`carousels/${id}`, { method: "DELETE" }),
  listTokens: () => call<DeviceToken[]>("tokens"),
  createToken: (draft: TokenDraft) => call<DeviceToken>("tokens", { method: "POST", body: JSON.stringify(draft) }),
  updateToken: (id: string, draft: TokenDraft) => call<DeviceToken>(`tokens/${id}`, { method: "PUT", body: JSON.stringify(draft) }),
  deleteToken: (id: string) => call<void>(`tokens/${id}`, { method: "DELETE" }),
};

/**
 * Uploads one file with progress (fetch cannot report upload progress, XHR can).
 * The body is the raw file, exactly what the server's `PUT /api/admin/media?name=` expects.
 */
export function uploadMedia(file: File, onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<Media> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", `/api/admin/media?name=${encodeURIComponent(file.name)}`);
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
