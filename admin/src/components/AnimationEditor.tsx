import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Card, Input, Label, TextField, toast } from "@heroui/react";
import { ArrowDown, ArrowLeft, ArrowUp, Plus, RotateCcw, Trash2 } from "lucide-react";
import { api, ApiError } from "../api";
import {
  addElement, addEvent, addKey, addParam, addTrack, applyPreset, EASES, PROPS, removeKey, removeTrack, setKey, elementsOf, getMotion, moveElement, presetsFor, problemsOf, removeElement, removeEvent, removeParam, removeTracksOf, setDuration, setMotion, updateElement, kindOf,
  type Draft, type Element, type MotionName,
} from "../animEditor";
import { ANIMATION_CATEGORIES, type Animation, type AnimationControl, type AnimationParam } from "../types";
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
    ? { name: a.name, description: a.description, category: a.category, weight: a.weight, elements: structuredClone(a.elements), motions: structuredClone(a.motions), rules: structuredClone(a.rules), params: structuredClone(a.params), controls: structuredClone(a.controls), vars: (a as unknown as Draft).vars, clocks: (a as unknown as Draft).clocks, aspect: a.aspect }
    : { name: t.animEditor.titleNew, description: "", category: "otro", weight: "light", elements: [], motions: { in: null, out: null, loop: null, events: {} }, rules: [], params: [], controls: [], vars: {}, clocks: [] };

interface Props {
  animation?: Animation;
  onSaved: () => void;
}

