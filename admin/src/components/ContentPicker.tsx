import { useMemo, useState } from "react";
import { Button, Input, Label, TextField, toast, useOverlayState, type UseOverlayStateReturn } from "@heroui/react";
import { Film, ImageIcon, Search, X } from "lucide-react";
import { api, ApiError, mediaUrl } from "../api";
import { fmt, t } from "../i18n/es";
import { mediaNotice } from "../library";
import { filterPickerItems, type PickerItem } from "../overlays";
import type { Media, Sponsor, ZoneContent } from "../types";
import { ResponsiveOverlay } from "./ResponsiveOverlay";

/** Squares of a chessboard behind a picture: what is transparent shows through, as it will over the video. */
const CHECKER: React.CSSProperties = {
  backgroundColor: "var(--surface)",
  backgroundImage: "repeating-conic-gradient(var(--surface-secondary) 0% 25%, transparent 0% 50%)",
  backgroundSize: "16px 16px",
};

/** A picture or the first frame of a video, small. */
function Thumb({ media, className = "" }: { media: Media | undefined; className?: string }) {
  if (!media) return <span className={`grid place-items-center rounded-lg border border-[var(--border)] text-[var(--muted)] ${className}`} style={CHECKER} aria-hidden>…</span>;
  return (
    <span className={`block overflow-hidden rounded-lg border border-[var(--border)] ${className}`} style={CHECKER}>
      {media.type === "image" ? (
        <img src={mediaUrl(media)} alt="" loading="lazy" className="size-full object-contain" />
      ) : (
        // The first frame: `#t=0.1` asks the browser to show it without playing.
        <video src={`${mediaUrl(media)}#t=0.1`} preload="metadata" muted playsInline className="size-full object-contain" aria-hidden />
      )}
    </span>
  );
}

function itemsOf(role: "image" | "video", media: readonly Media[], sponsors: readonly Sponsor[]): { files: PickerItem[]; brands: PickerItem[] } {
  const files = media.filter((m) => m.type === role).map((m) => ({ key: `media:${m.id}`, name: m.name, detail: m.categoryName ?? "" }));
  const brands = role === "image" ? sponsors.map((s) => ({ key: `sponsor:${s.id}`, name: s.name, detail: fmt(t.overlays.logoCount, { n: s.logoMediaIds.length }) })) : [];
  return { files, brands };
}

const PAGE = 48;

interface DialogProps {
  state: UseOverlayStateReturn;
  role: "image" | "video";
  value: ZoneContent;
  onChange: (value: ZoneContent) => void;
  media: readonly Media[];
  sponsors: readonly Sponsor[];
}

