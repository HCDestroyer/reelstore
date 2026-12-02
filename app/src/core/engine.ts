import { planSync, verifyStored } from "./cache";
import { getJson, normalizeServerUrl, request, resolveUrl } from "./http";
import { parseManifest } from "./manifest";
import { mediaStore } from "./media";
import { wantedItems } from "./playlist";
import { manifestQuery } from "./playlists";
import { connectUpdates } from "./socket";
import type { Manifest } from "./types";
import { usePlayer } from "../store/player";
import { useSettings, type Settings } from "../store/settings";

const MANIFEST_KEY = "reelstore:manifest";
const RETRY_MIN_MS = 5_000;
const RETRY_MAX_MS = 60_000;

function loadPersisted(orientation: Settings["orientation"]): Manifest | null {
  try {
    const raw = localStorage.getItem(MANIFEST_KEY);
    if (!raw) return null;
    const manifest = parseManifest(JSON.parse(raw));
    // A takeover is only valid while the server confirms it: a screen that boots offline starts with its normal content.
    return manifest.orientation === orientation ? { ...manifest, priority: null } : null;
  } catch {
    return null;
  }
}

function persist(manifest: Manifest): void {
  try {
    localStorage.setItem(MANIFEST_KEY, JSON.stringify(manifest));
  } catch {
    // Storage full or blocked: the next start just waits for the server.
  }
}

const describe = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Keeps the device in step with the server for as long as it runs: it fetches the manifest, downloads what is
 * missing, deletes what is no longer used, and publishes the result in the player store. Playback never waits
 * for it: the player keeps showing what it has, and a start without network plays the last stored content.
 */
function runFor(settings: Settings): () => void {
  const serverUrl = normalizeServerUrl(settings.serverUrl);
  if (!serverUrl) return () => {};
  const { token, orientation, carouselIds, acceptPriority } = settings;
  const player = usePlayer.getState().set;

  let stopped = false;
  let running = false;
  let again = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const abort = new AbortController();

  const schedule = (ms: number) => {
    clearTimeout(timer);
    if (!stopped) timer = setTimeout(requestSync, ms);
  };

  /** Single-flight: a request that arrives during a sync makes it run once more afterwards. */
  function requestSync() {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    sync()
      .then(() => {
        failures = 0;
        schedule(Math.max(10, useSettings.getState().pollSeconds) * 1000);
      })
      .catch((error) => {
        if (stopped) return;
        failures++;
        player({ status: "offline", error: describe(error), progress: null });
        schedule(Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** (failures - 1)));
      })
      .finally(() => {
        running = false;
        if (again && !stopped) {
          again = false;
          requestSync();
        }
      });
  }

  async function sync() {
    const hadContent = usePlayer.getState().manifest !== null;
    player({ status: hadContent ? usePlayer.getState().status : "syncing", error: null });

    const query = manifestQuery(orientation, carouselIds, acceptPriority);
    const manifest = parseManifest(
      await getJson(resolveUrl(serverUrl, `/api/v1/manifest?${query}`), { token, signal: abort.signal }),
    );

    const wanted = wantedItems(manifest);
    let stored = mediaStore ? await mediaStore.keys() : new Set(wanted.map((i) => i.sha256));
    if (mediaStore) {
      const { download } = planSync(wanted, stored);
      let failed: string | null = null;
      player({ progress: download.length ? { done: 0, total: download.length } : null });
      for (const [i, item] of download.entries()) {
        if (stopped) return;
        try {
          // The body is streamed straight into the store; the player is never starved while a big video downloads.
          await mediaStore.put(item.sha256, await request(resolveUrl(serverUrl, item.url), { token, signal: abort.signal, timeoutMs: 30_000 }));
          if (!(await verifyStored(mediaStore, item))) {
            await mediaStore.delete(item.sha256);
            throw new Error(`corrupt download: ${item.id}`);
          }
        } catch (error) {
          if (stopped) return;
          failed = describe(error);
          await mediaStore.delete(item.sha256).catch(() => {});
        }
        player({ progress: { done: i + 1, total: download.length } });
      }
      // Stale media is removed only now, so a half-finished sync never leaves holes in what is playing.
      stored = await mediaStore.keys();
      for (const sha of planSync(wanted, stored).remove) await mediaStore.delete(sha);
      stored = await mediaStore.keys();
      if (failed) player({ error: failed });
    }

    const ready = new Set(wanted.map((i) => i.sha256).filter((sha) => stored.has(sha)));
    persist(manifest);
    player({ manifest, ready, status: "online", progress: null, lastSyncAt: Date.now() });
    if (ready.size < wanted.length) throw new Error(usePlayer.getState().error ?? "some media could not be downloaded");
  }

  // Start from disk so a screen that boots without network still plays.
  const persisted = loadPersisted(orientation);
  if (persisted) {
    const wanted = wantedItems(persisted);
    void (mediaStore ? mediaStore.keys() : Promise.resolve(new Set(wanted.map((i) => i.sha256)))).then((stored) => {
      if (stopped || usePlayer.getState().manifest) return;
      player({ manifest: persisted, ready: new Set(wanted.map((i) => i.sha256).filter((s) => stored.has(s))) });
    });
  } else {
    player({ manifest: null, ready: new Set() });
  }

  const closeSocket = connectUpdates({
    serverUrl,
    token,
    orientation,
    carouselIds,
    acceptPriority,
    onConnection: (live) => player({ live }),
    onUpdate: (version) => {
      if (version !== usePlayer.getState().manifest?.version) requestSync();
    },
  });
  requestSync();

  return () => {
    stopped = true;
    abort.abort();
    clearTimeout(timer);
    closeSocket();
    player({ live: false, status: "idle", progress: null });
  };
}

/** Runs the sync for the current settings and restarts it whenever the server, token or orientation change. */
export function startEngine(): () => void {
  const key = (s: Settings) => `${s.serverUrl}\n${s.token}\n${s.orientation}\n${s.carouselIds.join(",")}\n${s.acceptPriority}`;
  let stop = runFor(useSettings.getState());
  const unsubscribe = useSettings.subscribe((state, previous) => {
    if (key(state) === key(previous)) return;
    stop();
    stop = runFor(state);
  });
  return () => {
    unsubscribe();
    stop();
  };
}
