import type { Carousel, CarouselDraft, CarouselOrientation, Transition } from "./types";

/** Editable form of a carousel item; `seconds` is text so an empty box can mean "let the screen decide". */
export interface ItemForm {
  /** Stable React key; the same media may appear more than once in a carousel. */
  key: number;
  /** A file... */
  mediaId?: string;
  /** ...or a live stream. */
  streamId?: string;
  seconds: string;
  /** null: use the carousel's transition. */
  transition: Transition | null;
}

export interface CarouselForm {
  name: string;
  active: boolean;
  orientation: CarouselOrientation;
  transition: Transition;
  /** Groups the playlist is shared with. */
  groupIds: string[];
  items: ItemForm[];
}

export const DEFAULT_TRANSITION: Transition = { type: "fade", durationMs: 600 };
export const DEFAULT_DURATION_MS = 600;

let keyCounter = 1;
export const newKey = (): number => keyCounter++;

export function emptyForm(): CarouselForm {
  return { name: "", active: true, orientation: "landscape", transition: { ...DEFAULT_TRANSITION }, groupIds: [], items: [] };
}

export function formFrom(carousel: Carousel): CarouselForm {
  return {
    name: carousel.name,
    active: carousel.active,
    orientation: carousel.orientation,
    transition: { ...carousel.transition },
    groupIds: [...carousel.groupIds],
    items: carousel.items.map((item) => ({
      key: newKey(),
      ...(item.streamId !== undefined ? { streamId: item.streamId } : { mediaId: item.mediaId }),
      seconds: item.durationMs !== undefined ? String(item.durationMs / 1000) : "",
      transition: item.transition ? { ...item.transition } : null,
    })),
  };
}

export type FormError = "name" | { item: number };

/** What is wrong with the form, if anything. The server validates again; this only saves a round trip. */
export function validateForm(form: CarouselForm): FormError[] {
  const errors: FormError[] = [];
  if (!form.name.trim()) errors.push("name");
  form.items.forEach((item, index) => {
    if (item.seconds.trim() === "") return;
    const seconds = Number(item.seconds);
    if (!Number.isFinite(seconds) || seconds < 1 || seconds > 600) errors.push({ item: index });
  });
  return errors;
}

const clean = (t: Transition): Transition => (t.type === "none" ? { type: "none", durationMs: 0 } : { type: t.type, durationMs: Math.round(t.durationMs) });

/** The request body the server expects. */
export function toDraft(form: CarouselForm): CarouselDraft {
  return {
    name: form.name.trim(),
    active: form.active,
    orientation: form.orientation,
    transition: clean(form.transition),
    groupIds: form.groupIds,
    items: form.items.map((item) => ({
      ...(item.streamId !== undefined ? { streamId: item.streamId } : { mediaId: item.mediaId }),
      ...(item.seconds.trim() !== "" ? { durationMs: Math.round(Number(item.seconds) * 1000) } : {}),
      ...(item.transition ? { transition: clean(item.transition) } : {}),
    })),
  };
}

/** Moves the item at `from` by `delta` positions, keeping it inside the list. */
export function moveItem<T>(items: readonly T[], from: number, delta: number): T[] {
  const to = from + delta;
  if (from < 0 || from >= items.length || to < 0 || to >= items.length) return [...items];
  const copy = [...items];
  const [moved] = copy.splice(from, 1);
  copy.splice(to, 0, moved as T);
  return copy;
}
