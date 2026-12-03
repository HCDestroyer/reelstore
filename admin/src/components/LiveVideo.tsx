import { useEffect, useRef } from "react";
import type Hls from "hls.js";
import { t } from "../i18n/es";
import { blockedByMixedContent, explainHlsError, isHlsAddress } from "../streams";

export type LiveState = "connecting" | "playing" | "error";

interface Props {
  /** The address to play: an HLS playlist (played with hls.js, loaded only when needed) or a plain video URL. */
  src: string;
  className?: string;
  controls?: boolean;
  onState?: (state: LiveState, detail?: string) => void;
}

/** A live stream in a `<video>`, muted and autoplaying; reports connecting / playing / error. */
export function LiveVideo({ src, className, controls = false, onState }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const report = useRef(onState);
  report.current = onState;

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    let hls: Hls | null = null;
    let destroyed = false;
    const set = (state: LiveState, detail?: string) => {
      if (!destroyed) report.current?.(state, detail);
    };
    if (blockedByMixedContent(location.protocol, src)) {
      set("error", t.preview.mixedContent);
      return;
    }
    set("connecting");
    const onPlaying = () => set("playing");
    const onCanPlay = () => void el.play().catch(() => {});
    const onError = () => set("error", el.error?.message || "error del reproductor");
    el.addEventListener("playing", onPlaying);
    el.addEventListener("canplay", onCanPlay);
    el.addEventListener("error", onError);

    (async () => {
      if (!isHlsAddress(src)) {
        el.src = src;
        return;
      }
      // hls.js is large; it is only downloaded when a stream is actually opened.
      const HlsClass = (await import("hls.js")).default;
      if (destroyed) return;
      if (HlsClass.isSupported()) {
        hls = new HlsClass({ lowLatencyMode: true, manifestLoadingMaxRetry: 2, levelLoadingMaxRetry: 3, fragLoadingMaxRetry: 3 });
        hls.on(HlsClass.Events.ERROR, (_event, data) => {
          if (data.fatal) set("error", explainHlsError(data.type, data.details));
        });
        hls.loadSource(src);
        hls.attachMedia(el);
      } else if (el.canPlayType("application/vnd.apple.mpegurl")) {
        el.src = src;
      } else {
        set("error", "este navegador no reproduce HLS");
      }
    })().catch((e) => set("error", String(e?.message ?? e)));

    return () => {
      destroyed = true;
      el.removeEventListener("playing", onPlaying);
      el.removeEventListener("canplay", onCanPlay);
      el.removeEventListener("error", onError);
      hls?.destroy();
      el.removeAttribute("src");
      el.load(); // closes the connection
    };
  }, [src]);

  return <video ref={video} autoPlay muted playsInline controls={controls} className={className} />;
}
