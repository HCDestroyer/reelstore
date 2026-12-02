import { createCacheStore, UrlResolver } from "./cache";
import { resolveUrl, withToken } from "./http";
import { isStream, type ManifestItem } from "./types";

/** The device's media store; null when the WebView has no Cache API (the player then streams from the server). */
export const mediaStore = createCacheStore();
const resolver = mediaStore ? new UrlResolver(mediaStore) : null;

/** What to put in `<video src>` / `<img src>` for an item: the stored file, or the server URL as a fallback. */
export async function sourceFor(item: ManifestItem, serverUrl: string, token: string): Promise<string | null> {
  if (isStream(item)) {
    // Streams are never stored. One delivered by the server carries the token in the address, because the HLS library
    // and a <video> cannot add a header to the segment requests; a direct one is opened at its own address.
    return item.via === "server" ? withToken(resolveUrl(serverUrl, item.url), token) : item.url;
  }
  if (resolver) return resolver.resolve(item.sha256);
  return withToken(resolveUrl(serverUrl, item.url), token);
}

/** Releases the `blob:` URLs of everything except the media in `keep`. */
export function retainSources(keep: ReadonlySet<string>): void {
  resolver?.retainOnly(keep);
}
