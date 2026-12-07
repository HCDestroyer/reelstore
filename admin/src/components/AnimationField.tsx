import { Input, Label, TextField } from "@heroui/react";
import { paramValues } from "../animations";
import { t } from "../i18n/es";
import { mediaUrl } from "../api";
import type { Animation, AnimationParam, Media, Team, ZoneContent } from "../types";
import { ContentPickerField } from "./ContentPicker";
import { AnimationPreview } from "./AnimationPreview";
import { SelectField } from "./SelectField";

interface Props {
  label: string;
  value: ZoneContent;
  onChange: (value: ZoneContent) => void;
  animations: readonly Animation[];
  media: readonly Media[];
  teams?: readonly Team[];
}

function ParamField({ param, value, onChange, media }: { param: AnimationParam; value: string | number | null; onChange: (v: string | number | null) => void; media: readonly Media[] }) {
  if (param.type === "team") return null; // drawn by TeamParam: it needs two values
  if (param.type === "image") {
    return (
      <ContentPickerField
        role="image"
        label={param.label}
        value={typeof value === "string" ? { type: "media", mediaId: value } : null}
        media={media}
        sponsors={[]}
        onChange={(c) => onChange(c?.type === "media" ? c.mediaId : null)}
      />
    );
  }
  if (param.type === "color") {
    return (
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium">{param.label}</span>
        <input type="color" aria-label={param.label} value={String(value ?? "#000000")} onChange={(e) => onChange(e.target.value)} className="h-10 w-14 cursor-pointer rounded-lg border border-[var(--border)] bg-transparent p-1" />
      </div>
    );
  }
  return (
    <TextField value={String(value ?? "")} onChange={(v) => onChange(param.type === "number" ? (Number.isFinite(Number(v)) && v.trim() !== "" ? Number(v) : 0) : v)}>
      <Label>{param.label}</Label>
      <Input maxLength={100} inputMode={param.type === "number" ? "decimal" : undefined} />
    </TextField>
  );
}

/** A team parameter: choose a team of the library, or type a name. Stored as `<id>` (the name) and `<id>Team` (the team). */
function TeamParam({ param, teams, current, onChange }: { param: AnimationParam; teams: readonly Team[]; current: Record<string, string | number>; onChange: (next: Record<string, string | number>) => void }) {
  const teamId = typeof current[`${param.id}Team`] === "string" ? String(current[`${param.id}Team`]) : "";
  const typed = typeof current[param.id] === "string" ? String(current[param.id]) : String(param.default ?? "");
  return (
    <div className="flex flex-col gap-2" data-team-param={param.id}>
      <SelectField<string>
        label={`${param.label} · ${t.teams.pickTeam}`}
        value={teamId}
        options={[{ value: "", label: t.teams.pickNone }, ...teams.map((x) => ({ value: x.id, label: x.name }))]}
        onChange={(id) => {
          const next = { ...current };
          if (id) next[`${param.id}Team`] = id;
          else delete next[`${param.id}Team`];
          onChange(next);
        }}
      />
      {!teamId ? (
        <TextField value={typed} onChange={(v) => onChange({ ...current, [param.id]: v })}>
          <Label>{`${param.label} · ${t.teams.typedName}`}</Label>
          <Input maxLength={100} />
          <p className="text-xs text-[var(--muted)]">{t.teams.typedNameHelp}</p>
        </TextField>
      ) : null}
    </div>
  );
}

/** Choosing an animation of the library for a zone, with "Ajustes de este uso": the parameters it declares, which only change this use. */
export function AnimationField({ label, value, onChange, animations, media, teams = [] }: Props) {
  const imageUrl = (id: string) => { const m = media.find((x) => x.id === id && x.type === "image"); return m ? mediaUrl(m) : null; };
  const current = value?.type === "animation" ? value : null;
  const chosen = current ? animations.find((a) => a.id === current.animationId) : undefined;
  const params = chosen ? paramValues(chosen.params, current?.params) : {};

  if (animations.length === 0 && !current) return <p className="text-sm text-[var(--muted)]">{t.animations.pickEmpty}</p>;
  return (
    <div className="flex flex-col gap-3" data-testid="animation-field">
      <SelectField<string>
        label={label}
        value={current?.animationId ?? ""}
        options={[...(current && !chosen ? [{ value: current.animationId, label: t.animations.missing }] : []), ...(current ? [] : [{ value: "", label: t.animations.pickNone }]), ...animations.map((a) => ({ value: a.id, label: a.name }))]}
        onChange={(id) => {
          const next = animations.find((a) => a.id === id);
          onChange(next ? { type: "animation", animationId: next.id, params: {} } : null);
        }}
      />
      {chosen && current ? (
        <>
          <AnimationPreview design={chosen} params={current?.params} height={72} imageUrl={imageUrl} teams={teams} />
          {chosen.params.length > 0 ? (
            <div className="flex flex-col gap-2">
              <span className="text-sm font-semibold">{t.animations.useSettings}</span>
              <p className="text-xs text-[var(--muted)]">{t.animations.useSettingsHelp}</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {chosen.params.map((p) => p.type === "team" ? (
                  <TeamParam key={p.id} param={p} teams={teams} current={current.params} onChange={(params) => onChange({ type: "animation", animationId: current.animationId, params })} />
                ) : (
                  <ParamField
                    key={p.id}
                    param={p}
                    media={media}
                    value={params[p.id] ?? p.default}
                    onChange={(v) => {
                      const next = { ...current.params };
                      if (v === null) delete next[p.id];
                      else next[p.id] = v;
                      onChange({ type: "animation", animationId: current.animationId, params: next });
                    }}
                  />
                ))}
              </div>
            </div>
          ) : null}
          {chosen.controls.length > 0 ? (
            <div className="flex flex-col gap-1">
              <span className="text-sm font-semibold">{t.animations.controlsTitle}</span>
              <p className="text-xs text-[var(--muted)]">{t.animations.controlsHelp}</p>
              <div className="flex flex-wrap gap-1.5">
                {chosen.controls.map((c) => (
                  <span key={c.id} className="rounded-full bg-[var(--surface-secondary)] px-2.5 py-1 text-xs">{c.label}</span>
                ))}
              </div>
            </div>
          ) : null}
        </>
      ) : null}
      <p className="text-xs text-[var(--muted)]">{t.animations.zoneHelp}</p>
    </div>
  );
}
