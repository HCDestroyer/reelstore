import { streamProtocol, viaOf } from "./model.js";

/** Does this stream's priority setting reach the screen using `tokenId` (null: the shared token / no token)? */
export function appliesTo(stream, tokenId) {
  const p = stream.priority;
  if (!p?.enabled) return false;
  return p.target === "all" || (tokenId !== null && tokenId !== undefined && p.tokenIds.includes(tokenId));
}

/**
 * The priority stream a screen must show right now, or null. Among the streams that apply to it and are active (`always`, or
 * `live` and the source answered the last checks) the highest `rank` wins; a tie goes to the one created first.
 */
export function pickPriority(streams, { tokenId = null, isLive = () => false } = {}) {
  const active = streams
    .filter((s) => appliesTo(s, tokenId) && (s.priority.mode === "always" || isLive(s.id)))
    .sort((a, b) => b.priority.rank - a.priority.rank || String(a.createdAt).localeCompare(String(b.createdAt)));
  return active[0] ?? null;
}

/** What the manifest tells a screen about its priority stream: how to open it, and how to take over the screen. */
export function priorityEntry(stream) {
  const via = viaOf(stream);
  return {
    id: stream.id,
    type: "stream",
    name: stream.name,
    protocol: streamProtocol(stream.url),
    via,
    url: via === "server" ? `/live/${stream.id}/index.m3u8` : stream.url,
    interrupt: stream.priority.interrupt,
    rank: stream.priority.rank,
  };
}
