import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@heroui/react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { retainSources, sourceFor } from "../core/media";
import { indexAfter, prevIndex, relocate } from "../core/playlist";
import { PRIORITY_CAROUSEL } from "../core/priority";
import { transitionFrames } from "../core/transitions";
import { contentKey, type PlayItem, type Transition } from "../core/types";
import { t } from "../i18n/es";
import { Screensaver } from "./Screensaver";
import { Slide } from "./Slide";

interface Layer {
  id: number;
  /** Position in the playlist when the layer was created. */
  index: number;
  item: PlayItem;
  src: string;
  active: boolean;
  hidden: boolean;
}

interface PlayerProps {
  playlist: readonly PlayItem[];
  serverUrl: string;
  token: string;
  muted: boolean;
  showControls: boolean;
  showDots: boolean;
  /** Changes when the player must switch to the first item of the (new) playlist now, without waiting for the current one. */
  switchEpoch?: number;
  /** The priority stream could not be played: the app leaves it out for a while. */
  onPriorityFailed?: () => void;
}

const READY_TIMEOUT_MS = 5000;
/** A live stream that did not answer is left out of the loop this long, so one dead camera does not slow every cycle. */
const DEAD_STREAM_MS = 60_000;
/** A live stream connects over the network (and the server may have to start converting it first): it gets longer. */
const STREAM_READY_TIMEOUT_MS = 8000;
const RETRY_MS = 2000;
const CONTROLS_VISIBLE_MS = 4000;
/** Nothing loaded successfully this long after a failure: show the screensaver instead of a frozen black screen. */
const BROKEN_AFTER_MS = 4000;

async function runTransition(incoming: HTMLElement | undefined, outgoing: HTMLElement | undefined, transition: Transition) {
  if (!incoming || !outgoing || transition.type === "none" || transition.durationMs <= 0) return;
  const frames = transitionFrames(transition.type);
  const options: KeyframeAnimationOptions = { duration: transition.durationMs, easing: "ease-in-out", fill: "both" };
  const arriving = incoming.animate(frames.in, options);
  const leaving = outgoing.animate(frames.out, options);
  // `Animation.finished` is missing in old WebViews (Chrome < 84): fall back to the finish event.
  const done = (a: Animation) => a.finished ?? new Promise<unknown>((resolve) => void (a.onfinish = resolve));
  await Promise.all([done(arriving), done(leaving)]).catch(() => {});
  // The arriving layer returns to its normal state (the same as where the animation ended); the leaving one is removed next.
  arriving.cancel();
}

/** Position indicator: one dot per item (a counter when there are too many to draw). */
function Dots({ count, active }: { count: number; active: number }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 z-[5] flex justify-center pb-safe pb-3">
      {count <= 12 ? (
        <div className="flex gap-2 rounded-full bg-black/40 px-3 py-1.5">
          {Array.from({ length: count }, (_, i) => (
            <span key={i} className={`h-2 rounded-full transition-all ${i === active ? "w-4 bg-white" : "w-2 bg-white/45"}`} />
          ))}
        </div>
      ) : (
        <span className="tabular rounded-full bg-black/40 px-3 py-1 text-xs text-white">
          {active + 1} / {count}
        </span>
      )}
    </div>
  );
}

/**
 * Full-screen player with a two-layer buffer: the next item is loaded, decoded and hidden behind the current one,
 * so a change is only the transition. A content update changes what comes *after* the current item and never
 * interrupts it.
 */
