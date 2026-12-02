import { getJson, resolveUrl } from "./http";
import type { Orientation } from "./types";

/** A playlist (carousel) a screen can choose to play. */
export interface PlaylistInfo {
  id: string;
  name: string;
  orientation: Orientation | "any";
  items: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Checks the server's list before the settings screen trusts it; entries that are not valid are dropped. */
export function parsePlaylists(raw: unknown): PlaylistInfo[] {
  if (!Array.isArray(raw)) throw new Error("the server did not return a list of playlists");
  return raw.flatMap((entry): PlaylistInfo[] => {
    if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.name !== "string") return [];
    const orientation = entry.orientation === "portrait" || entry.orientation === "landscape" ? entry.orientation : "any";
    return [{ id: entry.id, name: entry.name, orientation, items: typeof entry.items === "number" ? entry.items : 0 }];
  });
}

/** Query string for the manifest and the WebSocket: the format, what the app understands, and the chosen playlists. */
export function manifestQuery(orientation: Orientation, carouselIds: readonly string[], acceptPriority = false): URLSearchParams {
  // `caps` tells the server what this app can show; without it (older apps) the server sends files only.
  // `priority` is only asked for when this screen lets the server take it over.
  const query = new URLSearchParams({ orientation, caps: acceptPriority ? "stream,priority" : "stream" });
  if (carouselIds.length > 0) query.set("carousels", carouselIds.join(","));
  return query;
}

/** The playlists this screen may play: all the server has for its format, or only those assigned to its token. */
export async function fetchPlaylists(serverUrl: string, token: string, orientation: Orientation, signal?: AbortSignal): Promise<PlaylistInfo[]> {
  const query = new URLSearchParams({ orientation });
  return parsePlaylists(await getJson(resolveUrl(serverUrl, `/api/v1/carousels?${query}`), { token, signal }));
}
