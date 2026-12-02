import { useMemo, useState } from "react";
import { Button, Input, Label, ListBox, Select, Switch, TextField, toast, type UseOverlayStateReturn } from "@heroui/react";
import { ArrowDown, ArrowUp, Plus, Trash2, X } from "lucide-react";
import { api, ApiError } from "../api";
import { emptyForm, formFrom, moveItem, newKey, toDraft, validateForm, type CarouselForm } from "../carousel";
import { fmt, t } from "../i18n/es";
import { CAROUSEL_ORIENTATIONS, type Carousel, type CarouselOrientation, type Media } from "../types";
import { ResponsiveOverlay } from "./ResponsiveOverlay";
import { Thumb } from "./Thumb";
import { TransitionPicker } from "./TransitionPicker";

interface Props {
  state: UseOverlayStateReturn;
  /** Carousel being edited, or undefined to create one. */
  carousel?: Carousel;
  media: readonly Media[];
  onSaved: () => void;
}

export function CarouselEditor({ state, carousel, media, onSaved }: Props) {
  // Mounted only while open, so every open starts from fresh fields.
  return state.isOpen ? <EditorBody key={carousel?.id ?? "new"} state={state} carousel={carousel} media={media} onSaved={onSaved} /> : null;
}

function EditorBody({ state, carousel, media, onSaved }: Props) {
  const [form, setForm] = useState<CarouselForm>(() => (carousel ? formFrom(carousel) : emptyForm()));
  const [showLibrary, setShowLibrary] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const byId = useMemo(() => new Map(media.map((m) => [m.id, m])), [media]);
  const errors = validateForm(form);
  const set = <K extends keyof CarouselForm>(key: K, value: CarouselForm[K]) => setForm((f) => ({ ...f, [key]: value }));
  const patchItem = (index: number, change: Partial<CarouselForm["items"][number]>) =>
    set("items", form.items.map((item, i) => (i === index ? { ...item, ...change } : item)));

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
    <ResponsiveOverlay
      state={state}
      size="lg"
      title={carousel ? t.editor.editTitle : t.editor.newTitle}
      footer={
        <>
          <Button variant="tertiary" onPress={state.close}>{t.editor.cancel}</Button>
          <Button variant="primary" onPress={() => void save()} isPending={pending}>{t.editor.save}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <TextField value={form.name} onChange={(v) => set("name", v)} isInvalid={submitted && errors.includes("name")} autoFocus>
          <Label>{t.editor.name}</Label>
          <Input placeholder={t.editor.namePlaceholder} />
          {submitted && errors.includes("name") ? <p className="text-xs text-[var(--danger)]">{t.editor.nameRequired}</p> : null}
        </TextField>

        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium">{t.editor.orientation}</span>
          <Select selectedKey={form.orientation} onSelectionChange={(k) => set("orientation", String(k) as CarouselOrientation)} aria-label={t.editor.orientation} className="w-full">
            <Select.Trigger>
              <Select.Value />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                {CAROUSEL_ORIENTATIONS.map((o) => (
                  <ListBox.Item key={o} id={o} textValue={t.carousels[o]}>
                    {t.carousels[o]}
                  </ListBox.Item>
                ))}
              </ListBox>
            </Select.Popover>
          </Select>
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
              <div className="grid max-h-56 grid-cols-3 gap-2 overflow-y-auto rounded-xl bg-[var(--surface-secondary)] p-2 sm:grid-cols-4">
                {media.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    title={m.filename}
                    aria-label={`${t.editor.add}: ${m.filename}`}
                    className="cursor-pointer text-left"
                    onClick={() => set("items", [...form.items, { key: newKey(), mediaId: m.id, seconds: "", transition: null }])}
                  >
                    <Thumb media={m} className="aspect-video w-full" />
                    <span className="block truncate text-xs">{m.filename}</span>
                  </button>
                ))}
              </div>
            )
          ) : null}

          {form.items.length === 0 ? <p className="text-sm text-[var(--muted)]">{t.editor.noItems}</p> : null}

          <ol className="flex flex-col gap-3">
            {form.items.map((item, index) => {
              const m = byId.get(item.mediaId);
              const bad = submitted && errors.some((e) => typeof e === "object" && e.item === index);
              return (
                <li key={item.key} className="flex flex-col gap-3 rounded-xl border border-[var(--border)] p-3">
                  <div className="flex items-center gap-3">
                    <span className="tabular w-5 text-center text-sm text-[var(--muted)]">{index + 1}</span>
                    {m ? <Thumb media={m} className="h-12 w-20 shrink-0" /> : <div className="h-12 w-20 shrink-0 rounded-lg bg-[var(--surface-secondary)]" />}
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{m?.filename ?? t.editor.missing}</span>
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
  );
}
