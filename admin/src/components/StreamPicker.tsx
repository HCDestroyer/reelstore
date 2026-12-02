import { Button, Chip } from "@heroui/react";
import { Plus, Radio } from "lucide-react";
import { t } from "../i18n/es";
import type { Stream } from "../types";

/** The streams a playlist can use, to add one as an item. */
export function StreamPicker({ streams, onPick }: { streams: readonly Stream[]; onPick: (stream: Stream) => void }) {
  if (streams.length === 0) return <p className="rounded-xl bg-[var(--surface-secondary)] p-3 text-sm text-[var(--muted)]">{t.editor.streamsEmpty}</p>;
  return (
    <ul className="flex max-h-60 flex-col gap-1.5 overflow-y-auto rounded-xl bg-[var(--surface-secondary)] p-2">
      {streams.map((s) => (
        <li key={s.id} className="flex items-center gap-2 rounded-lg bg-[var(--surface)] px-2 py-1.5">
          <Radio size={16} aria-hidden className="shrink-0 text-[var(--accent)]" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{s.name}</span>
          <Chip size="sm">{s.protocol ? t.streams.proto[s.protocol] : "?"}</Chip>
          <Button size="sm" variant="secondary" aria-label={`${t.editor.addStream}: ${s.name}`} onPress={() => onPick(s)}>
            <Plus size={14} aria-hidden />
            {t.editor.add}
          </Button>
        </li>
      ))}
    </ul>
  );
}
