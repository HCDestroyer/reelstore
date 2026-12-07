import { useState } from "react";
import { Button, Chip, Input, Label, TextField, toast, type UseOverlayStateReturn } from "@heroui/react";
import { Trash2 } from "lucide-react";
import { api, ApiError, mediaUrl } from "../api";
import { formatBytes } from "../format";
import { fmt, t } from "../i18n/es";
import { mediaNotice } from "../library";
import { RsAlert } from "./rs/RsAlert";
import type { Category, Group, Media } from "../types";
import { ResponsiveOverlay } from "./ResponsiveOverlay";
import { SelectField } from "./SelectField";
import { ShareGroups } from "./ShareGroups";
import { ShareLink } from "./ShareLink";

interface Props {
  state: UseOverlayStateReturn;
  media: Media | null;
  categories: readonly Category[];
  groups: readonly Group[];
  onSaved: () => void;
  onDelete: (media: Media) => void;
}

const NONE = "__none__";

/** One file: a preview you can play, and (for its owner) its name, category, sharing and deletion. */
export function MediaDetail({ state, media, categories, groups, onSaved, onDelete }: Props) {
  // Mounted only while open, so every open starts from the file's current values.
  return state.isOpen && media ? <Body key={media.id} state={state} media={media} categories={categories} groups={groups} onSaved={onSaved} onDelete={onDelete} /> : null;
}

