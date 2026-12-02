import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@heroui/react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { retainSources, sourceFor } from "../core/media";
import { indexAfter, prevIndex, relocate } from "../core/playlist";
import { transitionFrames } from "../core/transitions";
import type { PlayItem, Transition } from "../core/types";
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
}

const READY_TIMEOUT_MS = 5000;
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
  await Promise.all([arriving.finished, leaving.finished]).catch(() => {});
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
export function Player({ playlist, serverUrl, token, muted, showControls, showDots }: PlayerProps) {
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
  const waiters = useRef(new Map<number, () => void>());
  const busy = useRef(false);
  const starting = useRef(false);
  const nextId = useRef(1);
  const prepGen = useRef(0);
  const retry = useRef<ReturnType<typeof setTimeout>>(undefined);

  const commit = useCallback((next: Layer[]) => {
    layersRef.current = next;
    setLayers(next);
    retainSources(new Set(next.map((l) => l.item.sha256)));
    for (const id of [...ready.current]) if (!next.some((l) => l.id === id)) ready.current.delete(id);
  }, []);

  /** Builds a layer for `index`, skipping items whose file is not available; null when none is playable. */
  const makeLayer = useCallback(async (index: number): Promise<Layer | null> => {
    const list = playlistRef.current;
    for (let k = 0; k < list.length; k++) {
      const i = (index + k) % list.length;
      const item = list[i];
      if (!item) continue;
      const src = await sourceFor(item, source.current.serverUrl, source.current.token);
      if (src) return { id: nextId.current++, index: i, item, src, active: false, hidden: true };
    }
    return null;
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

  const waitReady = useCallback(
    (id: number) =>
      ready.current.has(id)
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            const timer = setTimeout(() => {
              waiters.current.delete(id);
              resolve(); // too slow: show it anyway, the slide skips itself if it turns out broken
            }, READY_TIMEOUT_MS);
            waiters.current.set(id, () => {
              clearTimeout(timer);
              resolve();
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
    const [current, next] = layersRef.current as [Layer, Layer];
    busy.current = true;
    await waitReady(next.id);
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
    void prepareNext();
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
            ready.current.add(layer.id);
            waiters.current.get(layer.id)?.();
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
