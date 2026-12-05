import { useMemo, useState } from "react";
import { Button, Input, Label, TextField, toast, type UseOverlayStateReturn } from "@heroui/react";
import { Plus, Trash2 } from "lucide-react";
import { api, ApiError, mediaUrl } from "../api";
import { fmt, t } from "../i18n/es";
import type { Group, Media, Sponsor, SponsorDraft } from "../types";
import { ResponsiveOverlay } from "./ResponsiveOverlay";
import { SelectField } from "./SelectField";
import { ShareGroups } from "./ShareGroups";
import { useUnsavedGuard } from "./UnsavedGuard";

interface Props {
  state: UseOverlayStateReturn;
  sponsor?: Sponsor;
  media: readonly Media[];
  groups: readonly Group[];
  onSaved: () => void;
}

export function SponsorEditor(props: Props) {
  return props.state.isOpen ? <Body key={props.sponsor?.id ?? "new"} {...props} /> : null;
}

function Body({ state, sponsor, media, groups, onSaved }: Props) {
  const [start] = useState<SponsorDraft>(() => (sponsor ? { name: sponsor.name, logoMediaIds: [...sponsor.logoMediaIds], color: sponsor.color, groupIds: sponsor.groupIds } : { name: "", logoMediaIds: [], color: null, groupIds: [] }));
  const initial = useMemo(() => JSON.stringify(start), [start]);
  const [draft, setDraft] = useState<SponsorDraft>(start);
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const guard = useUnsavedGuard(state, JSON.stringify(draft) !== initial);
  const images = media.filter((m) => m.type === "image");
  const byId = new Map(media.map((m) => [m.id, m]));
  const free = images.filter((m) => !draft.logoMediaIds.includes(m.id));
  const memberOnly = sponsor && !sponsor.canManage ? sponsor : undefined;

  const save = async () => {
    setSubmitted(true);
    if (!draft.name.trim()) return;
    setPending(true);
    try {
      if (sponsor) await api.updateSponsor(sponsor.id, draft);
      else await api.createSponsor(draft);
      toast.success(t.overlays.sponsorSaved);
      onSaved();
      state.close();
    } catch (e) {
      toast.danger(fmt(t.overlays.saveFailed, { detail: e instanceof ApiError ? e.message : String(e) }));
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <ResponsiveOverlay
        state={guard.state}
        title={sponsor ? t.overlays.sponsorTitleEdit : t.overlays.sponsorTitleNew}
        footer={
          <>
            <Button variant="tertiary" onPress={guard.state.close}>{t.common.cancel}</Button>
            <Button variant="primary" onPress={() => void save()} isPending={pending}>{t.common.save}</Button>
          </>
        }
      >
        <div className="flex flex-col gap-5">
          <TextField value={draft.name} onChange={(name) => setDraft({ ...draft, name })} isInvalid={submitted && !draft.name.trim()} autoFocus>
            <Label>{t.overlays.sponsorName}</Label>
            <Input maxLength={80} />
            {submitted && !draft.name.trim() ? <p className="text-xs text-[var(--danger)]">{t.overlays.sponsorNameRequired}</p> : null}
          </TextField>

          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium">{t.overlays.sponsorColor}</span>
            <div className="flex items-center gap-2">
              <input type="color" aria-label={t.overlays.sponsorColor} value={draft.color ?? "#000000"} onChange={(e) => setDraft({ ...draft, color: e.target.value })} className="h-10 w-14 cursor-pointer rounded-lg border border-[var(--border)] bg-transparent p-1" />
              <Button size="sm" variant="secondary" onPress={() => setDraft({ ...draft, color: draft.color === null ? "#ff6600" : null })}>
                {draft.color === null ? t.overlays.sponsorColor : t.overlays.zoneNoBg}
              </Button>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <div>
              <h3 className="text-base font-semibold">{t.overlays.logos}</h3>
              <p className="text-xs text-[var(--muted)]">{t.overlays.logosHelp}</p>
            </div>
            {draft.logoMediaIds.map((id, i) => {
              const file = byId.get(id);
              return (
                <div key={id} className="flex items-center gap-3 rounded-xl border border-[var(--border)] p-2" data-logo={id}>
                  <span className="grid h-12 w-16 shrink-0 place-items-center overflow-hidden rounded-lg bg-[var(--surface-secondary)]">
                    {file ? <img src={mediaUrl(file)} alt="" className="max-h-full max-w-full object-contain" /> : null}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm">{file?.name ?? id}{i === 0 ? " ★" : ""}</span>
                  <Button size="sm" variant="danger-soft" isIconOnly aria-label={`${t.overlays.removeZone}: ${file?.name ?? id}`} onPress={() => setDraft({ ...draft, logoMediaIds: draft.logoMediaIds.filter((x) => x !== id) })}>
                    <Trash2 size={16} aria-hidden />
                  </Button>
                </div>
              );
            })}
            {images.length === 0 ? <p className="text-xs text-[var(--muted)]">{t.overlays.noImages}</p> : null}
            {free.length > 0 && draft.logoMediaIds.length < 8 ? (
              <div className="flex flex-wrap items-end gap-2">
                <AddLogo free={free} onAdd={(id) => setDraft({ ...draft, logoMediaIds: [...draft.logoMediaIds, id] })} />
              </div>
            ) : null}
          </div>

          <ShareGroups groups={groups} value={draft.groupIds ?? []} onChange={(ids) => setDraft({ ...draft, groupIds: ids })} readOnlyOwner={memberOnly?.ownerName} />
        </div>
      </ResponsiveOverlay>
      {guard.dialog}
    </>
  );
}

function AddLogo({ free, onAdd }: { free: readonly Media[]; onAdd: (id: string) => void }) {
  const [pick, setPick] = useState(free[0]?.id ?? "");
  const value = free.some((m) => m.id === pick) ? pick : (free[0]?.id ?? "");
  return (
    <>
      <SelectField label={t.overlays.addLogo} hideLabel className="min-w-56 flex-1" value={value} options={free.map((m) => ({ value: m.id, label: m.name }))} onChange={setPick} />
      <Button variant="secondary" onPress={() => value && onAdd(value)}>
        <Plus size={16} aria-hidden />
        {t.overlays.addLogo}
      </Button>
    </>
  );
}