function Body({ state, media, categories, groups, onSaved, onDelete }: Omit<Props, "media"> & { media: Media }) {
  const [name, setName] = useState(media.name);
  const [categoryId, setCategoryId] = useState<string>(media.categoryId ?? NONE);
  const [groupIds, setGroupIds] = useState<string[]>(media.groupIds);
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const editable = media.canManage;
  // A file's category must be one of its owner's: an administrator editing someone else's file sees theirs.
  const ownerCategories = categories.filter((c) => c.ownerId === media.ownerId);
  const bad = name.trim() === "";

  const save = async () => {
    setSubmitted(true);
    if (bad) return;
    setPending(true);
    try {
      const patch: { name?: string; categoryId?: string | null; groupIds?: string[] } = {};
      if (name.trim() !== media.name) patch.name = name.trim();
      const nextCategory = categoryId === NONE ? null : categoryId;
      if (nextCategory !== media.categoryId) patch.categoryId = nextCategory;
      if (JSON.stringify([...groupIds].sort()) !== JSON.stringify([...media.groupIds].sort())) patch.groupIds = groupIds;
      if (Object.keys(patch).length > 0) await api.updateMedia(media.id, patch);
      toast.success(t.media.saved);
      onSaved();
      state.close();
    } catch (e) {
      toast.danger(fmt(t.media.saveFailed, { detail: e instanceof ApiError ? e.message : String(e) }));
    } finally {
      setPending(false);
    }
  };

  return (
    <ResponsiveOverlay
      state={state}
      size="lg"
      title={media.name}
      footer={
        <>
          {editable ? (
            <Button variant="danger-soft" className="mr-auto" onPress={() => { state.close(); onDelete(media); }}>
              <Trash2 size={16} aria-hidden />
              {t.media.delete}
            </Button>
          ) : null}
          <Button variant="tertiary" onPress={state.close}>{t.media.close}</Button>
          {editable ? <Button variant="primary" onPress={() => void save()} isPending={pending}>{t.media.save}</Button> : null}
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {media.type === "video" ? (
          <video src={mediaUrl(media)} controls playsInline muted className="max-h-[45dvh] w-full rounded-lg bg-black" />
        ) : (
          <img src={mediaUrl(media)} alt={media.name} className="max-h-[45dvh] w-full rounded-lg bg-black object-contain" />
        )}

        {(() => {
          const notice = mediaNotice(media);
          if (!notice) return null;
          const convert = async () => {
            try {
              await api.convertMedia(media.id);
              toast.success(t.media.convertStarted);
              onSaved();
            } catch (e) {
              toast.danger(e instanceof ApiError ? e.message : String(e));
            }
          };
          if (notice.kind === "checking") return <RsAlert kind="info" title={t.media.checking}>{t.media.checkingHelp}</RsAlert>;
          if (notice.kind === "converting") return <RsAlert kind="info" title={t.media.converting}>{t.media.convertingHelp}</RsAlert>;
          if (notice.kind === "alpha") return <RsAlert kind="success" title={t.media.alphaChip}>{t.media.alphaHelp}</RsAlert>;
          if (notice.kind === "converted")
            return (
              <RsAlert kind={notice.note ? "warning" : "success"} title={t.media.converted}>
                {fmt(t.media.convertedFrom, { codec: media.convertedFrom ?? "?" })} {notice.note ?? ""}
              </RsAlert>
            );
          return (
            <RsAlert
              kind={notice.kind === "failed" ? "danger" : "warning"}
              title={notice.kind === "failed" ? t.media.convertFailed : t.media.convertUnavailable}
              action={media.canManage ? <Button size="sm" variant="secondary" onPress={() => void convert()}>{notice.kind === "failed" ? t.media.convertAgain : t.media.convertButton}</Button> : undefined}
            >
              {notice.kind === "failed" ? (notice.note ?? "") : t.media.convertUnavailableHelp}
            </RsAlert>
          );
        })()}
        {media.type === "image" && media.animated && !media.processing ? <p className="text-xs text-[var(--muted)]">{t.media.animatedFrom}</p> : null}
        {media.type === "video" && media.liteOf && !media.processing ? <p className="text-xs text-[var(--muted)]">{t.media.lightOf}</p> : null}

        {editable ? <ShareLink media={media} onChanged={onSaved} /> : null}

        {media.type === "video" && !media.processing ? (
          <div className="flex flex-col gap-3 rounded-xl bg-[var(--surface-secondary)] p-3" data-tools>
            <p className="text-sm font-semibold">{t.media.toolsTitle}</p>
            {/* One tool per row, full width, and the text wraps: on a phone a long label used to run off the edge. */}
            <Tool label={t.media.lightButton} help={t.media.lightHelp} onRun={async () => { await api.lightMedia(media.id); toast.success(t.media.lightStarted); onSaved(); }} />
            <Tool label={t.media.animateButton} help={t.media.animateHelp} onRun={async () => { await api.animateMedia(media.id); toast.success(t.media.animateStarted); onSaved(); }} />
            {!media.convertedFrom && editable ? (
              <Tool label={t.media.convertButton} help={t.media.convertToolHelp} onRun={async () => { await api.convertMedia(media.id); toast.success(t.media.convertStarted); onSaved(); }} />
            ) : null}
          </div>
        ) : null}

        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-[var(--muted)]">{t.media.fileName}</dt>
          <dd className="min-w-0 truncate font-mono text-xs">{media.filename}</dd>
          <dt className="text-[var(--muted)]">{t.media.size}</dt>
          <dd className="tabular">{formatBytes(media.size)}</dd>
          <dt className="text-[var(--muted)]">{t.media.owner}</dt>
          <dd>{media.ownerName}</dd>
          <dt className="text-[var(--muted)]">{t.nav.carousels}</dt>
          <dd>
            <Chip size="sm" color={media.usedIn > 0 ? "success" : "default"}>
              {media.usedIn > 0 ? fmt(t.media.usedIn, { n: media.usedIn }) : t.media.unused}
            </Chip>
          </dd>
        </dl>

        {editable ? (
          <>
            <TextField value={name} onChange={setName} isInvalid={submitted && bad}>
              <Label>{t.media.name}</Label>
              <Input />
              {submitted && bad ? <p className="text-xs text-[var(--danger)]">{t.media.nameRequired}</p> : null}
            </TextField>
            <SelectField
              label={t.media.category}
              value={categoryId}
              onChange={setCategoryId}
              options={[{ value: NONE, label: t.media.uncategorized }, ...ownerCategories.map((c) => ({ value: c.id, label: c.name }))]}
            />
          </>
        ) : (
          <p className="text-xs text-[var(--muted)]">{fmt(t.media.readOnly, { owner: media.ownerName })}</p>
        )}
        <ShareGroups groups={groups} value={groupIds} onChange={setGroupIds} readOnlyOwner={editable ? undefined : media.ownerName} />
      </div>
    </ResponsiveOverlay>
  );
}

/** One action with its explanation under it; runs the call and shows a failure as a toast. */
function Tool({ label, help, onRun }: { label: string; help: string; onRun: () => Promise<void> }) {
  const [pending, setPending] = useState(false);
  return (
    <div className="flex flex-col gap-1.5">
      <Button
        variant="secondary"
        isPending={pending}
        className="h-auto min-h-11 w-full justify-start whitespace-normal bg-[var(--surface)] py-2 text-left"
        onPress={async () => {
          setPending(true);
          try {
            await onRun();
          } catch (e) {
            toast.danger(e instanceof ApiError ? e.message : String(e));
          } finally {
            setPending(false);
          }
        }}
      >
        {label}
      </Button>
      <p className="text-xs text-[var(--muted)]">{help}</p>
    </div>
  );
}
