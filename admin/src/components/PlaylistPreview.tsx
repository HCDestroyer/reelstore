import { useEffect, useRef, useState } from "react";
import { Button, Modal, type UseOverlayStateReturn } from "@heroui/react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { mediaUrl } from "../api";
import { previewSeconds } from "../library";
import { fmt, t } from "../i18n/es";
import type { CarouselOrientation, MediaBrief } from "../types";
import { Thumb } from "./Thumb";

export interface PreviewItem {
  media: MediaBrief | null;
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

function Player({ orientation, items }: Pick<Props, "orientation" | "items">) {
  // Files that were deleted cannot be shown; the real screens skip them too.
  const playable = items.filter((i): i is { media: MediaBrief; durationMs?: number } => i.media !== null);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const count = playable.length;
  const current = playable[index];

  const go = (delta: number) => setIndex((i) => (i + delta + count) % count);

  // Images stay for their time (the playlist's, or 10 s like the screens' default); videos tell when they end.
  useEffect(() => {
    if (!current || current.media.type !== "image" || paused || count < 2) return;
    const timer = setTimeout(() => setIndex((i) => (i + 1) % count), previewSeconds(current.durationMs) * 1000);
    return () => clearTimeout(timer);
  }, [current, paused, count]);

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
          <div key={`${index}-${current.media.id}`} className="preview-fade absolute inset-0">
            {current.media.type === "image" ? (
              <img src={mediaUrl(current.media)} alt={current.media.name} className="h-full w-full object-contain" />
            ) : (
              <video
                ref={video}
                src={mediaUrl(current.media)}
                className="h-full w-full object-contain"
                autoPlay
                muted
                playsInline
                loop={count === 1}
                onEnded={() => count > 1 && go(1)}
              />
            )}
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
        {playable.map((item, i) => (
          <li key={`${i}-${item.media.id}`}>
            <button
              type="button"
              onClick={() => setIndex(i)}
              aria-current={i === index ? "true" : undefined}
              className={`flex w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 text-left ${i === index ? "bg-[var(--surface-secondary)]" : "hover:bg-[var(--surface-secondary)]"}`}
            >
              <span className="tabular w-5 text-center text-xs text-[var(--muted)]">{i + 1}</span>
              <Thumb media={item.media} className="h-9 w-16 shrink-0" />
              <span className="min-w-0 flex-1 truncate text-sm">{item.media.name}</span>
              <span className="tabular text-xs text-[var(--muted)]">
                {item.media.type === "video" ? t.preview.video : fmt(t.preview.seconds, { n: previewSeconds(item.durationMs) })}
              </span>
            </button>
          </li>
        ))}
      </ol>
      <p className="text-xs text-[var(--muted)]">{t.preview.help}</p>
    </div>
  );
}
