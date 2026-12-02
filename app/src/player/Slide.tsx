import { forwardRef, useEffect, useRef } from "react";
import type { PlayItem } from "../core/types";
import { openStream, type StreamHandle } from "./hls";

interface SlideProps {
  item: PlayItem;
  src: string;
  /** Playing (or about to). An inactive slide is only preloaded, hidden behind the current one. */
  active: boolean;
  paused: boolean;
  muted: boolean;
  /** The only slide in the playlist: a video loops, and an image or a live stream just stays. */
  single: boolean;
  /** Initially hidden slides become visible when the transition starts. */
  hidden: boolean;
  /** The media loaded (`true`) or failed to load (`false`); either way the player stops waiting for it. */
  onReady: (ok: boolean) => void;
  /** The slide finished (video ended, image or stream time elapsed) or failed and should be skipped. */
  onDone: () => void;
}

const STALL_CHECK_MS = 4000;
/** A live stream may stall a little longer than a file (the network, a source hiccup) before it is given up. */
const STREAM_STALL_MS = 12_000;
/** From the moment it is on screen: a stream that has not started by then is skipped. */
const STREAM_START_MS = 15_000;
const ERROR_SKIP_MS = 1500;

/** One full-screen piece of content: a video, an image or a live stream, reporting when it is ready and when it is done. */
export const Slide = forwardRef<HTMLDivElement, SlideProps>(function Slide(
  { item, src, active, paused, muted, single, hidden, onReady, onDone },
  ref,
) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<StreamHandle | null>(null);
  const started = useRef(false);
  const done = useRef(onDone);
  done.current = onDone;
  const isStream = item.type === "stream";
  const playsVideo = item.type === "video" || isStream;

  const fail = () => {
    if (active) setTimeout(() => done.current(), ERROR_SKIP_MS);
    onReady(false); // let the player stop waiting for it; it is skipped as soon as it becomes active
  };
  const failRef = useRef(fail);
  failRef.current = fail;
  const readyRef = useRef(onReady);
  readyRef.current = onReady;

  // React only applies `muted` when the element is created; keep it in step when the setting changes.
  useEffect(() => {
    if (video.current) video.current.muted = muted;
  }, [muted]);

  // A live stream is opened while it waits hidden (so it is ready when its turn comes) and closed when it leaves.
  useEffect(() => {
    const el = video.current;
    if (!isStream || !el) return;
    started.current = false;
    const handle = openStream(el, src, {
      onReady: () => {
        started.current = true;
        readyRef.current(true);
      },
      onFail: () => failRef.current(),
    });
    stream.current = handle;
    return () => {
      handle.destroy();
      stream.current = null;
    };
  }, [isStream, src]);

  // Videos and streams: start/stop with `active`, and watch for one that silently froze.
  useEffect(() => {
    const el = video.current;
    if (!playsVideo || !el) return;
    if (!active || paused) {
      el.pause();
      return;
    }
    // It waited hidden: a live stream has fallen behind real time, so it jumps to the live edge as it appears.
    if (isStream) stream.current?.goLive();
    let cancelled = false;
    el.play().catch(() => {
      // Sound without a user gesture can be refused; muted playback is always allowed.
      if (cancelled) return;
      el.muted = true;
      el.play().catch(() => done.current());
    });
    let last = el.currentTime;
    let stalledFor = 0;
    const limit = isStream ? STREAM_STALL_MS : STALL_CHECK_MS;
    const watchdog = setInterval(() => {
      if (el.ended || el.paused) return;
      if (el.currentTime === last) {
        stalledFor += STALL_CHECK_MS;
        // A stream that froze counts as failed (so a priority one is given up); a file is just moved past.
        if (stalledFor >= limit) isStream ? failRef.current() : done.current();
      } else {
        stalledFor = 0;
      }
      last = el.currentTime;
    }, STALL_CHECK_MS);
    // A stream that never starts must not hold the screen: give it a while, then move on.
    const startTimer = isStream ? setTimeout(() => !started.current && failRef.current(), STREAM_START_MS) : undefined;
    return () => {
      cancelled = true;
      clearInterval(watchdog);
      clearTimeout(startTimer);
    };
  }, [playsVideo, isStream, active, paused]);

  // Images and streams: stay for their duration, unless alone in the playlist (then they stay).
  useEffect(() => {
    if (item.type === "video" || !active || paused || single) return;
    const timer = setTimeout(() => done.current(), item.durationMs);
    return () => clearTimeout(timer);
  }, [item.type, item.durationMs, active, paused, single]);

  return (
    <div ref={ref} data-kind={item.type} className="absolute inset-0 bg-black" style={{ visibility: hidden ? "hidden" : "visible" }}>
      {item.type === "image" ? (
        <img src={src} alt="" className="h-full w-full object-contain" draggable={false} onLoad={() => onReady(true)} onError={fail} />
      ) : (
        <video
          ref={video}
          // A live stream is attached by openStream (hls.js feeds the element itself); a file just has its source.
          src={isStream ? undefined : src}
          className="h-full w-full object-contain"
          muted={muted}
          playsInline
          preload="auto"
          loop={single && item.type === "video"}
          disablePictureInPicture
          controls={false}
          onLoadedData={isStream ? undefined : () => onReady(true)}
          onEnded={() => !single && done.current()}
          onError={isStream ? undefined : fail}
        />
      )}
    </div>
  );
});
