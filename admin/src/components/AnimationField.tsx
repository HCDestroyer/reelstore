import { Input, Label, TextField } from "@heroui/react";
import { paramValues } from "../animations";
import { t } from "../i18n/es";
import type { Animation, AnimationParam, ZoneContent } from "../types";
import { AnimationPreview } from "./AnimationPreview";
import { SelectField } from "./SelectField";

interface Props {
  label: string;
  value: ZoneContent;
  onChange: (value: ZoneContent) => void;
  animations: readonly Animation[];
}

function ParamField({ param, value, onChange }: { param: AnimationParam; value: string | number; onChange: (v: string | number) => void }) {
  if (param.type === "color") {
    return (
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium">{param.label}</span>
        <input type="color" aria-label={param.label} value={String(value)} onChange={(e) => onChange(e.target.value)} className="h-10 w-14 cursor-pointer rounded-lg border border-[var(--border)] bg-transparent p-1" />
      </div>
    );
  }
  return (
    <TextField value={String(value)} onChange={(v) => onChange(param.type === "number" ? (Number.isFinite(Number(v)) && v.trim() !== "" ? Number(v) : 0) : v)}>
      <Label>{param.label}</Label>
      <Input maxLength={100} inputMode={param.type === "number" ? "decimal" : undefined} />
    </TextField>
  );
}

/** Choosing an animation of the library for a zone, with "Ajustes de este uso": the parameters it declares, which only change this use. */
export function AnimationField({ label, value, onChange, animations }: Props) {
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
          <AnimationPreview design={chosen} params={params} height={72} />
          {chosen.params.length > 0 ? (
            <div className="flex flex-col gap-2">
              <span className="text-sm font-semibold">{t.animations.useSettings}</span>
              <p className="text-xs text-[var(--muted)]">{t.animations.useSettingsHelp}</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {chosen.params.map((p) => (
                  <ParamField key={p.id} param={p} value={params[p.id] ?? p.default} onChange={(v) => onChange({ type: "animation", animationId: current.animationId, params: { ...current.params, [p.id]: v } })} />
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
