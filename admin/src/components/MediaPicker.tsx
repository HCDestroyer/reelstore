import { useMemo, useState } from "react";
import { SearchField } from "@heroui/react";
import { filterMedia, type CategoryView } from "../library";
import { t } from "../i18n/es";
import type { Category, Media } from "../types";
import { Thumb } from "./Thumb";

interface Props {
  media: readonly Media[];
  categories: readonly Category[];
  onPick: (media: Media) => void;
}

/** A small library browser for the playlist editor: search, a category filter, and a grid to tap. */
export function MediaPicker({ media, categories, onPick }: Props) {
  const [search, setSearch] = useState("");
  const [view, setView] = useState<CategoryView>("all");
  const shown = useMemo(() => filterMedia(media, { search, type: "all", view, sort: "name" }), [media, search, view]);
  const chip = (label: string, value: CategoryView, active: boolean) => (
    <button
      key={label}
      type="button"
      aria-pressed={active}
      onClick={() => setView(value)}
      className={`cursor-pointer rounded-full px-3 py-1 text-xs font-medium whitespace-nowrap ${active ? "bg-[var(--accent)] text-[var(--accent-foreground)]" : "bg-[var(--surface)] text-[var(--muted)]"}`}
    >
      {label}
    </button>
  );
  const mineCategories = categories.filter((c) => media.some((m) => m.mine && m.categoryId === c.id));

  return (
    <div className="flex flex-col gap-2 rounded-xl bg-[var(--surface-secondary)] p-2">
      <SearchField value={search} onChange={setSearch} aria-label={t.editor.librarySearch}>
        <SearchField.Group>
          <SearchField.SearchIcon />
          <SearchField.Input placeholder={t.editor.librarySearch} />
          <SearchField.ClearButton />
        </SearchField.Group>
      </SearchField>
      {mineCategories.length > 0 || media.some((m) => !m.mine) ? (
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {chip(t.media.all, "all", view === "all")}
          {mineCategories.map((c) => chip(c.name, { category: c.id }, typeof view === "object" && view.category === c.id))}
          {chip(t.media.uncategorized, "uncategorized", view === "uncategorized")}
          {media.some((m) => !m.mine) ? chip(t.media.shared, "shared", view === "shared") : null}
        </div>
      ) : null}
      {shown.length === 0 ? (
        <p className="px-1 py-2 text-sm text-[var(--muted)]">{t.editor.libraryNone}</p>
      ) : (
        <div className="grid max-h-60 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4">
          {shown.map((m) => (
            <button key={m.id} type="button" title={m.name} aria-label={`${t.editor.add}: ${m.name}`} className="cursor-pointer text-left" onClick={() => onPick(m)}>
              <Thumb media={m} className="aspect-video w-full" />
              <span className="block truncate text-xs">{m.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
