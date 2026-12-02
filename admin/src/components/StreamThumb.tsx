import { Radio } from "lucide-react";
import { t } from "../i18n/es";
import type { StreamBrief } from "../types";

/** A live stream has no picture to show, so it gets a tile with its name and an "on air" mark. */
export function StreamThumb({ stream, className = "" }: { stream: Pick<StreamBrief, "name">; className?: string }) {
  return (
    <div className={`relative grid place-items-center overflow-hidden rounded-lg bg-[var(--surface-secondary)] ${className}`} title={stream.name}>
      <Radio size={18} aria-hidden className="text-[var(--accent)]" />
      <span className="absolute top-1 left-1 rounded bg-[var(--danger)] px-1 text-[9px] leading-4 font-bold text-white">{t.editor.liveBadge}</span>
    </div>
  );
}