export function Player({ playlist, serverUrl, token, muted, showControls, showDots, switchEpoch = 0, onPriorityFailed }: PlayerProps) {
  const priorityFailed = useRef(onPriorityFailed);
  priorityFailed.current = onPriorityFailed;
  /** Set by a takeover change: whether the screen should end up on the priority stream. */
  const wantPriority = useRef<boolean | null>(null);
  const [layers, setLayers] = useState<Layer[]>([]);
  const [paused, setPaused] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(false);
  const [broken, setBroken] = useState(false);
  const brokenTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const layersRef = useRef<Layer[]>([]);
  const playlistRef = useRef(playlist);
  playlistRef.current = playlist;
  const source = useRef({ serverUrl, token });
  source.current = { serverUrl, token };

  const nodes = useRef(new Map<number, HTMLDivElement>());
  const ready = useRef(new Set<number>());
  const failed = useRef(new Set<number>());
  /** contentKey of a stream -> when it may be tried again. */
  const deadUntil = useRef(new Map<string, number>());
  const isDead = (item: PlayItem) => item.type === "stream" && (deadUntil.current.get(contentKey(item)) ?? 0) > Date.now();
  const waiters = useRef(new Map<number, (ok: boolean) => void>());
  const busy = useRef(false);
  const starting = useRef(false);
  const nextId = useRef(1);
  const prepGen = useRef(0);
  const retry = useRef<ReturnType<typeof setTimeout>>(undefined);

  const commit = useCallback((next: Layer[]) => {
    layersRef.current = next;
    setLayers(next);
    retainSources(new Set(next.flatMap((l) => (l.item.type === "stream" ? [] : [l.item.sha256]))));
    for (const set of [ready.current, failed.current]) for (const id of [...set]) if (!next.some((l) => l.id === id)) set.delete(id);
  }, []);

  /** Builds a layer for `index`, skipping items whose file is not available; null when none is playable. */
  const makeLayer = useCallback(async (index: number): Promise<Layer | null> => {
    const list = playlistRef.current;
    let fallback: Layer | null = null;
    for (let k = 0; k < list.length; k++) {
      const i = (index + k) % list.length;
      const item = list[i];
      if (!item) continue;
      const src = await sourceFor(item, source.current.serverUrl, source.current.token);
      if (!src) continue;
      const layer: Layer = { id: nextId.current++, index: i, item, src, active: false, hidden: true };
      // A stream that was just found dead is passed over; if nothing else is playable it is still tried.
      if (isDead(item)) {
        fallback ??= layer;
        continue;
      }
      return layer;
    }
    return fallback;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Loads whatever comes after the current item behind it. */
  const prepareNext = useCallback(async () => {
    const [current, existing] = layersRef.current;
    const list = playlistRef.current;
    if (!current) return;
    // Nothing comes after the item when it is the only one in the playlist (it loops or just stays).
    if (list.length === 0 || (list.length === 1 && list[0]?.key === current.item.key)) {
      if (existing) commit([current]);
      return;
    }
    const index = indexAfter(list, current.item, current.index);
    if (existing && existing.item.key === list[index]?.key) return;
    const generation = ++prepGen.current;
    const layer = await makeLayer(index);
    if (!layer || generation !== prepGen.current || busy.current || layersRef.current[0]?.id !== current.id) return;
    commit([current, layer]);
  }, [commit, makeLayer]);

  /** Resolves true when the layer loaded, false when it failed or took too long. */
  const waitReady = useCallback(
    (id: number, timeoutMs: number): Promise<boolean> =>
      ready.current.has(id)
        ? Promise.resolve(true)
        : failed.current.has(id)
          ? Promise.resolve(false)
          : new Promise<boolean>((resolve) => {
              const timer = setTimeout(() => {
                waiters.current.delete(id);
                resolve(false);
              }, timeoutMs);
              waiters.current.set(id, (ok) => {
                clearTimeout(timer);
                resolve(ok);
              });
            }),
    [],
  );

  const advance = useCallback(async () => {
    if (busy.current) return;
    if (!layersRef.current[0]) return;
    if (!layersRef.current[1]) {
      await prepareNext();
      if (!layersRef.current[1]) {
        // Alone in the playlist, or the next file is not there yet: look again shortly.
        clearTimeout(retry.current);
        if (playlistRef.current.length > 0) retry.current = setTimeout(() => void advance(), RETRY_MS);
        return;
      }
    }
    const [current, next0] = layersRef.current as [Layer, Layer];
    let next = next0;
    busy.current = true;
    // Files that are slow or broken are shown anyway (the slide skips itself); a live stream that is not answering is
    // skipped for this round, so one dead camera does not hold the whole loop.
    let ok = await waitReady(next.id, next.item.type === "stream" ? STREAM_READY_TIMEOUT_MS : READY_TIMEOUT_MS);
    if (!ok && next.item.carouselId === PRIORITY_CAROUSEL) {
      // The takeover does not start: the app leaves it out and the playlist goes back to the normal content.
      busy.current = false;
      priorityFailed.current?.();
      return;
    }
    const list = playlistRef.current;
    for (let tries = 0; !ok && next.item.type === "stream" && tries < list.length; tries++) {
      deadUntil.current.set(contentKey(next.item), Date.now() + DEAD_STREAM_MS);
      const layer = await makeLayer((next.index + 1) % list.length);
      // Nothing else to show (back at the playing item, or only dead streams): the stream gets its chance on screen.
      if (!layer || layer.item.key === current.item.key || layer.item.key === next.item.key) break;
      commit([current, layer]);
      next = layer;
      ok = await waitReady(next.id, next.item.type === "stream" ? STREAM_READY_TIMEOUT_MS : READY_TIMEOUT_MS);
    }
    const outgoing = nodes.current.get(current.id);
    const incoming = nodes.current.get(next.id);
    if (outgoing) outgoing.style.zIndex = "1";
    if (incoming) {
      incoming.style.zIndex = "2";
      incoming.style.visibility = "visible";
    }
    commit([{ ...current, active: false }, { ...next, active: true, hidden: false }]);
    await runTransition(incoming, outgoing, next.item.transition);
    commit([{ ...next, active: true, hidden: false }]);
    busy.current = false;
    // A takeover change arrived while this was running and it ended up on the wrong side of it: change over again.
    const wanted = wantPriority.current;
    if (wanted !== null && (next.item.carouselId === PRIORITY_CAROUSEL) !== wanted) void advance();
    else {
      wantPriority.current = null;
      void prepareNext();
    }
  }, [commit, prepareNext, waitReady]);

  const jump = useCallback(
    async (delta: 1 | -1) => {
      setPaused(false);
      if (busy.current) return;
      const current = layersRef.current[0];
      const list = playlistRef.current;
      if (!current || list.length < 2) return;
      if (delta === 1) return advance();
      prepGen.current++;
      const layer = await makeLayer(prevIndex(relocate(list, current.item, current.index), list.length));
      if (!layer || busy.current) return;
      commit([current, layer]);
      await advance();
    },
    [advance, commit, makeLayer],
  );

  // First start, and every content update.
  useEffect(() => {
    if (playlist.length === 0) {
      if (!busy.current) commit([]);
      return;
    }
    if (layersRef.current.length === 0) {
      if (starting.current) return;
      starting.current = true;
      void makeLayer(0)
        .then((layer) => {
          if (!layer || layersRef.current.length > 0) return;
          commit([{ ...layer, active: true, hidden: false }]);
          return prepareNext();
        })
        .finally(() => (starting.current = false));
      return;
    }
    if (!busy.current) void prepareNext();
  }, [playlist, commit, makeLayer, prepareNext]);

  // A priority started (saying "now") or ended: move to the first item of the new playlist right away.
  const firstEpoch = useRef(switchEpoch);
  useEffect(() => {
    if (switchEpoch === firstEpoch.current) return;
    firstEpoch.current = switchEpoch;
    wantPriority.current = playlistRef.current[0]?.carouselId === PRIORITY_CAROUSEL;
    // Whatever was being prepared is for the old playlist.
    prepGen.current++;
    if (layersRef.current.length > 1 && !busy.current) commit([layersRef.current[0] as Layer]);
    void advance();
  }, [switchEpoch, advance, commit]);

  useEffect(
    () => () => {
      clearTimeout(retry.current);
      clearTimeout(brokenTimer.current);
      retainSources(new Set());
    },
    [],
  );

  // Controls: shown for a few seconds after a tap, only if enabled in settings.
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const poke = () => {
    if (!showControls) return;
    setControlsVisible(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setControlsVisible(false), CONTROLS_VISIBLE_MS);
  };
  useEffect(() => () => clearTimeout(hideTimer.current), []);

  const liveLayer = layers.find((l) => l.active);
  const position = liveLayer ? relocate(playlist, liveLayer.item, liveLayer.index) : 0;
  const only = playlist.length === 1 ? playlist[0] : undefined;
  const single = playlist.length < 2;

  return (
    <div className="fixed inset-0 overflow-hidden bg-black" onPointerDown={poke}>
      {layers.map((layer, position) => (
        <Slide
          key={layer.id}
          ref={(el) => {
            if (el) nodes.current.set(layer.id, el);
            else nodes.current.delete(layer.id);
          }}
          item={layer.item}
          src={layer.src}
          active={layer.active}
          paused={paused && position === 0}
          muted={muted}
          single={only?.key === layer.item.key}
          hidden={layer.hidden}
          onReady={(ok) => {
            if (ok) {
              clearTimeout(brokenTimer.current);
              brokenTimer.current = undefined;
              setBroken(false);
            } else if (!brokenTimer.current) {
              // One bad file among good ones is skipped quietly: the next one loading clears this timer.
              brokenTimer.current = setTimeout(() => setBroken(true), BROKEN_AFTER_MS);
            }
            (ok ? ready.current : failed.current).add(layer.id);
            if (layer.item.type === "stream") {
              if (ok) deadUntil.current.delete(contentKey(layer.item));
              else deadUntil.current.set(contentKey(layer.item), Date.now() + DEAD_STREAM_MS);
            }
            if (!ok && layer.item.carouselId === PRIORITY_CAROUSEL) priorityFailed.current?.();
            waiters.current.get(layer.id)?.(ok);
            waiters.current.delete(layer.id);
          }}
          onDone={() => {
            if (layersRef.current[0]?.id === layer.id) void advance();
          }}
        />
      ))}

      {showDots && playlist.length > 1 ? <Dots count={playlist.length} active={position} /> : null}
      {broken ? <Screensaver message={t.player.broken} /> : null}

      {showControls && controlsVisible ? (
        <div className={`absolute inset-x-0 bottom-0 z-10 flex justify-center gap-3 pb-safe pt-6 ${showDots ? "pb-10" : "pb-6"}`}>
          <Button isIconOnly size="lg" variant="secondary" aria-label={t.player.previous} isDisabled={single} onPress={() => void jump(-1)}>
            <ChevronLeft aria-hidden />
          </Button>
          <Button isIconOnly size="lg" variant="secondary" aria-label={paused ? t.player.play : t.player.pause} onPress={() => setPaused((p) => !p)}>
            {paused ? <Play aria-hidden /> : <Pause aria-hidden />}
          </Button>
          <Button isIconOnly size="lg" variant="secondary" aria-label={t.player.next} isDisabled={single} onPress={() => void jump(1)}>
            <ChevronRight aria-hidden />
          </Button>
        </div>
      ) : null}
    </div>
  );
}
