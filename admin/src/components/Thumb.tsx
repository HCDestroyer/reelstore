import { Film } from "lucide-react";
import { mediaUrl } from "../api";
import type { Media } from "../types";

/** Small preview of a stored file: the image itself, or the first frame of a video. */
export function Thumb({ media, className = "" }: { media: Pick<Media, "id" | "filename" | "type">; className?: string }) {
  const src = mediaUrl(media);
  return (
    <div className={`relative overflow-hidden rounded-lg bg-[var(--surface-secondary)] ${className}`}>
      {media.type === "image" ? (
        <img src={src} alt="" loading="lazy" className="h-full w-full object-cover" />
      ) : (
        <>
          {/* #t=0.1 makes the browser decode a frame to show without playing. */}
          <video src={`${src}#t=0.1`} preload="metadata" muted playsInline className="h-full w-full object-cover" />
          <Film size={16} aria-hidden className="absolute right-1 bottom-1 text-white drop-shadow" />
        </>
      )}
    </div>
  );
}
