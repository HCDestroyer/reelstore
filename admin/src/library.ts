import type { Media } from "./types";

/** Which part of the library is being looked at. */
export type CategoryView = "all" | "uncategorized" | "shared" | { category: string };

export type MediaSort = "new" | "name" | "size";
export type TypeFilter = "all" | "video" | "image";

export interface LibraryQuery {
  search: string;
  type: TypeFilter;
  view: CategoryView;
  sort: MediaSort;
}

/** Applies the search box, the type filter, the category view and the sort order, without touching the input. */
export function filterMedia(media: readonly Media[], query: LibraryQuery): Media[] {
  const needle = query.search.trim().toLowerCase();
  const out = media.filter((m) => {
    if (query.type !== "all" && m.type !== query.type) return false;
    if (needle && !`${m.name} ${m.filename}`.toLowerCase().includes(needle)) return false;
    const { view } = query;
    if (view === "all") return true;
    if (view === "uncategorized") return m.mine && m.categoryId === null;
    if (view === "shared") return !m.mine;
    return m.mine && m.categoryId === view.category;
  });
  const by: Record<MediaSort, (a: Media, b: Media) => number> = {
    new: (a, b) => b.uploadedAt.localeCompare(a.uploadedAt),
    name: (a, b) => a.name.localeCompare(b.name, "es", { sensitivity: "base", numeric: true }),
    size: (a, b) => b.size - a.size,
  };
  return out.sort(by[query.sort]);
}

/** How many files each view has, for the counters next to the category chips. */
export function countViews(media: readonly Media[]) {
  const perCategory = new Map<string, number>();
  let uncategorized = 0;
  let shared = 0;
  for (const m of media) {
    if (!m.mine) shared++;
    else if (m.categoryId === null) uncategorized++;
    else perCategory.set(m.categoryId, (perCategory.get(m.categoryId) ?? 0) + 1);
  }
  return { all: media.length, uncategorized, shared, perCategory };
}

/** Only the files the person owns can be moved, shared or deleted in bulk; the rest are skipped, and counted. */
export function splitManageable(media: readonly Media[], ids: ReadonlySet<string>) {
  const picked = media.filter((m) => ids.has(m.id));
  const mine = picked.filter((m) => m.canManage);
  return { mine, skipped: picked.length - mine.length };
}

/** "3 min", "45 s": how long an item shows in a preview (images use their duration, videos their own length). */
export const previewSeconds = (durationMs: number | undefined, fallbackMs = 10_000): number =>
  Math.max(1, Math.round((durationMs ?? fallbackMs) / 1000));

export type MediaNotice = { kind: "checking" | "converting" | "failed" | "unavailable" | "converted" | "alpha"; note?: string } | null;

/** What a person should know about a video's file: it is being converted, the conversion failed, there is no ffmpeg to do it, or what it was converted from. */
export function mediaNotice(m: Pick<Media, "type" | "processing" | "processingNote" | "convertedFrom" | "alpha"> & { animated?: boolean }): MediaNotice {
  // An animated picture made from a video has a state of its own while it is made (and when that failed).
  if (m.type === "image" && m.animated) {
    if (m.processing === "converting") return { kind: "converting" };
    if (m.processing === "failed") return { kind: "failed", note: m.processingNote ?? undefined };
    return null;
  }
  if (m.type !== "video") return null;
  if (m.processing === "checking") return { kind: "checking" };
  if (m.processing === "converting") return { kind: "converting" };
  if (m.processing === "failed") return { kind: "failed", note: m.processingNote ?? undefined };
  if (m.processing === "unavailable") return { kind: "unavailable" };
  if (m.convertedFrom) return { kind: "converted", note: m.processingNote ?? undefined };
  return m.alpha ? { kind: "alpha" } : null;
}

/** True while any video is being converted: the list is looked at again every few seconds until they are done. */
export const anyConverting = (media: readonly Pick<Media, "processing">[]): boolean => media.some((m) => m.processing === "converting" || m.processing === "checking");
