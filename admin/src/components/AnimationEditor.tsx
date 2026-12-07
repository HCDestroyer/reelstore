import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Card, Input, Label, TextField, toast } from "@heroui/react";
import { ArrowDown, ArrowLeft, ArrowUp, Copy, Plus, RotateCcw, Trash2 } from "lucide-react";
import { api, ApiError } from "../api";
import {
  addElement, clockNamesOf, addEvent, addKey, duplicateElement, addParam, addTrack, applyPreset, EASES, PROPS, removeKey, removeTrack, setKey, elementsOf, getMotion, moveElement, presetsFor, problemsOf, removeElement, removeEvent, removeParam, removeTracksOf, setDuration, setMotion, updateElement, kindOf,
  type Draft, type Element, type MotionName,
} from "../animEditor";
import { ANIMATION_CATEGORIES, type Animation, type AnimationControl, type AnimationPanelPeriod, type AnimationParam } from "../types";
import { fmt, t } from "../i18n/es";
import { AnimationPreview } from "./AnimationPreview";
import { SelectField } from "./SelectField";

const LIST = "#/animations";

function Num({ label, value, onChange, step = 1, min, max }: { label: string; value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number }) {
  return (
    <TextField value={String(value)} onChange={(v) => { const n = Number(v); if (v.trim() !== "" && Number.isFinite(n)) onChange(Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n))); }}>
      <Label className="text-xs">{label}</Label>
      <Input inputMode="decimal" className="tabular" data-step={step} />
    </TextField>
  );
}

function Swatch({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium">{label}</span>
      <input type="color" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="h-10 w-14 cursor-pointer rounded-lg border border-[var(--border)] bg-transparent p-1" />
    </div>
  );
}

const toDraft = (a?: Animation): Draft =>
  a
    ? { name: a.name, description: a.description, category: a.category, weight: a.weight, elements: structuredClone(a.elements), motions: structuredClone(a.motions), rules: structuredClone(a.rules), params: structuredClone(a.params), controls: structuredClone(a.controls), vars: (a as unknown as Draft).vars, clocks: (a as unknown as Draft).clocks, aspect: a.aspect, panel: structuredClone(a.panel ?? null) }
    : { name: t.animEditor.titleNew, description: "", category: "otro", weight: "light", elements: [], motions: { in: null, out: null, loop: null, events: {} }, rules: [], params: [], controls: [], vars: {}, clocks: [] };

interface Props {
  animation?: Animation;
  onSaved: () => void;
}

type Tab = "elementos" | "movimientos" | "datos" | "ficha";

/** A card section with a title: the editor never nests a bordered box inside a bordered box. */
function Section({ title, help, children, testId }: { title: string; help?: string; children: React.ReactNode; testId?: string }) {
  return (
    <section className="flex min-w-0 flex-col gap-3" data-testid={testId}>
      <div>
        <h3 className="text-base font-semibold">{title}</h3>
        {help ? <p className="text-xs text-[var(--muted)]">{help}</p> : null}
      </div>
      {children}
    </section>
  );
}

/**
 * The editor of an animation. Four tabs keep each task short on a phone and on a desktop: Elementos (what is drawn), Movimientos (how it moves, with
 * ready-made movements one tap away), Datos (parameters, rules and control buttons) and Ficha (name and kind). The real animation stays in view: beside the
 * editor on a wide screen, pinned to the top on a phone.
 */