/** Choosing a picture, a logo or a video by looking at it: tiles with the real thumbnails and a large preview before it is used. */
function PickerDialog({ state, role, value, onChange, media, sponsors }: DialogProps) {
  const initial = value?.type === "media" ? `media:${value.mediaId}` : value?.type === "sponsor" ? `sponsor:${value.sponsorId}` : "";
  const [pending, setPending] = useState(initial);
  const [logoIndex, setLogoIndex] = useState(value?.type === "sponsor" ? (value.logoIndex ?? 0) : 0);
  const [unplayable, setUnplayable] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"brands" | "files">(value?.type === "media" || role === "video" || sponsors.length === 0 ? "files" : "brands");
  const [shown, setShown] = useState(PAGE);
  const mediaById = useMemo(() => new Map(media.map((m) => [m.id, m])), [media]);
  const { files, brands } = useMemo(() => itemsOf(role, media, sponsors), [role, media, sponsors]);
  const list = filterPickerItems(tab === "brands" ? brands : files, query);

  const sponsor = pending.startsWith("sponsor:") ? sponsors.find((s) => s.id === pending.slice(8)) : undefined;
  const file = pending.startsWith("media:") ? mediaById.get(pending.slice(6)) : undefined;
  const previewMedia = sponsor ? mediaById.get(sponsor.logoMediaIds[logoIndex] ?? sponsor.logoMediaIds[0] ?? "") : file;
  const noun = role === "image" ? t.overlays.pickImage : t.overlays.pickVideo;

  const use = () => {
    if (sponsor) onChange({ type: "sponsor", sponsorId: sponsor.id, ...(logoIndex > 0 ? { logoIndex } : {}) });
    else if (file) onChange({ type: "media", mediaId: file.id });
    state.close();
  };
  const select = (key: string) => {
    setPending(key);
    setLogoIndex(0);
  };

  return (
    <ResponsiveOverlay
      state={state}
      size="lg"
      title={noun}
      footer={
        <>
          {value ? (
            <Button variant="danger-soft" className="mr-auto" onPress={() => { onChange(null); state.close(); }}>
              <X size={16} aria-hidden />
              {t.overlays.pickRemove}
            </Button>
          ) : null}
          <Button variant="tertiary" onPress={state.close}>{t.common.cancel}</Button>
          <Button variant="primary" isDisabled={!sponsor && !file} onPress={use}>{t.overlays.pickUse}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4" data-testid="media-picker">
        {/* The large preview of what is chosen, before it is used. */}
        <div className="flex flex-col gap-2 rounded-xl border border-[var(--border)] p-3 sm:flex-row sm:items-center" data-testid="picker-preview">
          <div className="h-44 w-full shrink-0 overflow-hidden rounded-lg sm:w-72" style={CHECKER}>
            {previewMedia ? (
              previewMedia.type === "image" ? (
                <img src={mediaUrl(previewMedia)} alt={previewMedia.name} className="size-full object-contain" />
              ) : (
                <video
                  key={previewMedia.id + (previewMedia.filename ?? "")}
                  src={mediaUrl(previewMedia)}
                  controls
                  muted
                  playsInline
                  preload="metadata"
                  className="size-full object-contain"
                  onLoadedMetadata={(e) => setUnplayable(e.currentTarget.videoWidth === 0 ? previewMedia.id : null)}
                  onError={() => setUnplayable(previewMedia.id)}
                />
              )
            ) : (
              <div className="grid size-full place-items-center px-4 text-center text-xs text-[var(--muted)]">{t.overlays.pickNone}</div>
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <p className="min-w-0 break-words text-sm font-semibold">{sponsor ? sponsor.name : (file?.name ?? t.overlays.pickNothingChosen)}</p>
            {previewMedia ? <p className="text-xs text-[var(--muted)]">{previewMedia.type === "image" ? t.overlays.pickImageHint : t.overlays.pickVideoHint}</p> : null}
            {previewMedia && previewMedia.type === "video" && (unplayable === previewMedia.id || mediaNotice(previewMedia)?.kind === "converting") ? (
              <div className="flex flex-col items-start gap-1.5 rounded-lg bg-[var(--surface-secondary)] p-2 text-xs" data-testid="unplayable">
                <span>{previewMedia.processing === "converting" ? t.media.convertingHelp : t.media.cannotPlay}</span>
                {previewMedia.processing !== "converting" && previewMedia.canManage ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onPress={async () => {
                      try {
                        await api.convertMedia(previewMedia.id);
                        toast.success(t.media.convertStarted);
                      } catch (e) {
                        toast.danger(e instanceof ApiError ? e.message : String(e));
                      }
                    }}
                  >
                    {t.media.convertButton}
                  </Button>
                ) : null}
              </div>
            ) : null}
            {sponsor && sponsor.logoMediaIds.length > 1 ? (
              <div className="flex flex-col gap-1">
                <span className="text-xs text-[var(--muted)]">{t.overlays.pickWhichLogo}</span>
                <div className="flex flex-wrap gap-1.5">
                  {sponsor.logoMediaIds.map((id, i) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={i === logoIndex}
                      aria-label={fmt(t.overlays.pickLogoN, { n: i + 1 })}
                      onClick={() => setLogoIndex(i)}
                      className={`h-10 w-14 rounded-md outline-offset-2 ${i === logoIndex ? "outline outline-2 outline-[var(--accent)]" : "outline outline-1 outline-[var(--border)]"}`}
                    >
                      <Thumb media={mediaById.get(id)} className="size-full" />
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          {role === "image" ? (
            <div className="flex gap-1.5" role="group" aria-label={t.overlays.pickSource}>
              {([["brands", t.overlays.pickSponsors, brands.length], ["files", t.overlays.pickLibrary, files.length]] as const).map(([key, label, count]) => (
                <Button key={key} size="sm" variant={tab === key ? "primary" : "secondary"} aria-pressed={tab === key} onPress={() => { setTab(key); setShown(PAGE); }}>
                  {label} <span className="tabular opacity-70">{count}</span>
                </Button>
              ))}
            </div>
          ) : null}
          <TextField value={query} onChange={(v) => { setQuery(v); setShown(PAGE); }} className="min-w-40 flex-1">
            <Label className="sr-only">{t.overlays.pickSearch}</Label>
            <div className="relative">
              <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
              <Input placeholder={t.overlays.pickSearch} className="w-full pl-9" />
            </div>
          </TextField>
        </div>

        {list.length === 0 ? (
          <p className="rounded-lg bg-[var(--surface-secondary)] p-4 text-sm text-[var(--muted)]">
            {query ? t.overlays.pickNoMatch : tab === "brands" ? t.overlays.pickNoSponsors : role === "image" ? t.overlays.pickNoImages : t.overlays.pickNoVideos}
          </p>
        ) : (
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4" aria-label={noun}>
            {list.slice(0, shown).map((item) => {
              const on = pending === item.key;
              const thumbMedia = item.key.startsWith("media:") ? mediaById.get(item.key.slice(6)) : mediaById.get(sponsors.find((s) => s.id === item.key.slice(8))?.logoMediaIds[0] ?? "");
              return (
                <li key={item.key}>
                  <button
                    type="button"
                    data-item={item.name}
                    aria-pressed={on}
                    onClick={() => select(item.key)}
                    onDoubleClick={() => {
                      select(item.key);
                      // Double click uses it at once (the pending state is applied with the key, not yet in state).
                      if (item.key.startsWith("sponsor:")) onChange({ type: "sponsor", sponsorId: item.key.slice(8) });
                      else onChange({ type: "media", mediaId: item.key.slice(6) });
                      state.close();
                    }}
                    className={`flex w-full flex-col gap-1 rounded-xl p-1.5 text-left outline-offset-2 transition-colors hover:bg-[var(--surface-secondary)] ${on ? "bg-[var(--accent-soft,var(--surface-secondary))] outline outline-2 outline-[var(--accent)]" : "outline outline-1 outline-[var(--border)]"}`}
                  >
                    <Thumb media={thumbMedia} className="h-24 w-full" />
                    <span className="flex items-center gap-1 px-0.5">
                      {role === "video" ? <Film size={12} aria-hidden className="shrink-0 text-[var(--muted)]" /> : <ImageIcon size={12} aria-hidden className="shrink-0 text-[var(--muted)]" />}
                      <span className="min-w-0 truncate text-xs font-medium">{item.name}</span>
                    </span>
                    {item.detail ? <span className="truncate px-0.5 text-[11px] text-[var(--muted)]">{item.detail}</span> : null}
                    {thumbMedia && mediaNotice(thumbMedia)?.kind === "converting" ? <span className="px-0.5 text-[11px] font-semibold text-[var(--warning)]">{t.media.converting}</span> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {list.length > shown ? (
          <Button variant="secondary" onPress={() => setShown((n) => n + PAGE)}>{fmt(t.overlays.pickMore, { n: list.length - shown })}</Button>
        ) : null}
        <p className="text-xs text-[var(--muted)]">{t.overlays.pickUploadHint}</p>
      </div>
    </ResponsiveOverlay>
  );
}

interface FieldProps {
  role: "image" | "video";
  label: string;
  value: ZoneContent;
  onChange: (value: ZoneContent) => void;
  media: readonly Media[];
  sponsors: readonly Sponsor[];
}

/** The field of a zone's picture or video: what is in it now (with its thumbnail) and a button that opens the picker. */
export function ContentPickerField({ role, label, value, onChange, media, sponsors }: FieldProps) {
  const state = useOverlayState();
  const sponsor = value?.type === "sponsor" ? sponsors.find((s) => s.id === value.sponsorId) : undefined;
  const file = value?.type === "media" ? media.find((m) => m.id === value.mediaId) : media.find((m) => m.id === (sponsor?.logoMediaIds[value?.type === "sponsor" ? (value.logoIndex ?? 0) : 0] ?? ""));
  const name = value === null ? t.overlays.nothing : sponsor ? fmt(t.overlays.sponsorOption, { name: sponsor.name }) : (file?.name ?? "…");
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium" id={`pick-${label}`}>{label}</span>
      <Button variant="secondary" className="h-auto w-full justify-start gap-3 p-2 text-left" onPress={state.open} aria-labelledby={`pick-${label}`} data-testid="pick-field">
        {value === null ? (
          <span className="grid h-14 w-20 shrink-0 place-items-center rounded-lg border border-dashed border-[var(--border)] text-[var(--muted)]" aria-hidden>
            {role === "image" ? <ImageIcon size={20} /> : <Film size={20} />}
          </span>
        ) : (
          <Thumb media={file} className="h-14 w-20 shrink-0" />
        )}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-semibold">{name}</span>
          <span className="text-xs text-[var(--muted)]">{value === null ? (role === "image" ? t.overlays.pickEmptyImage : t.overlays.pickEmptyVideo) : t.overlays.pickChange}</span>
        </span>
      </Button>
      {state.isOpen ? <PickerDialog key={String(state.isOpen)} state={state} role={role} value={value} onChange={onChange} media={media} sponsors={sponsors} /> : null}
    </div>
  );
}
