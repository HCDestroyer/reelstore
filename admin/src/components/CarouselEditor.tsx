import { useMemo, useState } from "react";
import { Button, Input, Label, Switch, TextField, toast, useOverlayState, type UseOverlayStateReturn } from "@heroui/react";
import { ArrowDown, ArrowUp, Eye, Plus, Trash2, X } from "lucide-react";
import { api, ApiError } from "../api";
import { emptyForm, formFrom, moveItem, newKey, toDraft, validateForm, type CarouselForm } from "../carousel";
import { fmt, t } from "../i18n/es";
import { CAROUSEL_ORIENTATIONS, type Carousel, type CarouselOrientation, type Category, type Group, type Media, type MediaBrief } from "../types";
import { MediaPicker } from "./MediaPicker";
import { PlaylistPreview, type PreviewItem } from "./PlaylistPreview";
import { ResponsiveOverlay } from "./ResponsiveOverlay";
import { SelectField } from "./SelectField";
import { ShareGroups } from "./ShareGroups";
import { Thumb } from "./Thumb";
import { TransitionPicker } from "./TransitionPicker";

interface Props {
  state: UseOverlayStateReturn;
  /** Playlist being edited, or undefined to create one. */
  carousel?: Carousel;
  media: readonly Media[];
  categories: readonly Category[];
  groups: readonly Group[];
  onSaved: () => void;
}

export function CarouselEditor(props: Props) {
  // Mounted only while open, so every open starts from fresh fields.
  return props.state.isOpen ? <EditorBody key={props.carousel?.id ?? "new"} {...props} /> : null;
}

const toBrief = (m: Media): MediaBrief => ({ id: m.id, name: m.name, filename: m.filename, type: m.type, size: m.size });

