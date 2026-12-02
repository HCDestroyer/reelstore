import type { ManifestItem } from "./types";

/** What to fetch and what to delete so the device holds exactly the media the manifest names. */
export function planSync(wanted: readonly ManifestItem[], stored: ReadonlySet<string>) {
  const wantedShas = new Set(wanted.map((i) => i.sha256));
  return {
    download: wanted.filter((i) => !stored.has(i.sha256)),
    remove: [...stored].filter((sha) => !wantedShas.has(sha)),
  };
}

/** Local media storage, addressed by content hash: the same file is never stored or downloaded twice. */
export interface MediaStore {
  keys(): Promise<Set<string>>;
  /** Stores the body of a successful (200) response without holding it all in memory. */
  put(sha256: string, response: Response): Promise<void>;
  get(sha256: string): Promise<Blob | null>;
  delete(sha256: string): Promise<void>;
}

const CACHE_NAME = "reelstore-media-v1";
// Cache API keys must be URLs; this host never receives a request.
const keyUrl = (sha: string) => `https://media.reelstore.invalid/${sha}`;

/** Media store on the Cache API, available in the Android WebView and in browsers; null when it is not. */
export function createCacheStore(): MediaStore | null {
  if (typeof caches === "undefined") return null;
  const open = () => caches.open(CACHE_NAME);
  return {
    async keys() {
      const cache = await open();
      return new Set((await cache.keys()).map((r) => new URL(r.url).pathname.slice(1)));
    },
    async put(sha, response) {
      await (await open()).put(keyUrl(sha), response);
    },
    async get(sha) {
      const hit = await (await open()).match(keyUrl(sha));
      return hit ? hit.blob() : null;
    },
    async delete(sha) {
      await (await open()).delete(keyUrl(sha));
    },
  };
}

/** Largest file whose sha256 is re-checked after download (hashing in the page is slow for big videos). */
const HASH_CHECK_MAX = 32 * 1024 * 1024;

export async function sha256Hex(blob: Blob): Promise<string | null> {
  if (typeof crypto === "undefined" || !crypto.subtle) return null; // plain-http pages have no WebCrypto
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Checks a stored file against the manifest: the size always, the hash when it is cheap to compute.
 * A file that fails is deleted by the caller, so a truncated download never reaches the screen.
 */
export async function verifyStored(store: MediaStore, item: ManifestItem): Promise<boolean> {
  const blob = await store.get(item.sha256);
  if (!blob || blob.size !== item.size) return false;
  if (blob.size <= HASH_CHECK_MAX) {
    const actual = await sha256Hex(blob);
    if (actual !== null && actual !== item.sha256) return false;
  }
  return true;
}

/**
 * Hands out `blob:` URLs for stored media. Only the playing and the next item need one, so everything else
 * is released with `retainOnly`.
 */
export class UrlResolver {
  private urls = new Map<string, Promise<string | null>>();
  constructor(private store: MediaStore) {}

  resolve(sha256: string): Promise<string | null> {
    let url = this.urls.get(sha256);
    if (!url) {
      url = this.store.get(sha256).then((blob) => (blob ? URL.createObjectURL(blob) : null));
      this.urls.set(sha256, url);
    }
    return url;
  }

  retainOnly(keep: ReadonlySet<string>): void {
    for (const [sha, url] of this.urls) {
      if (keep.has(sha)) continue;
      this.urls.delete(sha);
      void url.then((u) => u && URL.revokeObjectURL(u));
    }
  }
}
