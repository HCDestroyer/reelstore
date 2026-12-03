import type { Carousel, DeviceToken } from "./types";

export interface Assignment {
  /** The token may play every carousel. */
  all: boolean;
  /** Names of the assigned carousels that still exist. */
  names: string[];
  /** Assigned ids that no longer match a carousel (the server removes them on delete, but a stale list may still show one). */
  missing: number;
}

export function assignment(token: Pick<DeviceToken, "carouselIds">, carousels: readonly Carousel[]): Assignment {
  if (token.carouselIds === null) return { all: true, names: [], missing: 0 };
  const byId = new Map(carousels.map((c) => [c.id, c.name]));
  const names: string[] = [];
  let missing = 0;
  for (const id of token.carouselIds) {
    const name = byId.get(id);
    if (name === undefined) missing++;
    else names.push(name);
  }
  return { all: false, names, missing };
}

/** Adds the id if absent, removes it if present; never mutates the input. */
export function toggleId(ids: readonly string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}

/** Screens currently connected with this token. */
export function connectedCount(tokenId: string, players: readonly { tokenId: string | null }[]): number {
  return players.filter((p) => p.tokenId === tokenId).length;
}

/** Screens that are connected first, then alphabetical, so what needs attention is not buried. */
export function sortScreens<T extends Pick<DeviceToken, "id" | "name">>(tokens: readonly T[], players: readonly { tokenId: string | null }[]): T[] {
  return [...tokens].sort((a, b) => {
    const online = Number(connectedCount(b.id, players) > 0) - Number(connectedCount(a.id, players) > 0);
    return online !== 0 ? online : a.name.localeCompare(b.name, "es");
  });
}

/** What someone types into a screen's settings: the server address and the token, one per line, ready to copy. */
export function connectionText(origin: string, token: string): string {
  return `${origin.replace(/\/+$/, "")}\n${token}`;
}