function EditorBody({ state, carousel, media, categories, groups, onSaved }: Props) {
  const [form, setForm] = useState<CarouselForm>(() => (carousel ? formFrom(carousel) : emptyForm()));
  const [showLibrary, setShowLibrary] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const preview = useOverlayState();

  // What to show for each item: the library entry, or what the server told about files that are not in this library.
  const briefs = useMemo(() => {
    const map = new Map<string, MediaBrief>();
    for (const item of carousel?.items ?? []) if (item.media) map.set(item.mediaId, item.media);
    for (const m of media) map.set(m.id, toBrief(m));
    return map;
  }, [carousel, media]);

  const errors = validateForm(form);
  const memberOnly = carousel !== undefined && !carousel.canManage;
  const set = <K extends keyof CarouselForm>(key: K, value: CarouselForm[K]) => setForm((f) => ({ ...f, [key]: value }));
  const patchItem = (index: number, change: Partial<CarouselForm["items"][number]>) =>
    set("items", form.items.map((item, i) => (i === index ? { ...item, ...change } : item)));

  const previewItems: PreviewItem[] = form.items.map((item) => ({
    media: briefs.get(item.mediaId) ?? null,
    ...(item.seconds.trim() !== "" && Number.isFinite(Number(item.seconds)) ? { durationMs: Math.round(Number(item.seconds) * 1000) } : {}),
  }));

  const save = async () => {
    setSubmitted(true);
    if (errors.length > 0) return;
    setPending(true);
    try {
      const draft = toDraft(form);
      if (carousel) await api.updateCarousel(carousel.id, draft);
      else await api.createCarousel(draft);
      toast.success(t.carousels.saved);
      onSaved();
      state.close();
    } catch (e) {
      toast.danger(fmt(t.carousels.saveFailed, { detail: e instanceof ApiError ? e.message : String(e) }));
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <ResponsiveOverlay
        state={state}
        size="lg"
        title={carousel ? (memberOnly ? t.editor.viewTitle : t.editor.editTitle) : t.editor.newTitle}
        footer={
          <>
            <Button variant="secondary" className="mr-auto" onPress={preview.open} isDisabled={form.items.length === 0}>
              <Eye size={16} aria-hidden />
              {t.editor.preview}
            </Button>
            <Button variant="tertiary" onPress={state.close}>{t.editor.cancel}</Button>
            <Button variant="primary" onPress={() => void save()} isPending={pending}>{t.editor.save}</Button>
          </>
        }
      >
        <div className="flex flex-col gap-5">
          {memberOnly ? <p className="rounded-lg bg-[var(--surface-secondary)] p-3 text-xs text-[var(--muted)]">{fmt(t.editor.memberNote, { owner: carousel.ownerName })}</p> : null}

          <TextField value={form.name} onChange={(v) => set("name", v)} isInvalid={submitted && errors.includes("name")} autoFocus>
            <Label>{t.editor.name}</Label>
            <Input placeholder={t.editor.namePlaceholder} />
            {submitted && errors.includes("name") ? <p className="text-xs text-[var(--danger)]">{t.editor.nameRequired}</p> : null}
          </TextField>

          <div className="flex flex-col gap-1">
            <SelectField<CarouselOrientation>
              label={t.editor.orientation}
              value={form.orientation}
              onChange={(v) => set("orientation", v)}
              options={CAROUSEL_ORIENTATIONS.map((o) => ({ value: o, label: t.carousels[o] }))}
            />
            <p className="text-xs text-[var(--muted)]">{t.editor.orientationHelp}</p>
          </div>

          <div className="flex flex-col gap-1">
            <Switch isSelected={form.active} onChange={(v) => set("active", v)} aria-label={t.editor.active}>
              <Switch.Content className="flex items-center gap-3">
                <Switch.Control>
                  <Switch.Thumb />
                </Switch.Control>
                <span className="text-sm font-medium">{t.editor.active}</span>
              </Switch.Content>
            </Switch>
            <p className="text-xs text-[var(--muted)]">{t.editor.activeHelp}</p>
          </div>

          <TransitionPicker label={t.editor.transition} value={form.transition} onChange={(v) => v && set("transition", v)} />

          <ShareGroups groups={groups} value={form.groupIds} onChange={(ids) => set("groupIds", ids)} readOnlyOwner={memberOnly ? carousel.ownerName : undefined} />

          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <h3 className="flex-1 text-base font-semibold">{t.editor.items}</h3>
              <Button size="sm" variant="secondary" onPress={() => setShowLibrary((s) => !s)}>
                {showLibrary ? <X size={16} aria-hidden /> : <Plus size={16} aria-hidden />}
                {showLibrary ? t.editor.hideLibrary : t.editor.add}
              </Button>
            </div>

            {showLibrary ? (
              media.length === 0 ? (
                <p className="text-sm text-[var(--muted)]">{t.editor.libraryEmpty}</p>
              ) : (
                <MediaPicker media={media} categories={categories} onPick={(m) => set("items", [...form.items, { key: newKey(), mediaId: m.id, seconds: "", transition: null }])} />
              )
            ) : null}

            {form.items.length === 0 ? <p className="text-sm text-[var(--muted)]">{t.editor.noItems}</p> : null}

            <ol className="flex flex-col gap-3">
              {form.items.map((item, index) => {
                const m = briefs.get(item.mediaId);
                const bad = submitted && errors.some((e) => typeof e === "object" && e.item === index);
                return (
                  <li key={item.key} className="flex flex-col gap-3 rounded-xl border border-[var(--border)] p-3">
                    <div className="flex items-center gap-3">
                      <span className="tabular w-5 text-center text-sm text-[var(--muted)]">{index + 1}</span>
                      {m ? <Thumb media={m} className="h-12 w-20 shrink-0" /> : <div className="h-12 w-20 shrink-0 rounded-lg bg-[var(--surface-secondary)]" />}
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">{m?.name ?? t.editor.missing}</span>
                      <Button isIconOnly size="sm" variant="ghost" aria-label={t.editor.up} isDisabled={index === 0} onPress={() => set("items", moveItem(form.items, index, -1))}>
                        <ArrowUp size={16} aria-hidden />
                      </Button>
                      <Button isIconOnly size="sm" variant="ghost" aria-label={t.editor.down} isDisabled={index === form.items.length - 1} onPress={() => set("items", moveItem(form.items, index, 1))}>
                        <ArrowDown size={16} aria-hidden />
                      </Button>
                      <Button isIconOnly size="sm" variant="ghost" aria-label={t.editor.remove} onPress={() => set("items", form.items.filter((_, i) => i !== index))}>
                        <Trash2 size={16} aria-hidden />
                      </Button>
                    </div>
                    <div className="flex flex-wrap items-start gap-3">
                      {m?.type !== "video" ? (
                        <TextField value={item.seconds} onChange={(v) => patchItem(index, { seconds: v })} isInvalid={bad} inputMode="decimal" className="w-40">
                          <Label>{t.editor.seconds}</Label>
                          <Input placeholder="—" />
                          <p className="text-xs text-[var(--muted)]">{t.editor.secondsHelp}</p>
                        </TextField>
                      ) : null}
                      <div className="min-w-56 flex-1">
                        <TransitionPicker label={t.editor.itemTransition} value={item.transition} onChange={(v) => patchItem(index, { transition: v })} inheritLabel={t.editor.sameAsCarousel} />
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
      </ResponsiveOverlay>

      <PlaylistPreview state={preview} name={form.name.trim() || t.editor.newTitle} orientation={form.orientation} items={previewItems} />
    </>
  );
}
