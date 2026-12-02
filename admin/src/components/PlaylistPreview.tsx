import { useEffect, useRef, useState } from "react";
import { Button, Modal, type UseOverlayStateReturn } from "@heroui/react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { mediaUrl } from "../api";
import { previewSeconds } from "../library";
import { fmt, t } from "../i18n/es";
import type { CarouselOrientation, MediaBrief, StreamBrief } from "../types";
import { LiveVideo } from "./LiveVideo";
import { StreamThumb } from "./StreamThumb";
import { Thumb } from "./Thumb";

/** One step of a preview: a file, or a live stream (with the address to play it from, when the viewer may know it). */
export interface PreviewItem {
  media: MediaBrief | null;
  stream?: StreamBrief | null;
  /** Where to play the stream from; null when it cannot be previewed. */
  playUrl?: string | null;
  durationMs?: number;
}

interface Props {
  state: UseOverlayStateReturn;
  name: string;
  orientation: CarouselOrientation;
  items: readonly PreviewItem[];
}

/** Plays a playlist inside the panel, in a frame with the shape of the screen it targets, looping like a real screen. */
export function PlaylistPreview({ state, name, orientation, items }: Props) {
  return (
    <Modal state={state}>
      <Modal.Backdrop>
        <Modal.Container size="lg" scroll="inside">
          <Modal.Dialog>
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Heading>{`${t.preview.title}: ${name}`}</Modal.Heading>
            </Modal.Header>
            <Modal.Body>{state.isOpen ? <Player orientation={orientation} items={items} /> : null}</Modal.Body>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}

type Playable = PreviewItem & ({ media: MediaBrief } | { stream: StreamBrief });

function Player({ orientation, items }: Pick<Props, "orientation" | "items">) {
  // Files that were deleted cannot be shown; the real screens skip them too.
  const playable = items.filter((i): i is Playable => i.media !== null || (i.stream ?? null) !== null);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const count = playable.length;
  const current = playable[index];
  const currentStream = current?.stream ?? null;
  const currentFile = current?.media ?? null;

  const go = (delta: number) => setIndex((i) => (i + delta + count) % count);

  // Images and streams stay for their time (the playlist's, or 10 s like the screens' default); videos tell when they end.
  useEffect(() => {
    if (!current || paused || count < 2) return;
    if (currentFile?.type === "video") return;
    const timer = setTimeout(() => setIndex((i) => (i + 1) % count), previewSeconds(current.durationMs) * 1000);
    return () => clearTimeout(timer);
  }, [current, currentFile, paused, count]);

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    if (paused) el.pause();
    else void el.play().catch(() => {});
  }, [paused, index]);

  if (count === 0) return <p className="py-8 text-center text-sm text-[var(--muted)]">{t.preview.empty}</p>;
  const portrait = orientation === "portrait";

  return (
    <div className="flex flex-col gap-4">
      <div className={`relative mx-auto w-full overflow-hidden rounded-xl bg-black ${portrait ? "aspect-[9/16] max-h-[55dvh] w-auto" : "aspect-video"}`}>
        {current ? (
          // The key restarts the fade for every item, so each change is visible.
          <div key={`${index}-${currentFile?.id ?? currentStream?.id}`} className="preview-fade absolute inset-0">
            {currentStream ? (
              current.playUrl ? (
                <LiveVideo src={current.playUrl} className="h-full w-full object-contain" />
              ) : (
                <div className="grid h-full w-full place-items-center px-4 text-center text-sm text-white/80">{t.preview.noPreview}</div>
              )
            ) : currentFile?.type === "image" ? (
              <img src={mediaUrl(currentFile)} alt={currentFile.name} className="h-full w-full object-contain" />
            ) : currentFile ? (
              <video
                ref={video}
                src={mediaUrl(currentFile)}
                className="h-full w-full object-contain"
                autoPlay
                muted
                playsInline
                loop={count === 1}
                onEnded={() => count > 1 && go(1)}
              />
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="flex items-center justify-center gap-3">
        <Button isIconOnly variant="secondary" aria-label={t.preview.previous} isDisabled={count < 2} onPress={() => go(-1)}>
          <ChevronLeft aria-hidden />
        </Button>
        <Button isIconOnly variant="secondary" aria-label={paused ? t.preview.play : t.preview.pause} onPress={() => setPaused((p) => !p)}>
          {paused ? <Play aria-hidden /> : <Pause aria-hidden />}
        </Button>
        <Button isIconOnly variant="secondary" aria-label={t.preview.next} isDisabled={count < 2} onPress={() => go(1)}>
          <ChevronRight aria-hidden />
        </Button>
      </div>
      <p className="tabular text-center text-xs text-[var(--muted)]" aria-live="polite">
        {fmt(t.preview.item, { n: index + 1, total: count })}
      </p>

      <ol className="flex flex-col gap-1">
        {playable.map((item, i) => {
          const file = item.media;
          const live = item.stream ?? null;
          return (
            <li key={`${i}-${file?.id ?? live?.id}`}>
              <button
                type="button"
                onClick={() => setIndex(i)}
                aria-current={i === index ? "true" : undefined}
                className={`flex w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 text-left ${i === index ? "bg-[var(--surface-secondary)]" : "hover:bg-[var(--surface-secondary)]"}`}
              >
                <span className="tabular w-5 text-center text-xs text-[var(--muted)]">{i + 1}</span>
                {live ? <StreamThumb stream={live} className="h-9 w-16 shrink-0" /> : file ? <Thumb media={file} className="h-9 w-16 shrink-0" /> : null}
                <span className="min-w-0 flex-1 truncate text-sm">{live?.name ?? file?.name}</span>
                <span className="tabular text-xs text-[var(--muted)]">
                  {file?.type === "video" ? t.preview.video : fmt(t.preview.seconds, { n: previewSeconds(item.durationMs) })}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <p className="text-xs text-[var(--muted)]">{t.preview.help}</p>
    </div>
  );
}
