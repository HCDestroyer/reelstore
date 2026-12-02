import type Hls from "hls.js";

export interface StreamHandle {
  /** Jumps to the live edge: a stream that waited hidden has fallen behind real time. */
  goLive(): void;
  destroy(): void;
}

export interface StreamCallbacks {
  /** Enough data to start showing it. */
  onReady(): void;
  /** It cannot be played (and recovering did not work); the player skips it. */
  onFail(reason: string): void;
}

/** Whether an address is an HLS playlist (the HLS library and the native player are for those; anything else is a plain video URL). */
export function isHlsAddress(address: string): boolean {
  try {
    return /\.m3u8$/i.test(new URL(address, "http://placeholder.invalid").pathname);
  } catch {
    return false;
  }
}

export type FatalKind = "network" | "media" | "other";

/**
 * What to do when the HLS library reports a fatal error: a lost network is retried and a decoding hiccup recovered, a few
 * times; after that (or for anything else) the stream is given up so the loop moves on instead of freezing.
 */
export function recoveryAction(kind: FatalKind, attempts: number, max = 3): "retry" | "recover" | "fail" {
  if (attempts >= max) return "fail";
  if (kind === "network") return "retry";
  if (kind === "media") return "recover";
  return "fail";
}

/**
 * Connects a live stream to a `<video>`. HLS goes through hls.js (loaded only when a stream is first needed, so playlists
 * without streams do not pay for it), or through the engine's own HLS support where hls.js cannot run; any other address
 * is handed to the element as a plain video URL.
 */
export function openStream(video: HTMLVideoElement, src: string, callbacks: StreamCallbacks): StreamHandle {
  let hls: Hls | null = null;
  let destroyed = false;
  let announced = false;
  let attempts = 0;

  const ready = () => {
    if (announced || destroyed) return;
    announced = true;
    callbacks.onReady();
  };
  const fail = (reason: string) => {
    if (destroyed) return;
    callbacks.onFail(reason);
  };

  video.addEventListener("canplay", ready);
  video.addEventListener("error", () => fail(video.error?.message || "the video element reported an error"));

  const goNative = () => {
    video.src = src;
  };

  async function start() {
    if (!isHlsAddress(src)) return goNative();
    let HlsClass: typeof Hls;
    try {
      HlsClass = (await import("hls.js")).default;
    } catch {
      // The library could not be loaded (offline first start of a chunk): the engine's own HLS support is the last resort.
      return video.canPlayType("application/vnd.apple.mpegurl") ? goNative() : fail("the HLS player could not be loaded");
    }
    if (destroyed) return;
    if (!HlsClass.isSupported()) {
      return video.canPlayType("application/vnd.apple.mpegurl") ? goNative() : fail("this device cannot play HLS");
    }
    hls = new HlsClass({
      lowLatencyMode: true,
      liveSyncDurationCount: 3,
      liveMaxLatencyDurationCount: 8,
      maxBufferLength: 20,
      manifestLoadingMaxRetry: 2,
      levelLoadingMaxRetry: 3,
      fragLoadingMaxRetry: 3,
    });
    hls.on(HlsClass.Events.FRAG_BUFFERED, () => (attempts = 0)); // it is flowing again: the next hiccup starts a fresh count
    hls.on(HlsClass.Events.ERROR, (_event, data) => {
      if (!data.fatal) return;
      const kind: FatalKind = data.type === HlsClass.ErrorTypes.NETWORK_ERROR ? "network" : data.type === HlsClass.ErrorTypes.MEDIA_ERROR ? "media" : "other";
      const action = recoveryAction(kind, attempts++);
      if (action === "retry") hls?.startLoad();
      else if (action === "recover") hls?.recoverMediaError();
      else fail(`${data.type}: ${data.details}`);
    });
    hls.loadSource(src);
    hls.attachMedia(video);
  }
  void start();

  return {
    goLive() {
      try {
        if (hls?.liveSyncPosition) video.currentTime = hls.liveSyncPosition;
        else if (video.seekable.length > 0) video.currentTime = video.seekable.end(video.seekable.length - 1);
      } catch {
        // Not seekable yet (still loading): it will start at the live edge anyway.
      }
    },
    destroy() {
      destroyed = true;
      video.removeEventListener("canplay", ready);
      hls?.destroy();
      hls = null;
      video.removeAttribute("src");
      video.load(); // releases the connection
    },
  };
}