/** The editor of an animation: elements and their properties, a ready-made movement per element, events, parameters, rules and control buttons, with the real animation beside it. */
export function AnimationEditor({ animation, onSaved }: Props) {
  const [start] = useState(() => toDraft(animation));
  const initial = useMemo(() => JSON.stringify(start), [start]);
  const [draft, setDraft] = useState<Draft>(start);
  const [selected, setSelected] = useState<string | null>(null);
  const [motion, setMotionName] = useState<MotionName>("in");
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [newEvent, setNewEvent] = useState("");
  const [replay, setReplay] = useState(0);
  const [openKeys, setOpenKeys] = useState<string | null>(null);
  const dirty = JSON.stringify(draft) !== initial && !saved;
  const problems = problemsOf(draft);
  const els = elementsOf(draft);
  const element = els.find((e) => e.id === selected) ?? null;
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

  // ------------------------------------------------------------------------------------------------------ pieces
  const elementForm = (e: Element) => {
    const upd = (change: Partial<Element>) => edit((d) => updateElement(d, e.id, change));
    return (
      <div className="flex flex-col gap-3 rounded-xl bg-[var(--surface-secondary)] p-3" data-testid="element-form">
        <h4 className="text-sm font-semibold">{fmt(t.animEditor.props, { id: e.id })}</h4>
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
              <SelectField<string> className="min-w-52 flex-1" label={t.animEditor.bgFrom} value={e.bgParam ?? ""} options={[{ value: "", label: t.animEditor.bgNone }, ...colorParams.map((id) => ({ value: id, label: id }))]} onChange={(v) => { const next: Partial<Element> = {}; if (v) next.bgParam = v; edit((d) => { const u = updateElement(d, e.id, next); if (!v) return { ...u, elements: elementsOf(u).map((x) => { if (x.id !== e.id) return x; const { bgParam: _drop, ...rest } = x; void _drop; return rest; }) }; return u; }); }} />
            ) : null}
          </div>
        ) : null}
        {e.type === "box" ? (
          <div className="flex flex-col gap-2" data-testid="fill-form">
            <span className="text-sm font-medium">{t.animEditor.fillTitle}</span>
            <p className="text-xs text-[var(--muted)]">{t.animEditor.fillHelp}</p>
            <div className="flex flex-wrap items-end gap-3">
              <SelectField<string> className="w-48" label={t.animEditor.fillTitle} hideLabel value={e.fill ? (e.fill.clock !== undefined ? "clock" : "var") : "none"} options={[{ value: "none", label: t.animEditor.fillNone }, { value: "var", label: t.animEditor.fillVar }, { value: "clock", label: t.animEditor.fillClock }]} onChange={(v) => edit((d) => { const u = updateElement(d, e.id, v === "none" ? {} : { fill: v === "var" ? { var: "local.posesion", min: 0, max: 100 } : { clock: "reloj", min: 0, max: 5400 } }); return v === "none" ? { ...u, elements: elementsOf(u).map((x) => { if (x.id !== e.id) return x; const { fill: _f, ...rest } = x; void _f; return rest; }) } : u; })} />
              {e.fill ? (
                <>
                  <TextField value={e.fill.clock ?? e.fill.var ?? ""} onChange={(v) => upd({ fill: e.fill!.clock !== undefined ? { clock: v, min: e.fill!.min, max: e.fill!.max } : { var: v, min: e.fill!.min, max: e.fill!.max } })}>
                    <Label className="text-xs">{t.animEditor.fillName}</Label>
                    <Input maxLength={40} />
                  </TextField>
                  <Num label={t.animEditor.fillMin} value={e.fill.min} onChange={(min) => upd({ fill: { ...e.fill!, min } })} />
                  <Num label={t.animEditor.fillMax} value={e.fill.max} onChange={(max) => upd({ fill: { ...e.fill!, max } })} />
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
              <Num label={t.animEditor.size} value={e.style.size} onChange={(size) => upd({ style: { ...e.style!, size } })} min={0.5} max={100} />
              <Swatch label={t.animEditor.color} value={e.style.color} onChange={(color) => upd({ style: { ...e.style!, color } })} />
              <SelectField<"left" | "center" | "right"> className="w-40" label={t.animEditor.align} value={e.style.align} options={[{ value: "left", label: t.animEditor.left }, { value: "center", label: t.animEditor.center }, { value: "right", label: t.animEditor.right }]} onChange={(align) => upd({ style: { ...e.style!, align } })} />
              <Button size="sm" variant={e.style.weight === "bold" ? "primary" : "secondary"} onPress={() => upd({ style: { ...e.style!, weight: e.style!.weight === "bold" ? "normal" : "bold" } })}>{t.animEditor.bold}</Button>
            </div>
          </>
        ) : null}
        {e.type === "image" ? (
          <div className="flex flex-wrap items-end gap-3">
            <SelectField<string> className="min-w-52 flex-1" label={t.animEditor.imageFrom} value={e.imageParam ?? ""} options={[{ value: "", label: t.animEditor.imageNone }, ...imageParams.map((id) => ({ value: id, label: id }))]} onChange={(imageParam) => upd({ imageParam })} />
            <SelectField<"contain" | "cover"> className="w-40" label={t.animEditor.fit} value={e.fit ?? "contain"} options={[{ value: "contain", label: t.animEditor.contain }, { value: "cover", label: t.animEditor.cover }]} onChange={(fit) => upd({ fit })} />
          </div>
        ) : null}
      </div>
    );
  };

  const motionTabs: { name: MotionName; label: string }[] = [{ name: "in", label: t.animEditor.mIn }, { name: "out", label: t.animEditor.mOut }, { name: "loop", label: t.animEditor.mLoop }, ...eventNames.map((n) => ({ name: `event:${n}` as MotionName, label: `${t.animEditor.mEvents}: ${n}` }))];
  const kind = kindOf(motion);

  return (
    <div className="flex flex-col gap-5" data-animation-editor>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="tertiary" onPress={back}>
          <ArrowLeft size={16} aria-hidden />
          {t.animEditor.back}
        </Button>
        <h2 className="text-2xl font-bold tracking-tight">{animation ? t.animEditor.titleEdit : t.animEditor.titleNew}</h2>
        {dirty ? <span className="text-sm text-[var(--muted)]">{t.animEditor.leaveWarn}</span> : null}
        <div className="ml-auto">
          <Button variant="primary" onPress={() => void save()} isPending={pending} isDisabled={problems.length > 0}>{t.animEditor.save}</Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <div className="flex min-w-0 flex-col gap-5">
          <Card><Card.Content className="flex flex-col gap-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField value={draft.name} onChange={(name) => set({ name })}>
                <Label>{t.animEditor.name}</Label>
                <Input maxLength={80} />
              </TextField>
              <TextField value={draft.description} onChange={(description) => set({ description })}>
                <Label>{t.animEditor.description}</Label>
                <Input maxLength={300} />
              </TextField>
              <SelectField<string> label={t.animEditor.category} value={draft.category} options={ANIMATION_CATEGORIES.map((c) => ({ value: c, label: t.animations.category[c] }))} onChange={(c) => set({ category: c as Draft["category"] })} />
              <SelectField<string> label={t.animEditor.weight} value={draft.weight} options={(["light", "medium", "heavy"] as const).map((w) => ({ value: w, label: t.animations.weight[w] }))} onChange={(w) => set({ weight: w as Draft["weight"] })} />
            </div>
          </Card.Content></Card>

          <Card><Card.Content className="flex flex-col gap-3">
            <div>
              <h3 className="text-base font-semibold">{t.animEditor.elements}</h3>
              <p className="text-xs text-[var(--muted)]">{t.animEditor.elementsHelp}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {(["box", "text", "image"] as const).map((type) => (
                <Button key={type} size="sm" variant="secondary" isDisabled={els.length >= 40} onPress={() => { const r = addElement(draft, type); setDraft(r.draft); setSelected(r.id); }}>
                  <Plus size={16} aria-hidden />
                  {type === "box" ? t.animEditor.addBox : type === "text" ? t.animEditor.addText : t.animEditor.addImage}
                </Button>
              ))}
            </div>
            <div className="flex flex-col gap-1.5" data-testid="element-list">
              {els.map((e, i) => (
                <div key={e.id} data-element={e.id} className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 ${e.id === selected ? "border-[var(--accent)] bg-[var(--surface-secondary)]" : "border-[var(--border)]"}`}>
                  <button type="button" className="min-w-0 flex-1 truncate text-left text-sm" onClick={() => setSelected(e.id === selected ? null : e.id)} aria-pressed={e.id === selected}>
                    <span className="font-mono text-xs text-[var(--muted)]">{e.type}</span> {e.id}{e.type === "text" ? ` · ${(e.text ?? "").slice(0, 24)}` : ""}
                  </button>
                  <Button size="sm" variant="tertiary" isIconOnly aria-label={`${t.animEditor.moveUp}: ${e.id}`} isDisabled={i === 0} onPress={() => edit((d) => moveElement(d, e.id, -1))}><ArrowUp size={14} aria-hidden /></Button>
                  <Button size="sm" variant="tertiary" isIconOnly aria-label={`${t.animEditor.moveDown}: ${e.id}`} isDisabled={i === els.length - 1} onPress={() => edit((d) => moveElement(d, e.id, 1))}><ArrowDown size={14} aria-hidden /></Button>
                  <Button size="sm" variant="danger-soft" isIconOnly aria-label={`${t.animEditor.remove}: ${e.id}`} onPress={() => { edit((d) => removeElement(d, e.id)); if (selected === e.id) setSelected(null); }}><Trash2 size={14} aria-hidden /></Button>
                </div>
              ))}
            </div>
            {element ? elementForm(element) : <p className="text-sm text-[var(--muted)]">{t.animEditor.selectHint}</p>}
          </Card.Content></Card>

          <Card><Card.Content className="flex flex-col gap-3" data-testid="motions">
            <div>
              <h3 className="text-base font-semibold">{t.animEditor.motions}</h3>
              <p className="text-xs text-[var(--muted)]">{t.animEditor.motionsHelp}</p>
            </div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={t.animEditor.motions}>
              {motionTabs.map((m) => (
                <Button key={m.name} size="sm" variant={motion === m.name ? "primary" : "tertiary"} onPress={() => setMotionName(m.name)} aria-pressed={motion === m.name}>{m.label}</Button>
              ))}
            </div>
            {kind === "event" ? <p className="text-xs text-[var(--muted)]">{t.animEditor.eventsHelp}</p> : null}
            {current ? (
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-end gap-3">
                  <Num label={t.animEditor.duration} value={current.durationMs} onChange={(ms) => edit((d) => setDuration(d, motion, ms))} min={0} max={600000} step={50} />
                  {kind !== "event" ? <Button size="sm" variant="danger-soft" onPress={() => edit((d) => setMotion(d, motion, null))}>{t.animEditor.deleteMotion}</Button> : <Button size="sm" variant="danger-soft" onPress={() => { edit((d) => removeEvent(d, motion.slice(6))); setMotionName("in"); }}>{t.animEditor.removeEvent}</Button>}
                </div>
                <div className="flex flex-col gap-2">
                  {els.map((e) => {
                    const tracks = current.tracks.filter((tr) => tr.el === e.id);
                    return (
                      <div key={e.id} className="grid grid-cols-1 items-end gap-2 sm:grid-cols-[8rem_1fr_auto]" data-motion-row={e.id}>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{e.id}</p>
                          <p className="text-xs text-[var(--muted)]">{tracks.length ? fmt(t.animEditor.tracksOf, { n: tracks.length }) + ` · ${[...new Set(tracks.map((tr) => tr.prop))].join(", ")}` : t.animEditor.noMotion}</p>
                        </div>
                        <SelectField<string>
                          label={`${t.animEditor.putMotion} ${e.id}`}
                          hideLabel
                          value=""
                          options={[{ value: "", label: t.animEditor.putMotion }, ...presetsFor(kind).map((p) => ({ value: p.id, label: p.label }))]}
                          onChange={(id) => { if (id) edit((d) => applyPreset(d, motion, e.id, id)); }}
                        />
                        <div className="flex gap-1">
                          <Button size="sm" variant={openKeys === e.id ? "primary" : "tertiary"} aria-pressed={openKeys === e.id} onPress={() => setOpenKeys(openKeys === e.id ? null : e.id)}>{t.animEditor.keyframes}</Button>
                          <Button size="sm" variant="tertiary" isIconOnly aria-label={`${t.animEditor.remove}: ${e.id}`} isDisabled={tracks.length === 0} onPress={() => edit((d) => removeTracksOf(d, motion, e.id))}><Trash2 size={14} aria-hidden /></Button>
                        </div>
                        {openKeys === e.id ? (
                          <div className="flex flex-col gap-3 rounded-xl bg-[var(--surface-secondary)] p-3 sm:col-span-3" data-keyframes={e.id}>
                            <p className="text-xs text-[var(--muted)]">{t.animEditor.keyframesHelp}</p>
                            {tracks.map((tr) => (
                              <div key={tr.prop} className="flex flex-col gap-2" data-track={tr.prop}>
                                <div className="flex items-center gap-2">
                                  <span className="text-sm font-semibold">{t.animEditor.props_[tr.prop as keyof typeof t.animEditor.props_] ?? tr.prop}</span>
                                  <Button size="sm" variant="danger-soft" className="ml-auto" onPress={() => edit((d) => removeTrack(d, motion, e.id, tr.prop))}>{t.animEditor.removeTrack}</Button>
                                </div>
                                {tr.keys.map((key, ki) => (
                                  <div key={ki} className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2" data-key={ki}>
                                    <Num label={t.animEditor.keyTime} value={key.t} onChange={(v) => edit((d) => setKey(d, motion, e.id, tr.prop, ki, { t: v }))} min={0} max={current.durationMs} step={50} />
                                    <Num label={t.animEditor.keyValue} value={key.v} onChange={(v) => edit((d) => setKey(d, motion, e.id, tr.prop, ki, { v }))} step={0.1} />
                                    <SelectField<string> label={t.animEditor.keyEase} value={key.ease ?? "linear"} options={EASES.map((x) => ({ value: x, label: t.animEditor.eases[x] }))} onChange={(ease) => edit((d) => setKey(d, motion, e.id, tr.prop, ki, { ease }))} />
                                    <Button size="sm" variant="danger-soft" isIconOnly aria-label={`${t.animEditor.removeKey} ${ki + 1}`} isDisabled={tr.keys.length <= 1} onPress={() => edit((d) => removeKey(d, motion, e.id, tr.prop, ki))}><Trash2 size={14} aria-hidden /></Button>
                                  </div>
                                ))}
                                <div><Button size="sm" variant="secondary" isDisabled={tr.keys.length >= 64} onPress={() => edit((d) => addKey(d, motion, e.id, tr.prop))}><Plus size={14} aria-hidden />{t.animEditor.addKey}</Button></div>
                              </div>
                            ))}
                            <SelectField<string>
                              label={`${t.animEditor.addTrack} ${e.id}`}
                              hideLabel
                              value=""
                              options={[{ value: "", label: `+ ${t.animEditor.addTrack}` }, ...PROPS.filter((p) => !tracks.some((tr) => tr.prop === p)).map((p) => ({ value: p, label: t.animEditor.props_[p] }))]}
                              onChange={(p) => { if (p) edit((d) => addTrack(d, motion, e.id, p as (typeof PROPS)[number])); }}
                            />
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
              <TextField value={newEvent} onChange={setNewEvent} className="min-w-44 flex-1">
                <Label className="text-xs">{t.animEditor.newEvent}</Label>
                <Input maxLength={40} placeholder="gol" />
              </TextField>
              <Button size="sm" variant="secondary" isDisabled={!newEvent.trim()} onPress={() => { const name = newEvent.trim(); edit((d) => addEvent(d, name)); setMotionName(`event:${name}`); setNewEvent(""); }}>
                <Plus size={16} aria-hidden />
                {t.animEditor.addEvent}
              </Button>
              {eventNames.length === 0 ? <p className="text-xs text-[var(--muted)]">{t.animEditor.noEvents}</p> : null}
            </div>
          </Card.Content></Card>

          <Card><Card.Content className="flex flex-col gap-3" data-testid="params">
            <div>
              <h3 className="text-base font-semibold">{t.animEditor.params}</h3>
              <p className="text-xs text-[var(--muted)]">{t.animEditor.paramsHelp}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {(["text", "color", "number", "image", "team"] as const).map((type) => (
                <Button key={type} size="sm" variant="secondary" isDisabled={draft.params.length >= 20} onPress={() => edit((d) => addParam(d, type))}>
                  <Plus size={16} aria-hidden />
                  {t.animEditor.paramTypes[type]}
                </Button>
              ))}
            </div>
            {draft.params.map((p, i) => (
              <div key={p.id} className="grid grid-cols-[1fr_auto] items-end gap-2 sm:grid-cols-[1fr_1fr_auto]" data-param={p.id}>
                <TextField value={p.label} onChange={(label) => edit((d) => ({ ...d, params: d.params.map((x, k) => (k === i ? { ...x, label } : x)) }))}>
                  <Label className="text-xs">{`${t.animEditor.paramLabel} (${t.animEditor.paramTypes[p.type]} · ${p.id})`}</Label>
                  <Input maxLength={80} />
                </TextField>
                {p.type === "text" || p.type === "team" ? (
                  <TextField value={String(p.default ?? "")} onChange={(v) => edit((d) => ({ ...d, params: d.params.map((x, k) => (k === i ? ({ ...x, default: v } as AnimationParam) : x)) }))}>
                    <Label className="text-xs">{t.animEditor.paramDefault}</Label>
                    <Input maxLength={100} />
                  </TextField>
                ) : p.type === "color" ? (
                  <Swatch label={t.animEditor.paramDefault} value={String(p.default)} onChange={(v) => edit((d) => ({ ...d, params: d.params.map((x, k) => (k === i ? ({ ...x, default: v } as AnimationParam) : x)) }))} />
                ) : p.type === "number" ? (
                  <Num label={t.animEditor.paramDefault} value={Number(p.default)} onChange={(v) => edit((d) => ({ ...d, params: d.params.map((x, k) => (k === i ? ({ ...x, default: v } as AnimationParam) : x)) }))} />
                ) : <span />}
                <Button size="sm" variant="danger-soft" isIconOnly aria-label={`${t.animEditor.remove}: ${p.label}`} onPress={() => edit((d) => removeParam(d, p.id))}><Trash2 size={14} aria-hidden /></Button>
              </div>
            ))}
          </Card.Content></Card>

          <Card><Card.Content className="flex flex-col gap-3" data-testid="rules">
            <div>
              <h3 className="text-base font-semibold">{t.animEditor.rules}</h3>
              <p className="text-xs text-[var(--muted)]">{t.animEditor.rulesHelp}</p>
            </div>
            {draft.rules.map((r, i) => (
              <div key={`${r.var}-${i}`} className="grid grid-cols-1 items-end gap-2 sm:grid-cols-[1fr_8rem_1fr_auto]">
                <TextField value={r.var} onChange={(v) => edit((d) => ({ ...d, rules: d.rules.map((x, k) => (k === i ? { ...x, var: v } : x)) }))}>
                  <Label className="text-xs">{t.animEditor.ruleVar}</Label>
                  <Input maxLength={40} placeholder="local.goles" />
                </TextField>
                <SelectField<string> label={t.animEditor.ruleWhen} value={r.when} options={[{ value: "increase", label: t.animEditor.whenIncrease }, { value: "decrease", label: t.animEditor.whenDecrease }, { value: "change", label: t.animEditor.whenChange }]} onChange={(when) => edit((d) => ({ ...d, rules: d.rules.map((x, k) => (k === i ? { ...x, when: when as typeof r.when } : x)) }))} />
                <SelectField<string> label={t.animEditor.ruleEvent} value={r.event} options={eventNames.map((n) => ({ value: n, label: n }))} onChange={(event) => edit((d) => ({ ...d, rules: d.rules.map((x, k) => (k === i ? { ...x, event } : x)) }))} />
                <Button size="sm" variant="danger-soft" isIconOnly aria-label={`${t.animEditor.remove}: ${r.var}`} onPress={() => edit((d) => ({ ...d, rules: d.rules.filter((_, k) => k !== i) }))}><Trash2 size={14} aria-hidden /></Button>
              </div>
            ))}
            <div>
              <Button size="sm" variant="secondary" isDisabled={eventNames.length === 0 || draft.rules.length >= 12} onPress={() => edit((d) => ({ ...d, rules: [...d.rules, { var: "local.goles", when: "increase", event: eventNames[0]! }] }))}>
                <Plus size={16} aria-hidden />
                {t.animEditor.addRule}
              </Button>
            </div>
          </Card.Content></Card>

          <Card><Card.Content className="flex flex-col gap-3" data-testid="controls">
            <div>
              <h3 className="text-base font-semibold">{t.animEditor.controls}</h3>
              <p className="text-xs text-[var(--muted)]">{t.animEditor.controlsHelp}</p>
            </div>
            {draft.controls.map((c, i) => {
              const upd = (change: Partial<AnimationControl>) => edit((d) => ({ ...d, controls: d.controls.map((x, k) => (k === i ? { ...x, ...change } : x)) }));
              return (
                <div key={c.id} className="grid grid-cols-1 items-end gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]" data-control={c.id}>
                  <TextField value={c.label} onChange={(label) => upd({ label })}>
                    <Label className="text-xs">{t.animEditor.controlLabel}</Label>
                    <Input maxLength={80} />
                  </TextField>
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
                    <>
                      <SelectField<string> label={t.animEditor.ruleEvent} value={c.event ?? ""} options={eventNames.map((n) => ({ value: n, label: n }))} onChange={(event) => upd({ event })} />
                      <span />
                    </>
                  ) : (
                    <>
                      <TextField value={c.clock ?? ""} onChange={(v) => upd({ clock: v })}><Label className="text-xs">{t.animEditor.controlClock}</Label><Input maxLength={40} /></TextField>
                      <SelectField<string> label={t.animEditor.controlAction} value={c.action ?? "start"} options={[{ value: "start", label: t.animEditor.start }, { value: "stop", label: t.animEditor.stop }, { value: "reset", label: t.animEditor.reset }]} onChange={(action) => upd({ action: action as AnimationControl["action"] })} />
                    </>
                  )}
                  <Button size="sm" variant="danger-soft" isIconOnly aria-label={`${t.animEditor.remove}: ${c.label}`} onPress={() => edit((d) => ({ ...d, controls: d.controls.filter((_, k) => k !== i) }))}><Trash2 size={14} aria-hidden /></Button>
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
          </Card.Content></Card>
        </div>

        <div className="min-w-0 lg:sticky lg:top-20 lg:self-start">
          <Card><Card.Content className="flex flex-col gap-3" data-testid="editor-preview">
            <div className="flex items-center gap-2">
              <h3 className="text-base font-semibold">{t.animEditor.preview}</h3>
              <Button size="sm" variant="secondary" className="ml-auto" onPress={() => setReplay((n) => n + 1)}>
                <RotateCcw size={16} aria-hidden />
                {t.animEditor.play}
              </Button>
            </div>
            <AnimationPreview key={replay} design={{ ...draft, weight: draft.weight }} height={draft.aspect === "tall" ? 120 : 110} />
            <p className="text-xs text-[var(--muted)]">{t.animEditor.previewHelp}</p>
            {problems.length > 0 ? (
              <div className="rounded-lg bg-[var(--surface-secondary)] p-3" role="alert">
                <p className="text-sm font-semibold">{t.animEditor.problems}</p>
                <ul className="ml-4 list-disc text-xs text-[var(--danger)]">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
              </div>
            ) : null}
          </Card.Content></Card>
        </div>
      </div>
    </div>
  );
}
