import { forwardRef, useEffect, useRef } from "react";
import type { PlayItem } from "../core/types";

interface SlideProps {
  item: PlayItem;
  src: string;
  /** Playing (or about to). An inactive slide is only preloaded, hidden behind the current one. */
  active: boolean;
  paused: boolean;
  muted: boolean;
  /** The only slide in the playlist: a video loops and an image just stays. */
  single: boolean;
  /** Initially hidden slides become visible when the transition starts. */
  hidden: boolean;
  /** The media loaded (`true`) or failed to load (`false`); either way the player stops waiting for it. */
  onReady: (ok: boolean) => void;
  /** The slide finished (video ended, image time elapsed) or failed and should be skipped. */
  onDone: () => void;
}

const STALL_CHECK_MS = 4000;
const ERROR_SKIP_MS = 1500;

/** One full-screen piece of content: a video or an image that reports when it is ready and when it is done. */
export const Slide = forwardRef<HTMLDivElement, SlideProps>(function Slide(
  { item, src, active, paused, muted, single, hidden, onReady, onDone },
  ref,
) {
  const video = useRef<HTMLVideoElement>(null);
  const done = useRef(onDone);
  done.current = onDone;

  // React only applies `muted` when the element is created; keep it in step when the setting changes.
  useEffect(() => {
    if (video.current) video.current.muted = muted;
  }, [muted]);

  // Videos: start/stop with `active`, and watch for a stream that silently froze.
  useEffect(() => {
    const el = video.current;
    if (item.type !== "video" || !el) return;
    if (!active || paused) {
      el.pause();
      return;
    }
    let cancelled = false;
    el.play().catch(() => {
      // Sound without a user gesture can be refused; muted playback is always allowed.
      if (cancelled) return;
      el.muted = true;
      el.play().catch(() => done.current());
    });
    let last = el.currentTime;
    const watchdog = setInterval(() => {
      if (el.ended || el.paused) return;
      if (el.currentTime === last) done.current();
      last = el.currentTime;
    }, STALL_CHECK_MS);
    return () => {
      cancelled = true;
      clearInterval(watchdog);
    };
  }, [item.type, active, paused]);

  // Images: stay for their duration, unless alone in the playlist.
  useEffect(() => {
    if (item.type !== "image" || !active || paused || single) return;
    const timer = setTimeout(() => done.current(), item.durationMs);
    return () => clearTimeout(timer);
  }, [item.type, item.durationMs, active, paused, single]);

  const fail = () => {
    if (active) setTimeout(() => done.current(), ERROR_SKIP_MS);
    onReady(false); // let the player stop waiting for it; it is skipped as soon as it becomes active
  };

  return (
    <div ref={ref} className="absolute inset-0 bg-black" style={{ visibility: hidden ? "hidden" : "visible" }}>
      {item.type === "video" ? (
        <video
          ref={video}
          src={src}
          className="h-full w-full object-contain"
          muted={muted}
          playsInline
          preload="auto"
          loop={single}
          disablePictureInPicture
          controls={false}
          onLoadedData={() => onReady(true)}
          onEnded={() => !single && done.current()}
          onError={fail}
        />
      ) : (
        <img src={src} alt="" className="h-full w-full object-contain" draggable={false} onLoad={() => onReady(true)} onError={fail} />
      )}
    </div>
  );
});