export function AnimationEditor({ animation, onSaved }: Props) {
  const [start] = useState(() => toDraft(animation));
  const initial = useMemo(() => JSON.stringify(start), [start]);
  const [draft, setDraft] = useState<Draft>(start);
  const [tab, setTab] = useState<Tab>(animation ? "elementos" : "ficha");
  const [selected, setSelected] = useState<string | null>(null);
  const [motion, setMotionName] = useState<MotionName>("in");
  const [openEl, setOpenEl] = useState<string | null>(null);
  const [showKeys, setShowKeys] = useState(false);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [newEvent, setNewEvent] = useState("");
  const [replay, setReplay] = useState(0);
  const dirty = JSON.stringify(draft) !== initial && !saved;
  const problems = problemsOf(draft);
  const els = elementsOf(draft);
  const lastHash = useRef(location.hash);

  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    const onHash = () => {
      if (location.hash.startsWith("#/animations/edit/")) { lastHash.current = location.hash; return; }
      if (!confirm(`${t.common.unsavedTitle}\n${t.common.unsavedBody}`)) location.replace(lastHash.current);
    };
    addEventListener("beforeunload", beforeUnload);
    addEventListener("hashchange", onHash);
    return () => { removeEventListener("beforeunload", beforeUnload); removeEventListener("hashchange", onHash); };
  }, [dirty]);

  const set = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }));
  const edit = (f: (d: Draft) => Draft) => setDraft((d) => f(d));
  const colorParams = draft.params.flatMap((p) => (p.type === "color" ? [p.id] : p.type === "team" ? [`${p.id}.color`, `${p.id}.color2`] : []));
  const imageParams = draft.params.flatMap((p) => (p.type === "image" ? [p.id] : p.type === "team" ? [`${p.id}.logo`] : []));
  const eventNames = Object.keys(draft.motions.events);
  const current = getMotion(draft, motion);
  const kind = kindOf(motion);

  const save = async () => {
    if (problems.length > 0) return;
    setPending(true);
    try {
      const body = { ...draft, ...(animation ? { groupIds: animation.groupIds } : {}) };
      if (animation) await api.updateAnimation(animation.id, body);
      else await api.createAnimation(body);
      setSaved(true);
      toast.success(t.animEditor.saved);
      onSaved();
      setTimeout(() => { location.hash = LIST; }, 0);
    } catch (e) {
      toast.danger(fmt(t.animEditor.saveFailed, { detail: e instanceof ApiError ? e.message : String(e) }));
    } finally {
      setPending(false);
    }
  };
  const back = () => { location.hash = LIST; };

  // ------------------------------------------------------------------------------------------------------ elements
  const elementForm = (e: Element) => {
    const upd = (change: Partial<Element>) => edit((d) => updateElement(d, e.id, change));
    return (
      <div className="flex min-w-0 flex-col gap-3 rounded-xl bg-[var(--surface-secondary)] p-3" data-testid="element-form">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Num label={t.animEditor.x} value={e.x} onChange={(x) => upd({ x })} min={-100} max={200} />
          <Num label={t.animEditor.y} value={e.y} onChange={(y) => upd({ y })} min={-100} max={200} />
          <Num label={t.animEditor.w} value={e.w} onChange={(w) => upd({ w })} min={0} max={300} />
          <Num label={t.animEditor.h} value={e.h} onChange={(h) => upd({ h })} min={0} max={300} />
        </div>
        {e.type !== "image" ? (
          <div className="flex flex-wrap items-end gap-3">
            <Swatch label={t.animEditor.bg} value={e.bg ?? "#000000"} onChange={(bg) => upd({ bg })} />
            <Button size="sm" variant={e.bg === null ? "primary" : "secondary"} onPress={() => upd({ bg: e.bg === null ? "#5b4bf0" : null })}>{t.animEditor.noBg}</Button>
            {colorParams.length > 0 ? (
              <SelectField<string> className="min-w-40 flex-1" label={t.animEditor.bgFrom} value={e.bgParam ?? ""} options={[{ value: "", label: t.animEditor.bgNone }, ...colorParams.map((id) => ({ value: id, label: id }))]} onChange={(v) => edit((d) => { const u = updateElement(d, e.id, v ? { bgParam: v } : {}); if (v) return u; return { ...u, elements: elementsOf(u).map((x) => { if (x.id !== e.id) return x; const { bgParam: _drop, ...rest } = x; void _drop; return rest; }) }; })} />
            ) : null}
          </div>
        ) : null}
        {e.type === "box" ? (
          <div className="flex min-w-0 flex-col gap-2" data-testid="shape-form">
            <span className="text-sm font-medium">{t.animEditor.shapeTitle}</span>
            <div className="flex flex-wrap items-end gap-3">
              <SelectField<string> className="w-52" label={t.animEditor.clip} value={e.clip ?? "none"} options={(Object.keys(t.animEditor.clips) as (keyof typeof t.animEditor.clips)[]).map((k) => ({ value: k, label: t.animEditor.clips[k] }))} onChange={(v) => edit((d) => { const u = updateElement(d, e.id, v === "none" ? {} : { clip: v as Element["clip"] }); return v === "none" ? { ...u, elements: elementsOf(u).map((x) => { if (x.id !== e.id) return x; const { clip: _c, ...rest } = x; void _c; return rest; }) } : u; })} />
              <div className="w-28"><Num label={t.animEditor.skew} value={e.skew ?? 0} onChange={(skew) => upd({ skew })} min={-45} max={45} /></div>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <Button size="sm" variant={e.gradient ? "primary" : "secondary"} isDisabled={e.bg === null} onPress={() => edit((d) => { const u = updateElement(d, e.id, e.gradient ? {} : { gradient: { to: "#0a1a8a", angle: 90 } }); return e.gradient ? { ...u, elements: elementsOf(u).map((x) => { if (x.id !== e.id) return x; const { gradient: _g, ...rest } = x; void _g; return rest; }) } : u; })}>{t.animEditor.gradient}</Button>
              {e.gradient ? (
                <>
                  <Swatch label={t.animEditor.gradientTo} value={e.gradient.to} onChange={(to) => upd({ gradient: { ...e.gradient!, to } })} />
                  <div className="w-24"><Num label="°" value={e.gradient.angle} onChange={(angle) => upd({ gradient: { ...e.gradient!, angle } })} min={0} max={360} /></div>
                </>
              ) : null}
            </div>
          </div>
        ) : null}
        {e.type === "box" ? (
          <div className="flex min-w-0 flex-col gap-2" data-testid="fill-form">
            <span className="text-sm font-medium">{t.animEditor.fillTitle}</span>
            <p className="text-xs text-[var(--muted)]">{t.animEditor.fillHelp}</p>
            <div className="flex flex-wrap items-end gap-3">
              <SelectField<string> className="w-44" label={t.animEditor.fillTitle} hideLabel value={e.fill ? (e.fill.clock !== undefined ? "clock" : "var") : "none"} options={[{ value: "none", label: t.animEditor.fillNone }, { value: "var", label: t.animEditor.fillVar }, { value: "clock", label: t.animEditor.fillClock }]} onChange={(v) => edit((d) => { const u = updateElement(d, e.id, v === "none" ? {} : { fill: v === "var" ? { var: "local.posesion", min: 0, max: 100 } : { clock: "reloj", min: 0, max: 5400 } }); return v === "none" ? { ...u, elements: elementsOf(u).map((x) => { if (x.id !== e.id) return x; const { fill: _f, ...rest } = x; void _f; return rest; }) } : u; })} />
              {e.fill ? (
                <>
                  <TextField className="min-w-32 flex-1" value={e.fill.clock ?? e.fill.var ?? ""} onChange={(v) => upd({ fill: e.fill!.clock !== undefined ? { clock: v, min: e.fill!.min, max: e.fill!.max } : { var: v, min: e.fill!.min, max: e.fill!.max } })}>
                    <Label className="text-xs">{t.animEditor.fillName}</Label>
                    <Input maxLength={40} />
                  </TextField>
                  <div className="w-20"><Num label={t.animEditor.fillMin} value={e.fill.min} onChange={(min) => upd({ fill: { ...e.fill!, min } })} /></div>
                  <div className="w-24"><Num label={t.animEditor.fillMax} value={e.fill.max} onChange={(max) => upd({ fill: { ...e.fill!, max } })} /></div>
                </>
              ) : null}
            </div>
          </div>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <Num label={t.animEditor.radius} value={e.radius} onChange={(radius) => upd({ radius })} min={0} max={100} />
          <Num label={t.animEditor.opacity} value={e.opacity} onChange={(opacity) => upd({ opacity })} min={0} max={1} step={0.05} />
        </div>
        {e.type === "text" && e.style ? (
          <>
            <TextField value={e.text ?? ""} onChange={(text) => upd({ text })}>
              <Label>{t.animEditor.text}</Label>
              <Input maxLength={200} />
              <p className="text-xs text-[var(--muted)]">{t.animEditor.textHelp}</p>
            </TextField>
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-28"><Num label={t.animEditor.size} value={e.style.size} onChange={(size) => upd({ style: { ...e.style!, size } })} min={0.5} max={100} /></div>
              <Swatch label={t.animEditor.color} value={e.style.color} onChange={(color) => upd({ style: { ...e.style!, color } })} />
              <SelectField<"left" | "center" | "right"> className="w-36" label={t.animEditor.align} value={e.style.align} options={[{ value: "left", label: t.animEditor.left }, { value: "center", label: t.animEditor.center }, { value: "right", label: t.animEditor.right }]} onChange={(align) => upd({ style: { ...e.style!, align } })} />
              <Button size="sm" variant={e.style.weight === "bold" ? "primary" : "secondary"} onPress={() => upd({ style: { ...e.style!, weight: e.style!.weight === "bold" ? "normal" : "bold" } })}>{t.animEditor.bold}</Button>
            </div>
            <p className="text-xs text-[var(--muted)]">{t.animEditor.sizeHelp}</p>
          </>
        ) : null}
        {e.type === "image" ? (
          <div className="flex flex-wrap items-end gap-3">
            <SelectField<string> className="min-w-44 flex-1" label={t.animEditor.imageFrom} value={e.imageParam ?? ""} options={[{ value: "", label: t.animEditor.imageNone }, ...imageParams.map((id) => ({ value: id, label: id }))]} onChange={(imageParam) => upd({ imageParam })} />
            <SelectField<"contain" | "cover"> className="w-36" label={t.animEditor.fit} value={e.fit ?? "contain"} options={[{ value: "contain", label: t.animEditor.contain }, { value: "cover", label: t.animEditor.cover }]} onChange={(fit) => upd({ fit })} />
          </div>
        ) : null}
      </div>
    );
  };

  const elementsTab = (
    <Section title={t.animEditor.elements} help={t.animEditor.elementsHelp}>
      <div className="flex flex-wrap gap-2">
        {(["box", "text", "image"] as const).map((type) => (
          <Button key={type} size="sm" variant="secondary" isDisabled={els.length >= 40} onPress={() => { const r = addElement(draft, type); setDraft(r.draft); setSelected(r.id); }}>
            <Plus size={16} aria-hidden />
            {type === "box" ? t.animEditor.addBox : type === "text" ? t.animEditor.addText : t.animEditor.addImage}
          </Button>
        ))}
      </div>
      {els.length === 0 ? <p className="rounded-lg bg-[var(--surface-secondary)] p-3 text-sm text-[var(--muted)]">{t.animEditor.noElements}</p> : null}
      <div className="flex min-w-0 flex-col gap-1.5" data-testid="element-list">
        {els.map((e, i) => (
          <div key={e.id} data-element={e.id} className="flex min-w-0 flex-col gap-2">
            <div className={`flex min-w-0 items-center gap-1.5 rounded-lg border px-2 py-1.5 ${e.id === selected ? "border-[var(--accent)] bg-[var(--surface-secondary)]" : "border-[var(--border)]"}`}>
              <button type="button" className="min-h-9 min-w-0 flex-1 truncate text-left text-sm" onClick={() => setSelected(e.id === selected ? null : e.id)} aria-expanded={e.id === selected} aria-label={`${e.id}`}>
                <span className="font-mono text-xs text-[var(--muted)]">{e.type}</span> {e.id}{e.type === "text" ? ` · ${(e.text ?? "").slice(0, 24)}` : ""}
              </button>
              <Button size="sm" variant="tertiary" isIconOnly aria-label={`${t.animEditor.moveUp}: ${e.id}`} isDisabled={i === 0} onPress={() => edit((d) => moveElement(d, e.id, -1))}><ArrowUp size={14} aria-hidden /></Button>
              <Button size="sm" variant="tertiary" isIconOnly aria-label={`${t.animEditor.moveDown}: ${e.id}`} isDisabled={i === els.length - 1} onPress={() => edit((d) => moveElement(d, e.id, 1))}><ArrowDown size={14} aria-hidden /></Button>
              <Button size="sm" variant="tertiary" isIconOnly aria-label={`${t.animEditor.duplicate}: ${e.id}`} isDisabled={els.length >= 40} onPress={() => { const r = duplicateElement(draft, e.id); setDraft(r.draft); setSelected(r.id); }}><Copy size={14} aria-hidden /></Button>
              <Button size="sm" variant="danger-soft" isIconOnly aria-label={`${t.animEditor.remove}: ${e.id}`} onPress={() => { edit((d) => removeElement(d, e.id)); if (selected === e.id) setSelected(null); }}><Trash2 size={14} aria-hidden /></Button>
            </div>
            {e.id === selected ? elementForm(e) : null}
          </div>
        ))}
      </div>
    </Section>
  );

  // ----------------------------------------------------------------------------------------------------- motions
  const motionTabs: { name: MotionName; label: string }[] = [{ name: "in", label: t.animEditor.mIn }, { name: "out", label: t.animEditor.mOut }, { name: "loop", label: t.animEditor.mLoop }, ...eventNames.map((n) => ({ name: `event:${n}` as MotionName, label: `${t.animEditor.mEvents}: ${n}` }))];
  const presets = presetsFor(kind);

  const movementsTab = (
    <Section title={t.animEditor.motions} help={t.animEditor.motionsHelp} testId="motions">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t.animEditor.motions}>
        {motionTabs.map((m) => (
          <Button key={m.name} size="sm" variant={motion === m.name ? "primary" : "tertiary"} onPress={() => { setMotionName(m.name); setOpenEl(null); }} aria-pressed={motion === m.name}>{m.label}</Button>
        ))}
      </div>
      {kind === "event" ? <p className="text-xs text-[var(--muted)]">{t.animEditor.eventsHelp}</p> : null}
      {current ? (
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-36"><Num label={t.animEditor.duration} value={current.durationMs} onChange={(ms) => edit((d) => setDuration(d, motion, ms))} min={0} max={600000} step={50} /></div>
            {kind !== "event" ? <Button size="sm" variant="danger-soft" onPress={() => edit((d) => setMotion(d, motion, null))}>{t.animEditor.deleteMotion}</Button> : <Button size="sm" variant="danger-soft" onPress={() => { edit((d) => removeEvent(d, motion.slice(6))); setMotionName("in"); }}>{t.animEditor.removeEvent}</Button>}
          </div>
          {els.length > 1 ? (
            <div className="flex flex-wrap items-center gap-1.5" data-testid="preset-all">
              <span className="text-xs font-medium">{t.animEditor.forAll}</span>
              {presets.map((p) => (
                <Button key={p.id} size="sm" variant="tertiary" onPress={() => edit((d) => elementsOf(d).reduce((acc, e) => applyPreset(acc, motion, e.id, p.id), d))}>{p.label}</Button>
              ))}
            </div>
          ) : null}
          <div className="flex min-w-0 flex-col gap-1.5">
            {els.map((e) => {
              const tracks = current.tracks.filter((tr) => tr.el === e.id);
              const open = openEl === e.id;
              return (
                <div key={e.id} className={`flex min-w-0 flex-col gap-2 rounded-lg border px-2 py-1.5 ${open ? "border-[var(--accent)]" : "border-[var(--border)]"}`} data-motion-row={e.id}>
                  <button type="button" className="flex min-h-9 min-w-0 items-center gap-2 text-left" aria-expanded={open} onClick={() => { setOpenEl(open ? null : e.id); setShowKeys(false); }}>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{e.id}</span>
                    <span className="min-w-0 truncate text-xs text-[var(--muted)]">{tracks.length ? `${fmt(t.animEditor.tracksOf, { n: tracks.length })} · ${[...new Set(tracks.map((tr) => tr.prop))].join(", ")}` : t.animEditor.noMotion}</span>
                  </button>
                  {open ? (
                    <div className="flex min-w-0 flex-col gap-3 pb-1">
                      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t.animEditor.putMotion}>
                        {presets.map((p) => (
                          <Button key={p.id} size="sm" variant="secondary" onPress={() => edit((d) => applyPreset(d, motion, e.id, p.id))}>{p.label}</Button>
                        ))}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant={showKeys ? "primary" : "tertiary"} aria-pressed={showKeys} onPress={() => setShowKeys(!showKeys)}>{t.animEditor.keyframes}</Button>
                        <Button size="sm" variant="danger-soft" isDisabled={tracks.length === 0} onPress={() => edit((d) => removeTracksOf(d, motion, e.id))}>{t.animEditor.clearTracks}</Button>
                      </div>
                      {showKeys ? keyframesPanel(e.id, tracks) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : kind === "event" ? null : (
        <div><Button size="sm" variant="secondary" onPress={() => edit((d) => setMotion(d, motion, { durationMs: motion === "loop" ? 2000 : 600, tracks: [] }))}>{t.animEditor.createMotion}</Button></div>
      )}
      <div className="flex flex-wrap items-end gap-2 border-t border-[var(--border)] pt-3">
        <TextField value={newEvent} onChange={setNewEvent} className="min-w-40 flex-1">
          <Label className="text-xs">{t.animEditor.newEvent}</Label>
          <Input maxLength={40} placeholder="gol" />
        </TextField>
        <Button size="sm" variant="secondary" isDisabled={!newEvent.trim()} onPress={() => { const name = newEvent.trim(); edit((d) => addEvent(d, name)); setMotionName(`event:${name}`); setNewEvent(""); setOpenEl(null); }}>
          <Plus size={16} aria-hidden />
          {t.animEditor.addEvent}
        </Button>
        {eventNames.length === 0 ? <p className="w-full text-xs text-[var(--muted)]">{t.animEditor.noEvents}</p> : null}
      </div>
    </Section>
  );

  function keyframesPanel(elId: string, tracks: NonNullable<ReturnType<typeof getMotion>>["tracks"]) {
    return (
      <div className="flex min-w-0 flex-col gap-3 rounded-xl bg-[var(--surface-secondary)] p-3" data-keyframes={elId}>
        <p className="text-xs text-[var(--muted)]">{t.animEditor.keyframesHelp}</p>
        {tracks.map((tr) => (
          <div key={tr.prop} className="flex min-w-0 flex-col gap-2" data-track={tr.prop}>
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">{t.animEditor.props_[tr.prop as keyof typeof t.animEditor.props_] ?? tr.prop}</span>
              <Button size="sm" variant="danger-soft" onPress={() => edit((d) => removeTrack(d, motion, elId, tr.prop))}>{t.animEditor.removeTrack}</Button>
            </div>
            {tr.keys.map((key, ki) => (
              <div key={ki} className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2" data-key={ki}>
                <Num label={t.animEditor.keyTime} value={key.t} onChange={(v) => edit((d) => setKey(d, motion, elId, tr.prop, ki, { t: v }))} min={0} max={current?.durationMs ?? 0} step={50} />
                <Num label={t.animEditor.keyValue} value={key.v} onChange={(v) => edit((d) => setKey(d, motion, elId, tr.prop, ki, { v }))} step={0.1} />
                <Button size="sm" variant="danger-soft" isIconOnly aria-label={`${t.animEditor.removeKey} ${ki + 1}`} isDisabled={tr.keys.length <= 1} onPress={() => edit((d) => removeKey(d, motion, elId, tr.prop, ki))}><Trash2 size={14} aria-hidden /></Button>
                <div className="col-span-3"><SelectField<string> label={t.animEditor.keyEase} value={key.ease ?? "linear"} options={EASES.map((x) => ({ value: x, label: t.animEditor.eases[x] }))} onChange={(ease) => edit((d) => setKey(d, motion, elId, tr.prop, ki, { ease }))} /></div>
              </div>
            ))}
            <div><Button size="sm" variant="secondary" isDisabled={tr.keys.length >= 64} onPress={() => edit((d) => addKey(d, motion, elId, tr.prop))}><Plus size={14} aria-hidden />{t.animEditor.addKey}</Button></div>
          </div>
        ))}
        <SelectField<string>
          label={`${t.animEditor.addTrack} ${elId}`}
          hideLabel
          value=""
          options={[{ value: "", label: `+ ${t.animEditor.addTrack}` }, ...PROPS.filter((p) => !tracks.some((tr) => tr.prop === p)).map((p) => ({ value: p, label: t.animEditor.props_[p] }))]}
          onChange={(p) => { if (p) edit((d) => addTrack(d, motion, elId, p as (typeof PROPS)[number])); }}
        />
      </div>
    );
  }

  // ------------------------------------------------------------------------------------------------------ data
  const rowActions = (label: string, onRemove: () => void) => (
    <Button size="sm" variant="danger-soft" isIconOnly aria-label={label} onPress={onRemove}><Trash2 size={14} aria-hidden /></Button>
  );

  const dataTab = (
    <div className="flex min-w-0 flex-col gap-6">
      <Section title={t.animEditor.params} help={t.animEditor.paramsHelp} testId="params">
        <div className="flex flex-wrap gap-2">
          {(["text", "color", "number", "image", "team"] as const).map((type) => (
            <Button key={type} size="sm" variant="secondary" isDisabled={draft.params.length >= 20} onPress={() => edit((d) => addParam(d, type))}>
              <Plus size={16} aria-hidden />
              {t.animEditor.paramTypes[type]}
            </Button>
          ))}
        </div>
        {draft.params.map((p, i) => (
          <div key={p.id} className="flex min-w-0 flex-col gap-2 border-t border-[var(--border)] pt-3 first:border-t-0 first:pt-0" data-param={p.id}>
            <div className="flex min-w-0 items-end gap-2">
              <TextField className="min-w-0 flex-1" value={p.label} onChange={(label) => edit((d) => ({ ...d, params: d.params.map((x, k) => (k === i ? { ...x, label } : x)) }))}>
                <Label className="text-xs">{`${t.animEditor.paramLabel} (${t.animEditor.paramTypes[p.type]} · ${p.id})`}</Label>
                <Input maxLength={80} />
              </TextField>
              {rowActions(`${t.animEditor.remove}: ${p.label}`, () => edit((d) => removeParam(d, p.id)))}
            </div>
            {p.type === "text" || p.type === "team" ? (
              <TextField value={String(p.default ?? "")} onChange={(v) => edit((d) => ({ ...d, params: d.params.map((x, k) => (k === i ? ({ ...x, default: v } as AnimationParam) : x)) }))}>
                <Label className="text-xs">{t.animEditor.paramDefault}</Label>
                <Input maxLength={100} />
              </TextField>
            ) : p.type === "color" ? (
              <Swatch label={t.animEditor.paramDefault} value={String(p.default)} onChange={(v) => edit((d) => ({ ...d, params: d.params.map((x, k) => (k === i ? ({ ...x, default: v } as AnimationParam) : x)) }))} />
            ) : p.type === "number" ? (
              <div className="w-32"><Num label={t.animEditor.paramDefault} value={Number(p.default)} onChange={(v) => edit((d) => ({ ...d, params: d.params.map((x, k) => (k === i ? ({ ...x, default: v } as AnimationParam) : x)) }))} /></div>
            ) : null}
          </div>
        ))}
      </Section>

      <Section title={t.animEditor.rules} help={t.animEditor.rulesHelp} testId="rules">
        {draft.rules.map((r, i) => (
          <div key={`${r.var}-${i}`} className="flex min-w-0 flex-col gap-2 border-t border-[var(--border)] pt-3 first:border-t-0 first:pt-0">
            <div className="flex min-w-0 items-end gap-2">
              <TextField className="min-w-0 flex-1" value={r.var} onChange={(v) => edit((d) => ({ ...d, rules: d.rules.map((x, k) => (k === i ? { ...x, var: v } : x)) }))}>
                <Label className="text-xs">{t.animEditor.ruleVar}</Label>
                <Input maxLength={40} placeholder="local.goles" />
              </TextField>
              {rowActions(`${t.animEditor.remove}: ${r.var}`, () => edit((d) => ({ ...d, rules: d.rules.filter((_, k) => k !== i) })))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <SelectField<string> label={t.animEditor.ruleWhen} value={r.when} options={[{ value: "increase", label: t.animEditor.whenIncrease }, { value: "decrease", label: t.animEditor.whenDecrease }, { value: "change", label: t.animEditor.whenChange }]} onChange={(when) => edit((d) => ({ ...d, rules: d.rules.map((x, k) => (k === i ? { ...x, when: when as typeof r.when } : x)) }))} />
              <SelectField<string> label={t.animEditor.ruleEvent} value={r.event} options={eventNames.map((n) => ({ value: n, label: n }))} onChange={(event) => edit((d) => ({ ...d, rules: d.rules.map((x, k) => (k === i ? { ...x, event } : x)) }))} />
            </div>
          </div>
        ))}
        <div>
          <Button size="sm" variant="secondary" isDisabled={eventNames.length === 0 || draft.rules.length >= 12} onPress={() => edit((d) => ({ ...d, rules: [...d.rules, { var: "local.goles", when: "increase", event: eventNames[0]! }] }))}>
            <Plus size={16} aria-hidden />
            {t.animEditor.addRule}
          </Button>
          {eventNames.length === 0 ? <p className="mt-1 text-xs text-[var(--muted)]">{t.animEditor.rulesNeedEvent}</p> : null}
        </div>
      </Section>

      <Section title={t.animEditor.controls} help={t.animEditor.controlsHelp} testId="controls">
        {draft.controls.map((c, i) => {
          const upd = (change: Partial<AnimationControl>) => edit((d) => ({ ...d, controls: d.controls.map((x, k) => (k === i ? { ...x, ...change } : x)) }));
          return (
            <div key={c.id} className="flex min-w-0 flex-col gap-2 border-t border-[var(--border)] pt-3 first:border-t-0 first:pt-0" data-control={c.id}>
              <div className="flex min-w-0 items-end gap-2">
                <TextField className="min-w-0 flex-1" value={c.label} onChange={(label) => upd({ label })}>
                  <Label className="text-xs">{t.animEditor.controlLabel}</Label>
                  <Input maxLength={80} />
                </TextField>
                {rowActions(`${t.animEditor.remove}: ${c.label}`, () => edit((d) => ({ ...d, controls: d.controls.filter((_, k) => k !== i) })))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {c.kind === "set" ? (
                  <>
                    <TextField value={c.var ?? ""} onChange={(v) => upd({ var: v })}><Label className="text-xs">{t.animEditor.controlVar}</Label><Input maxLength={40} /></TextField>
                    <TextField value={String(c.value ?? "")} onChange={(v) => upd({ value: v })}><Label className="text-xs">{t.animEditor.controlValue}</Label><Input maxLength={100} /></TextField>
                  </>
                ) : c.kind === "add" ? (
                  <>
                    <TextField value={c.var ?? ""} onChange={(v) => upd({ var: v })}><Label className="text-xs">{t.animEditor.controlVar}</Label><Input maxLength={40} /></TextField>
                    <Num label={t.animEditor.controlDelta} value={c.delta ?? 1} onChange={(delta) => upd({ delta })} min={-1000} max={1000} />
                  </>
                ) : c.kind === "event" ? (
                  <SelectField<string> label={t.animEditor.ruleEvent} value={c.event ?? ""} options={eventNames.map((n) => ({ value: n, label: n }))} onChange={(event) => upd({ event })} />
                ) : (
                  <>
                    <TextField value={c.clock ?? ""} onChange={(v) => upd({ clock: v })}><Label className="text-xs">{t.animEditor.controlClock}</Label><Input maxLength={40} /></TextField>
                    <SelectField<string> label={t.animEditor.controlAction} value={c.action ?? "start"} options={[{ value: "start", label: t.animEditor.start }, { value: "stop", label: t.animEditor.stop }, { value: "reset", label: t.animEditor.reset }]} onChange={(action) => upd({ action: action as AnimationControl["action"] })} />
                  </>
                )}
              </div>
            </div>
          );
        })}
        <div className="flex flex-wrap gap-2">
          {([["add", t.animEditor.kindAdd], ["set", t.animEditor.kindSet], ["event", t.animEditor.kindEvent], ["clock", t.animEditor.kindClock]] as const).map(([kindOfControl, label]) => (
            <Button key={kindOfControl} size="sm" variant="secondary" isDisabled={draft.controls.length >= 16 || (kindOfControl === "event" && eventNames.length === 0)} onPress={() => edit((d) => {
              let n = 1;
              while (d.controls.some((x) => x.id === `c${n}`)) n++;
              const base = { id: `c${n}`, label: label, kind: kindOfControl } as AnimationControl;
              return { ...d, controls: [...d.controls, kindOfControl === "add" ? { ...base, var: "local.goles", delta: 1 } : kindOfControl === "set" ? { ...base, var: "aviso", value: "AVISO" } : kindOfControl === "event" ? { ...base, event: eventNames[0]! } : { ...base, clock: "reloj", action: "start" }] };
            })}>
              <Plus size={16} aria-hidden />
              {label}
            </Button>
          ))}
        </div>
      </Section>

      <Section title={t.animEditor.panelTitle} help={t.animEditor.panelHelp} testId="panel-layout">
        <TextField value={(draft.panel?.presets ?? []).join(", ")} onChange={(v) => edit((d) => ({ ...d, panel: { presets: v.split(/[ ,;]+/).map((x) => Number(x)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 600).slice(0, 8), periods: d.panel?.periods ?? [] } }))}>
          <Label>{t.animEditor.panelPresets}</Label>
          <Input inputMode="numeric" placeholder="20, 30, 45, 90" />
        </TextField>
        {(draft.panel?.periods ?? []).map((p, i) => {
          const upd = (change: Partial<AnimationPanelPeriod>) => edit((d) => ({ ...d, panel: { presets: d.panel?.presets ?? [], periods: (d.panel?.periods ?? []).map((x, k) => (k === i ? { ...x, ...change } : x)) } }));
          const clockNames = clockNamesOf(draft);
          return (
            <div key={i} className="flex min-w-0 flex-col gap-2 border-t border-[var(--border)] pt-3" data-period={i}>
              <div className="flex min-w-0 flex-wrap items-end gap-2">
                <div className="min-w-[8rem] flex-1">
                  <TextField value={p.label} onChange={(label) => upd({ label })}>
                    <Label>{t.animEditor.periodName}</Label>
                    <Input maxLength={20} />
                  </TextField>
                </div>
                {rowActions(`${t.animEditor.remove}: ${p.label}`, () => edit((d) => ({ ...d, panel: { presets: d.panel?.presets ?? [], periods: (d.panel?.periods ?? []).filter((_, k) => k !== i) } })))}
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <SelectField<string> label={t.animEditor.periodClock} value={p.clock} options={clockNames.map((n) => ({ value: n, label: n }))} onChange={(clock) => upd({ clock })} />
                <SelectField<string> label={t.animEditor.periodDir} value={p.dir} options={[{ value: "up", label: t.animEditor.dirUp }, { value: "down", label: t.animEditor.dirDown }]} onChange={(dir) => upd({ dir: dir as "up" | "down" })} />
                <TextField value={String(p.startMin)} onChange={(v) => upd({ startMin: Math.max(0, Math.min(600, Math.trunc(Number(v)) || 0)) })}>
                  <Label>{t.animEditor.periodStart}</Label>
                  <Input inputMode="numeric" />
                </TextField>
                <TextField value={String(p.limitMin)} onChange={(v) => upd({ limitMin: Math.max(1, Math.min(600, Math.trunc(Number(v)) || 1)) })}>
                  <Label>{t.animEditor.periodLimit}</Label>
                  <Input inputMode="numeric" />
                </TextField>
              </div>
            </div>
          );
        })}
        <div>
          <Button size="sm" variant="secondary" isDisabled={clockNamesOf(draft).length === 0 || (draft.panel?.periods.length ?? 0) >= 8} onPress={() => edit((d) => ({ ...d, panel: { presets: d.panel?.presets ?? [], periods: [...(d.panel?.periods ?? []), { label: `P${(d.panel?.periods.length ?? 0) + 1}`, clock: clockNamesOf(d)[0]!, dir: "up", limitMin: 45, startMin: 0 }] } }))}>
            <Plus size={16} aria-hidden />
            {t.animEditor.addPeriod}
          </Button>
          {clockNamesOf(draft).length === 0 ? <p className="mt-1 text-xs text-[var(--muted)]">{t.animEditor.periodsNeedClock}</p> : null}
        </div>
      </Section>
    </div>
  );

  const fichaTab = (
    <Section title={t.animEditor.ficha}>
      <TextField value={draft.name} onChange={(name) => set({ name })}>
        <Label>{t.animEditor.name}</Label>
        <Input maxLength={80} />
      </TextField>
      <TextField value={draft.description} onChange={(description) => set({ description })}>
        <Label>{t.animEditor.description}</Label>
        <Input maxLength={300} />
      </TextField>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <SelectField<string> label={t.animEditor.category} value={draft.category} options={ANIMATION_CATEGORIES.map((c) => ({ value: c, label: t.animations.category[c] }))} onChange={(c) => set({ category: c as Draft["category"] })} />
        <SelectField<string> label={t.animEditor.weight} value={draft.weight} options={(["light", "medium", "heavy"] as const).map((w) => ({ value: w, label: t.animations.weight[w] }))} onChange={(w) => set({ weight: w as Draft["weight"] })} />
      </div>
    </Section>
  );

  const tabs: { id: Tab; label: string; badge?: number }[] = [
    { id: "elementos", label: t.animEditor.tabElements, badge: els.length },
    { id: "movimientos", label: t.animEditor.tabMotions },
    { id: "datos", label: t.animEditor.tabData, badge: draft.params.length + draft.rules.length + draft.controls.length },
    { id: "ficha", label: t.animEditor.tabInfo },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-4" data-animation-editor>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="tertiary" size="sm" onPress={back}>
          <ArrowLeft size={16} aria-hidden />
          {t.animEditor.back}
        </Button>
        <h2 className="min-w-0 flex-1 truncate text-xl font-bold tracking-tight sm:text-2xl">{draft.name.trim() || (animation ? t.animEditor.titleEdit : t.animEditor.titleNew)}</h2>
        <Button variant="primary" onPress={() => void save()} isPending={pending} isDisabled={problems.length > 0 || (!dirty && !!animation)}>{t.animEditor.save}</Button>
      </div>
      {dirty ? <p className="-mt-2 text-xs text-[var(--muted)]">{t.animEditor.leaveWarn}</p> : null}

      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        {/* The real animation: pinned to the top of a phone while editing, beside the editor on a wide screen. */}
        <div className="sticky top-0 z-20 -mx-4 min-w-0 bg-[var(--background)] px-4 pb-2 pt-1 lg:order-2 lg:top-20 lg:mx-0 lg:self-start lg:bg-transparent lg:p-0" data-testid="editor-preview">
          <Card><Card.Content className="flex min-w-0 flex-col gap-2 p-3">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold">{t.animEditor.preview}</h3>
              <Button size="sm" variant="secondary" className="ml-auto" onPress={() => setReplay((n) => n + 1)}>
                <RotateCcw size={14} aria-hidden />
                {t.animEditor.play}
              </Button>
            </div>
            <AnimationPreview key={replay} design={{ ...draft, weight: draft.weight }} height={draft.aspect === "tall" ? 120 : 84} />
            <p className="hidden text-xs text-[var(--muted)] sm:block">{t.animEditor.previewHelp}</p>
            {problems.length > 0 ? (
              <div className="rounded-lg bg-[var(--surface-secondary)] p-2" role="alert">
                <p className="text-xs font-semibold">{t.animEditor.problems}</p>
                <ul className="ml-4 list-disc text-xs text-[var(--danger)]">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
              </div>
            ) : null}
          </Card.Content></Card>
        </div>

        <div className="flex min-w-0 flex-col gap-3 lg:order-1">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t.animEditor.titleEdit}>
            {tabs.map((x) => (
              <Button key={x.id} size="sm" variant={tab === x.id ? "primary" : "tertiary"} aria-pressed={tab === x.id} onPress={() => setTab(x.id)} data-tab={x.id}>
                {x.label}{x.badge ? <span className="tabular ml-1 text-xs opacity-70">{x.badge}</span> : null}
              </Button>
            ))}
          </div>
          <Card><Card.Content className="min-w-0">
            {tab === "elementos" ? elementsTab : tab === "movimientos" ? movementsTab : tab === "datos" ? dataTab : fichaTab}
          </Card.Content></Card>
        </div>
      </div>
    </div>
  );
}
