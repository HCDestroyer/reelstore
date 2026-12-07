import { useMemo, useState } from "react";
import { Button, Input, Label, TextArea, TextField, toast, type UseOverlayStateReturn } from "@heroui/react";
import { Plus, Trash2 } from "lucide-react";
import { api, ApiError } from "../api";
import { fmt, t } from "../i18n/es";
import { emptyTeam, parsePlayerList, toTeamDraft } from "../teams";
import type { Group, Media, Team, TeamDraft } from "../types";
import { ContentPickerField } from "./ContentPicker";
import { ResponsiveOverlay } from "./ResponsiveOverlay";
import { ShareGroups } from "./ShareGroups";
import { useUnsavedGuard } from "./UnsavedGuard";

interface Props {
  state: UseOverlayStateReturn;
  team?: Team;
  media: readonly Media[];
  groups: readonly Group[];
  onSaved: () => void;
}

export function TeamEditor(props: Props) {
  return props.state.isOpen ? <Body key={props.team?.id ?? "new"} {...props} /> : null;
}

function ColorInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-sm font-medium">{label}</span>
      <input type="color" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="h-10 w-14 cursor-pointer rounded-lg border border-[var(--border)] bg-transparent p-1" />
    </div>
  );
}

function Body({ state, team, media, groups, onSaved }: Props) {
  const [start] = useState<TeamDraft>(() => (team ? toTeamDraft(team) : emptyTeam()));
  const initial = useMemo(() => JSON.stringify(start), [start]);
  const [draft, setDraft] = useState<TeamDraft>(start);
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const [paste, setPaste] = useState("");
  const [pasteNote, setPasteNote] = useState("");
  const guard = useUnsavedGuard(state, JSON.stringify(draft) !== initial);
  const memberOnly = team && !team.canManage ? team : undefined;
  const set = (change: Partial<TeamDraft>) => setDraft({ ...draft, ...change });

  const save = async () => {
    setSubmitted(true);
    if (!draft.name.trim()) return;
    setPending(true);
    try {
      if (team) await api.updateTeam(team.id, draft);
      else await api.createTeam(draft);
      toast.success(t.teams.saved);
      onSaved();
      state.close();
    } catch (e) {
      toast.danger(fmt(t.teams.saveFailed, { detail: e instanceof ApiError ? e.message : String(e) }));
    } finally {
      setPending(false);
    }
  };

  const addPasted = () => {
    const { players, skipped } = parsePlayerList(paste);
    if (players.length === 0) {
      setPasteNote(t.teams.pasteError);
      return;
    }
    set({ players: [...draft.players, ...players].slice(0, 40) });
    setPaste("");
    setPasteNote(skipped > 0 ? `${players.length} ✓ · ${skipped} sin entender` : `${players.length} ✓`);
  };

  return (
    <>
      <ResponsiveOverlay
        state={guard.state}
        size="lg"
        title={team ? t.teams.titleEdit : t.teams.titleNew}
        footer={
          <>
            <Button variant="tertiary" onPress={guard.state.close}>{t.common.cancel}</Button>
            <Button variant="primary" onPress={() => void save()} isPending={pending}>{t.common.save}</Button>
          </>
        }
      >
        <div className="flex flex-col gap-5" data-testid="team-editor">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <TextField value={draft.name} onChange={(name) => set({ name })} isInvalid={submitted && !draft.name.trim()} autoFocus>
              <Label>{t.teams.name}</Label>
              <Input maxLength={80} />
              {submitted && !draft.name.trim() ? <p className="text-xs text-[var(--danger)]">{t.teams.nameRequired}</p> : null}
            </TextField>
            <TextField value={draft.short} onChange={(short) => set({ short: short.toUpperCase() })}>
              <Label>{t.teams.short}</Label>
              <Input maxLength={6} />
              <p className="text-xs text-[var(--muted)]">{t.teams.shortHelp}</p>
            </TextField>
          </div>

          <div className="flex flex-wrap items-end gap-5">
            <ColorInput label={t.teams.color} value={draft.color} onChange={(color) => set({ color })} />
            <ColorInput label={t.teams.color2} value={draft.color2} onChange={(color2) => set({ color2 })} />
          </div>

          <ContentPickerField role="image" label={t.teams.crest} value={draft.logoMediaId ? { type: "media", mediaId: draft.logoMediaId } : null} media={media} sponsors={[]} onChange={(c) => set({ logoMediaId: c?.type === "media" ? c.mediaId : null })} />

          <div className="flex flex-col gap-3">
            <div>
              <h3 className="text-base font-semibold">{t.teams.players}</h3>
              <p className="text-xs text-[var(--muted)]">{t.teams.playersHelp}</p>
            </div>
            {draft.players.length === 0 ? <p className="text-sm text-[var(--muted)]">{t.teams.noPlayers}</p> : null}
            {draft.players.map((p, i) => (
              <div key={p.id ?? `new-${i}`} className="flex min-w-0 flex-wrap items-end gap-2" data-player={i}>
                <TextField className="w-16 shrink-0" value={String(p.number)} onChange={(v) => set({ players: draft.players.map((x, k) => (k === i ? { ...x, number: Math.max(0, Math.min(999, Number.parseInt(v, 10) || 0)) } : x)) })}>
                  <Label className="text-xs">{t.teams.playerNumber}</Label>
                  <Input inputMode="numeric" className="tabular" />
                </TextField>
                <TextField className="min-w-0 flex-1" value={p.name} onChange={(name) => set({ players: draft.players.map((x, k) => (k === i ? { ...x, name } : x)) })}>
                  <Label className="text-xs">{t.teams.playerName}</Label>
                  <Input maxLength={80} />
                </TextField>
                <Button className="sm:order-2" size="sm" variant="danger-soft" isIconOnly aria-label={`${t.teams.removePlayer}: ${p.name || p.number}`} onPress={() => set({ players: draft.players.filter((_, k) => k !== i) })}>
                  <Trash2 size={16} aria-hidden />
                </Button>
                <TextField className="order-1 w-full sm:w-40 sm:order-1" value={p.position} onChange={(position) => set({ players: draft.players.map((x, k) => (k === i ? { ...x, position } : x)) })}>
                  <Label className="text-xs">{t.teams.playerPosition}</Label>
                  <Input maxLength={20} />
                </TextField>
              </div>
            ))}
            <div>
              <Button size="sm" variant="secondary" isDisabled={draft.players.length >= 40} onPress={() => set({ players: [...draft.players, { number: 0, name: "", position: "", photoMediaId: null }] })}>
                <Plus size={16} aria-hidden />
                {t.teams.addPlayer}
              </Button>
            </div>
            <div className="flex flex-col gap-2 rounded-xl bg-[var(--surface-secondary)] p-3">
              <TextField value={paste} onChange={setPaste}>
                <Label>{t.teams.pasteTitle}</Label>
                <TextArea rows={3} />
                <p className="text-xs text-[var(--muted)]">{t.teams.pasteHelp}</p>
              </TextField>
              <div className="flex items-center gap-3">
                <Button size="sm" variant="secondary" isDisabled={!paste.trim()} onPress={addPasted}>{t.teams.pasteAdd}</Button>
                {pasteNote ? <span className="text-xs text-[var(--muted)]" role="status">{pasteNote}</span> : null}
              </div>
            </div>
          </div>

          <ShareGroups groups={groups} value={draft.groupIds ?? []} onChange={(ids) => set({ groupIds: ids })} readOnlyOwner={memberOnly?.ownerName} />
        </div>
      </ResponsiveOverlay>
      {guard.dialog}
    </>
  );
}
