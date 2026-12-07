import { useEffect, useMemo, useState } from "react";
import { Button, Input, Label, Switch, Tabs, TextField, toast } from "@heroui/react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { mediaUrl } from "../api";
import { fmt, t } from "../i18n/es";
import { EDGE_MAX, EDGE_MIN, MIN_ZONE, spokenDuration, readVideoSeconds, repeatOf, slideMsForVideo, videoOfSlide, browserOffsetMin, durationLabel, emptySchedule, slideSummary, localInputToMs, minutesToTime, msToLocalInput, newId, offsetLabel, offsetOptions, scheduleSummary, timeToMinutes, windowPixels, zonePixels } from "../overlays";
import {
  OVERLAY_TRANSITIONS,
  TIMING_MODES,
  type Animation,
  type Team,
  type Media,
  type OverlayLayer,
  type OverlaySlide,
  type OverlayTransition,
  type OverlayTransitionType,
  type OverlayZone,
  type Sponsor,
  type TextStyle,
  type TimingMode,
  type ZoneContent,
  type ZoneRole,
} from "../types";
import { ContentField } from "./ContentField";
import { DurationField } from "./DurationField";
import { Fold } from "./Fold";
import { OverlayCanvas } from "./OverlayCanvas";
import { SelectField } from "./SelectField";

type LayerTab = "zones" | "timing" | "schedule" | "slides" | "transitions";
const ROLES: ZoneRole[] = ["box", "image", "video", "text", "animation", "window"];
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const DEFAULT_STYLE: TextStyle = { color: "#ffffff", size: 4, weight: "normal", italic: false, align: "center", font: "sans" };

/** A number field that lets the person type freely (an empty or half-typed value does not fight back). */
function NumField({ label, value, onChange, min, max, step = 1, className }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; step?: number; className?: string }) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(String(value));
  }, [value, focused]);
  return (
    <TextField
      value={text}
      onChange={(v) => {
        setText(v);
        const n = Number(v);
        if (v.trim() !== "" && Number.isFinite(n)) onChange(clamp(n, min, max));
      }}
      className={className}
    >
      <Label>{label}</Label>
      <Input type="number" inputMode="decimal" min={min} max={max} step={step} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} />
    </TextField>
  );
}

function ColorField({ label, value, onChange, allowNone }: { label: string; value: string | null; onChange: (v: string | null) => void; allowNone?: boolean }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-sm font-medium">{label}</span>
      <div className="flex items-center gap-2">
        <input type="color" aria-label={label} value={value ?? "#000000"} onChange={(e) => onChange(e.target.value)} className="h-10 w-14 cursor-pointer rounded-lg border border-[var(--border)] bg-transparent p-1" />
        {allowNone ? (
          <Button size="sm" variant={value === null ? "primary" : "secondary"} onPress={() => onChange(value === null ? "#1f1f1f" : null)}>
            {t.overlays.zoneNoBg}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Switch isSelected={value} onChange={onChange} aria-label={label}>
      <Switch.Content className="flex items-center gap-3">
        <Switch.Control>
          <Switch.Thumb />
        </Switch.Control>
        <span className="text-sm font-medium">{label}</span>
      </Switch.Content>
    </Switch>
  );
}

function ScheduleForm({ schedule, onChange }: { schedule: NonNullable<OverlayLayer["schedule"]>; onChange: (s: NonNullable<OverlayLayer["schedule"]>) => void }) {
  const off = schedule.utcOffsetMin;
  const set = (change: Partial<typeof schedule>) => onChange({ ...schedule, ...change });
  const summary = scheduleSummary(schedule);
  return (
    <div className="flex flex-col gap-4 rounded-lg bg-[var(--surface-secondary)] p-3">
      <div className="flex flex-col gap-1">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TextField value={msToLocalInput(schedule.from, off)} onChange={(v) => set({ from: v === "" ? null : (localInputToMs(v, off) ?? schedule.from) })}>
            <Label>{t.overlays.scheduleFrom}</Label>
            <Input type="datetime-local" />
          </TextField>
          <TextField value={msToLocalInput(schedule.to, off)} onChange={(v) => set({ to: v === "" ? null : (localInputToMs(v, off) ?? schedule.to) })}>
            <Label>{t.overlays.scheduleTo}</Label>
            <Input type="datetime-local" />
          </TextField>
        </div>
        <p className="text-xs text-[var(--muted)]">{t.overlays.scheduleDates}</p>
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium" id="schedule-days">{t.overlays.scheduleDays}</span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby="schedule-days">
          {[1, 2, 3, 4, 5, 6, 0].map((d) => {
            const on = schedule.days.includes(d);
            return (
              <Button
                key={d}
                size="sm"
                variant={on ? "primary" : "secondary"}
                isIconOnly
                aria-pressed={on}
                aria-label={t.overlays.scheduleDayNames[d]}
                onPress={() => set({ days: (on ? schedule.days.filter((x) => x !== d) : [...schedule.days, d]).sort((a, b) => a - b) })}
              >
                {t.overlays.scheduleDayShort[d]}
              </Button>
            );
          })}
        </div>
        <p className="text-xs text-[var(--muted)]">{t.overlays.scheduleDaysHelp}</p>
      </div>

      <div className="flex flex-col gap-2">
        <Toggle label={t.overlays.scheduleDaily} value={!!schedule.daily} onChange={(on) => set({ daily: on ? { start: 20 * 60, end: 22 * 60 } : null })} />
        {schedule.daily ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <TextField value={minutesToTime(schedule.daily.start)} onChange={(v) => { const m = timeToMinutes(v); if (m !== null && schedule.daily) set({ daily: { ...schedule.daily, start: m } }); }}>
                <Label>{t.overlays.scheduleStart}</Label>
                <Input type="time" />
              </TextField>
              <TextField value={minutesToTime(schedule.daily.end)} onChange={(v) => { const m = timeToMinutes(v, true); if (m !== null && schedule.daily) set({ daily: { ...schedule.daily, end: m } }); }}>
                <Label>{t.overlays.scheduleEnd}</Label>
                <Input type="time" />
              </TextField>
            </div>
            <p className="text-xs text-[var(--muted)]">{t.overlays.scheduleOvernight}</p>
          </>
        ) : null}
      </div>

      <div className="flex flex-col gap-1">
        <SelectField<string>
          label={t.overlays.scheduleZone}
          value={String(off)}
          options={[...new Set([...offsetOptions(off), browserOffsetMin()])].sort((a, b) => a - b).map((m) => ({ value: String(m), label: offsetLabel(m) }))}
          onChange={(v) => {
            // Moving the zone keeps the same wall-clock dates the person typed, not the same instants.
            const next = Number(v);
            const shift = (ms: number | null) => (ms === null ? null : ms + (off - next) * 60_000);
            set({ utcOffsetMin: next, from: shift(schedule.from), to: shift(schedule.to) });
          }}
        />
        <p className="text-xs text-[var(--muted)]">{t.overlays.scheduleZoneHelp}</p>
      </div>
      {summary ? <p className="text-xs font-medium" data-testid="schedule-summary">{fmt(t.overlays.scheduleSummary, { text: summary })}</p> : null}
    </div>
  );
}

interface Props {
  layer: OverlayLayer;
  canvas: { w: number; h: number };
  onChange: (layer: OverlayLayer) => void;
  media: readonly Media[];
  sponsors: readonly Sponsor[];
  animations?: readonly Animation[];
  teams?: readonly Team[];
}

export function LayerEditor({ layer, canvas, onChange, media, sponsors, animations = [], teams = [] }: Props) {
  const [tab, setTab] = useState<LayerTab>("zones");
  const [selected, setSelected] = useState<string | null>(layer.zones[0]?.id ?? null);
  const [snap, setSnap] = useState(true);
  const [margins, setMargins] = useState(false);
  const zone = layer.zones.find((z) => z.id === selected) ?? null;
  const patch = (change: Partial<OverlayLayer>) => onChange({ ...layer, ...change });
  const setZones = (zones: OverlayZone[]) => patch({ zones });
  const setZone = (id: string, change: Partial<OverlayZone>) => setZones(layer.zones.map((z) => (z.id === id ? { ...z, ...change } : z)));
  const setSlides = (slides: OverlaySlide[]) => patch({ slides });

  const mediaById = useMemo(() => new Map(media.map((m) => [m.id, m])), [media]);
  /** The picture to draw in an image zone of the canvas: its content, or the first logo of its sponsor. */
  const thumb = (z: OverlayZone): string | null => {
    const content = layer.slides[0]?.contents[z.id] ?? z.content;
    const id = content?.type === "media" ? content.mediaId : content?.type === "sponsor" ? sponsors.find((s) => s.id === content.sponsorId)?.logoMediaIds[content.logoIndex ?? 0] : undefined;
    const file = id ? mediaById.get(id) : undefined;
    return file ? mediaUrl(file) : null;
  };
  const textOf = (z: OverlayZone): string => {
    const content = layer.slides[0]?.contents[z.id] ?? z.content;
    return content?.type === "text" ? content.text : "";
  };

  // ------------------------------------------------------------------------------------------------------- zones
  const addZone = (role: ZoneRole) => {
    const id = `z${newId().slice(0, 6)}`;
    const base: OverlayZone = { id, role, x: 20, y: 20, w: 30, h: 20, fit: "contain", bg: role === "box" ? "#1f1f1f" : null, radius: 0, opacity: 1, content: role === "text" ? { type: "text", text: "" } : null };
    setZones([...layer.zones, role === "text" ? { ...base, style: DEFAULT_STYLE } : base]);
    setSelected(id);
  };
  const removeZone = (id: string) => {
    if (layer.zones.length <= 1) return;
    onChange({ ...layer, zones: layer.zones.filter((z) => z.id !== id), slides: layer.slides.map((s) => ({ ...s, contents: Object.fromEntries(Object.entries(s.contents).filter(([k]) => k !== id)) })) });
    setSelected(layer.zones.find((z) => z.id !== id)?.id ?? null);
  };
  const changeRole = (z: OverlayZone, role: ZoneRole) => {
    const next: OverlayZone = { ...z, role, content: role === "text" ? { type: "text", text: "" } : null };
    if (role === "text") next.style = z.style ?? DEFAULT_STYLE;
    else delete next.style;
    // a background only makes sense on a box, a text or a picture: switching a blank box to an animation must not leave its dark fill behind
    if (role !== "box" && role !== "text" && role !== "image") next.bg = null;
    if (role !== "animation") delete next.zoom;
    onChange({ ...layer, zones: layer.zones.map((x) => (x.id === z.id ? next : x)), slides: layer.slides.map((s) => ({ ...s, contents: Object.fromEntries(Object.entries(s.contents).filter(([k]) => k !== z.id)) })) });
  };
  const px = zone ? zonePixels(zone, canvas) : null;
  const win = windowPixels(layer, canvas);

  // ------------------------------------------------------------------------------------------------------ slides
  // One element open at a time: with many, the ones that are closed still say what they are and how long they last.
  const [openSlide, setOpenSlide] = useState<string | null>(layer.slides[0]?.id ?? null);
  const addSlide = () => {
    const last = layer.slides[layer.slides.length - 1];
    // A new element after a "until hidden" one would make that one invalid: give the previous a normal time.
    const fixed = layer.slides.map((s, i) => (i === layer.slides.length - 1 && s.durationMs === 0 ? { ...s, durationMs: 10_000 } : s));
    const fresh = { id: `s${newId().slice(0, 6)}`, durationMs: last && last.durationMs > 0 ? last.durationMs : 10_000, contents: {} };
    setSlides([...fixed, fresh]);
    setOpenSlide(fresh.id);
  };
  const moveSlide = (i: number, by: number) => {
    const next = [...layer.slides];
    const j = i + by;
    if (j < 0 || j >= next.length) return;
    const a = next[i];
    const b = next[j];
    if (!a || !b) return;
    next[i] = b;
    next[j] = a;
    setSlides(next);
  };
  const setSlide = (id: string, change: Partial<OverlaySlide>) => setSlides(layer.slides.map((s) => (s.id === id ? { ...s, ...change } : s)));
  const setSlideContent = (slideId: string, zoneId: string, content: ZoneContent | undefined) =>
    setSlides(
      layer.slides.map((s) => {
        if (s.id !== slideId) return s;
        const contents = { ...s.contents };
        if (content === undefined) delete contents[zoneId];
        else contents[zoneId] = content;
        return { ...s, contents };
      }),
    );
  const contentZones = layer.zones.filter((z) => z.role === "image" || z.role === "video" || z.role === "text" || z.role === "animation");

  // ------------------------------------------------------------------------------------------------------ timing
  const timing = layer.timing;
  const setTiming = (change: Partial<typeof timing>) => patch({ timing: { ...timing, ...change } });
  const setTransition = (which: "in" | "out", change: Partial<OverlayTransition["in"]>) => {
    const current = layer.transition[which];
    const type = change.type ?? current.type;
    patch({ transition: { ...layer.transition, [which]: { type, durationMs: type === "none" ? 0 : (change.durationMs ?? (current.durationMs > 0 ? current.durationMs : 600)) } } });
  };

  const tabs: { id: LayerTab; label: string; badge?: string }[] = [
    { id: "zones", label: t.overlays.tabZones, badge: String(layer.zones.length) },
    { id: "timing", label: t.overlays.tabTiming },
    { id: "schedule", label: t.overlays.tabSchedule, badge: layer.schedule ? "●" : undefined },
    { id: "slides", label: t.overlays.tabSlides, badge: String(layer.slides.length) },
    { id: "transitions", label: t.overlays.tabTransition },
  ];

  return (
    <Tabs selectedKey={tab} onSelectionChange={(k) => setTab(String(k) as LayerTab)} variant="secondary" className="w-full" data-layer-tabs>
      <Tabs.ListContainer className="overflow-x-auto">
        <Tabs.List aria-label={t.overlays.layerSections}>
          {tabs.map((x) => (
            <Tabs.Tab key={x.id} id={x.id} data-tab={x.id} className="whitespace-nowrap">
              {x.label}
              {x.badge ? <span className="tabular ml-1.5 text-xs text-[var(--muted)]">{x.badge}</span> : null}
              <Tabs.Indicator />
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </Tabs.ListContainer>

      {/* ---- the canvas */}
      <Tabs.Panel id="zones" shouldForceMount className="flex flex-col gap-4 pt-4 data-[inert]:hidden" data-section="zones">
        <p className="text-xs text-[var(--muted)]">{t.overlays.zonesHelp}</p>
        <OverlayCanvas canvas={canvas} zones={layer.zones} selectedId={selected} onSelect={setSelected} onChange={setZones} snap={snap ? 1 : 0} margins={margins} thumb={thumb} textOf={textOf} />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Toggle label={t.overlays.snap} value={snap} onChange={setSnap} />
          <Toggle label={t.overlays.margins} value={margins} onChange={setMargins} />
          <div className="ml-auto flex flex-wrap gap-1.5">
            {layer.zones.map((z, i) => (
              <button
                key={z.id}
                type="button"
                aria-pressed={z.id === selected}
                onClick={() => setSelected(z.id)}
                className={`cursor-pointer rounded-full px-3 py-1 text-xs font-medium ${z.id === selected ? "bg-[var(--accent)] text-[var(--accent-foreground)]" : "bg-[var(--surface-secondary)] text-[var(--muted)]"}`}
              >
                {i + 1}. {t.overlays.roles[z.role]}
              </button>
            ))}
          </div>
        </div>
        {win ? (
          <div className="rounded-lg bg-[var(--surface-secondary)] p-3 text-xs">
            <p className="font-semibold">{t.overlays.windowTitle}</p>
            <p className="mt-0.5 text-[var(--muted)]">{t.overlays.windowHelp}</p>
            <p className="tabular mt-1 font-mono">{fmt(t.overlays.windowSize, win)}</p>
          </div>
        ) : null}

        {zone ? (
          <div className="flex flex-col gap-3 rounded-xl bg-[var(--surface-secondary)] p-3" data-zone-form={zone.id}>
            <div className="flex flex-wrap items-end gap-3">
              <SelectField<ZoneRole> label={t.overlays.zoneRole} className="min-w-44 flex-1" value={zone.role} options={ROLES.map((r) => ({ value: r, label: t.overlays.roles[r] }))} onChange={(r) => changeRole(zone, r)} />
              <Button size="sm" variant="danger-soft" onPress={() => removeZone(zone.id)} isDisabled={layer.zones.length <= 1} aria-label={t.overlays.removeZone}>
                <Trash2 size={16} aria-hidden />
                {t.overlays.removeZone}
              </Button>
            </div>
            {layer.zones.length <= 1 ? <p className="-mt-1 text-xs text-[var(--muted)]" data-testid="last-zone-help">{t.overlays.lastZoneHelp}</p> : null}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <NumField label={t.overlays.zoneX} value={zone.x} min={EDGE_MIN} max={100 - MIN_ZONE} step={0.5} onChange={(v) => setZone(zone.id, { x: Math.min(Math.max(v, MIN_ZONE - zone.w), EDGE_MAX - zone.w) })} />
              <NumField label={t.overlays.zoneY} value={zone.y} min={EDGE_MIN} max={100 - MIN_ZONE} step={0.5} onChange={(v) => setZone(zone.id, { y: Math.min(Math.max(v, MIN_ZONE - zone.h), EDGE_MAX - zone.h) })} />
              <NumField label={t.overlays.zoneW} value={zone.w} min={0.5} max={300} step={0.5} onChange={(v) => setZone(zone.id, { w: Math.min(v, EDGE_MAX - zone.x) })} />
              <NumField label={t.overlays.zoneH} value={zone.h} min={0.5} max={300} step={0.5} onChange={(v) => setZone(zone.id, { h: Math.min(v, EDGE_MAX - zone.y) })} />
            </div>
            {px ? <p className="tabular font-mono text-xs text-[var(--muted)]">{fmt(t.overlays.zonePixels, px)}</p> : null}

            {zone.role !== "window" ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {zone.role === "image" || zone.role === "video" ? (
                  <SelectField<"contain" | "cover"> label={t.overlays.zoneFit} value={zone.fit} options={[{ value: "contain", label: t.overlays.fitContain }, { value: "cover", label: t.overlays.fitCover }]} onChange={(fit) => setZone(zone.id, { fit })} />
                ) : null}
                {zone.role === "box" || zone.role === "text" || zone.role === "image" ? <ColorField label={t.overlays.zoneBg} value={zone.bg} allowNone onChange={(bg) => setZone(zone.id, { bg })} /> : null}
                <NumField label={t.overlays.zoneRadius} value={zone.radius} min={0} max={50} onChange={(radius) => setZone(zone.id, { radius })} />
                <NumField label={t.overlays.zoneOpacity} value={zone.opacity} min={0} max={1} step={0.05} onChange={(opacity) => setZone(zone.id, { opacity })} />
              </div>
            ) : null}

            {zone.role === "animation" ? (
              <div className="flex flex-col gap-1" data-testid="zone-zoom">
                <NumField label={t.overlays.zoneZoom} className="w-48" value={Math.round((zone.zoom ?? 1) * 100)} min={10} max={500} step={5} onChange={(v) => setZone(zone.id, { zoom: Math.min(5, Math.max(0.1, v / 100)) })} />
                <p className="text-xs text-[var(--muted)]">{t.overlays.zoneZoomHelp}</p>
              </div>
            ) : null}

            {zone.role === "image" || zone.role === "video" || zone.role === "text" || zone.role === "animation" ? (
              <ContentField role={zone.role} label={zone.role === "animation" ? t.animations.pick : t.overlays.content} value={zone.content} media={media} sponsors={sponsors} animations={animations} teams={teams} onChange={(content) => setZone(zone.id, { content })} />
            ) : null}

            {zone.role === "video" ? (
              <div className="flex flex-col gap-1">
                <Toggle label={t.overlays.videoLoop} value={zone.loop === true} onChange={(loop) => setZone(zone.id, { loop })} />
                <p className="text-xs text-[var(--muted)]">{t.overlays.videoLoopHelp}</p>
                <Toggle label={t.overlays.videoClose} value={zone.closePlayer === true} onChange={(closePlayer) => setZone(zone.id, { closePlayer })} />
                <p className="text-xs text-[var(--muted)]">{t.overlays.videoCloseHelp}</p>
                <Toggle label={t.overlays.videoCanvas} value={zone.canvas === true} onChange={(canvas) => setZone(zone.id, { canvas })} />
                <p className="text-xs text-[var(--muted)]">{t.overlays.videoCanvasHelp}</p>
                <Toggle label={t.overlays.videoSound} value={zone.sound === true} onChange={(sound) => setZone(zone.id, { sound })} />
                <p className="text-xs text-[var(--muted)]">{t.overlays.videoSoundHelp}</p>
                {zone.sound === true ? (
                  <>
                    <NumField label={t.overlays.videoAudioDelay} className="w-48" value={zone.audioDelayMs ?? 0} min={0} max={5000} step={100} onChange={(audioDelayMs) => setZone(zone.id, { audioDelayMs: Math.round(audioDelayMs) })} />
                    <p className="text-xs text-[var(--muted)]">{t.overlays.videoAudioDelayHelp}</p>
                  </>
                ) : null}
              </div>
            ) : null}

            {zone.role === "text" && zone.style ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <ColorField label={t.overlays.textColor} value={zone.style.color} onChange={(color) => color && setZone(zone.id, { style: { ...zone.style!, color } })} />
                <NumField label={t.overlays.textSize} value={zone.style.size} min={0.5} max={40} step={0.5} onChange={(size) => setZone(zone.id, { style: { ...zone.style!, size } })} />
                <SelectField label={t.overlays.font} value={zone.style.font} options={(["sans", "serif", "mono"] as const).map((f) => ({ value: f, label: t.overlays.fonts[f] }))} onChange={(font) => setZone(zone.id, { style: { ...zone.style!, font } })} />
                <SelectField label={t.overlays.textAlign} value={zone.style.align} options={[{ value: "left", label: t.overlays.alignLeft }, { value: "center", label: t.overlays.alignCenter }, { value: "right", label: t.overlays.alignRight }]} onChange={(align) => setZone(zone.id, { style: { ...zone.style!, align } })} />
                <Toggle label={t.overlays.textBold} value={zone.style.weight === "bold"} onChange={(b) => setZone(zone.id, { style: { ...zone.style!, weight: b ? "bold" : "normal" } })} />
                <Toggle label={t.overlays.textItalic} value={zone.style.italic} onChange={(italic) => setZone(zone.id, { style: { ...zone.style!, italic } })} />
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-wrap items-end gap-2">
          <SelectField<ZoneRole> label={t.overlays.addZone} hideLabel className="w-52" value="box" options={ROLES.map((r) => ({ value: r, label: `+ ${t.overlays.roles[r]}` }))} onChange={addZone} />
        </div>
      </Tabs.Panel>

      {/* ---- when it is on screen */}
      <Tabs.Panel id="timing" shouldForceMount className="flex flex-col gap-4 pt-4 data-[inert]:hidden" data-section="timing">
        <SelectField<TimingMode> label={t.overlays.mode} value={timing.mode} options={TIMING_MODES.map((m) => ({ value: m, label: t.overlays.modes[m] }))} onChange={(mode) => setTiming({ mode, repeat: undefined })} />
        <p className="text-xs text-[var(--muted)]">{t.overlays.modeHelp[timing.mode]}</p>
        <div className="flex flex-col gap-1" data-testid="repeat">
          <SelectField<"once" | "loop">
            label={t.overlays.repeatLabel}
            value={repeatOf(timing)}
            options={(["once", "loop"] as const).map((r) => ({ value: r, label: timing.mode === "manual" ? t.overlays.repeatManual[r] : t.overlays.repeatAuto[r] }))}
            onChange={(repeat) => setTiming({ repeat })}
          />
          <p className="text-xs text-[var(--muted)]">{timing.mode === "manual" ? t.overlays.repeatHelpManual : t.overlays.repeatHelpAuto}</p>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {timing.mode === "recurring" ? (
            <>
              <DurationField label={t.overlays.every} valueMs={timing.everyMs} minMs={1000} maxMs={86_400_000} onChange={(ms) => setTiming({ everyMs: ms })} />
              <DurationField label={t.overlays.delay} valueMs={timing.delayMs} minMs={0} maxMs={86_400_000} onChange={(ms) => setTiming({ delayMs: ms })} />
            </>
          ) : null}
          {timing.mode === "cycle" ? <DurationField label={t.overlays.gap} valueMs={timing.gapMs} minMs={0} maxMs={86_400_000} onChange={(ms) => setTiming({ gapMs: ms })} /> : null}
        </div>
        {timing.mode === "recurring" && layer.slides.some((s) => s.durationMs > timing.everyMs) ? <p className="text-xs text-[var(--danger)]">{t.overlays.everyShort}</p> : null}
      </Tabs.Panel>

      {/* ---- the calendar: when it may appear by itself */}
      <Tabs.Panel id="schedule" shouldForceMount className="flex flex-col gap-4 pt-4 data-[inert]:hidden" data-section="schedule" data-testid="schedule">
        <p className="text-xs text-[var(--muted)]">{t.overlays.scheduleHelp}</p>
        <Toggle label={t.overlays.scheduleOn} value={!!layer.schedule} onChange={(on) => patch({ schedule: on ? emptySchedule() : null })} />
        {layer.schedule ? <ScheduleForm schedule={layer.schedule} onChange={(schedule) => patch({ schedule })} /> : null}
      </Tabs.Panel>

      {/* ---- the elements that take turns */}
      <Tabs.Panel id="slides" shouldForceMount className="flex flex-col gap-4 pt-4 data-[inert]:hidden" data-section="slides">
        <div className="flex items-start gap-2">
          <div className="flex-1">
            <p className="text-xs text-[var(--muted)]">{t.overlays.slidesHelp}</p>
          </div>
          <Button size="sm" variant="secondary" onPress={addSlide} isDisabled={layer.slides.length >= 40}>
            <Plus size={16} aria-hidden />
            {t.overlays.addSlide}
          </Button>
        </div>
        {layer.slides.map((slide, i) => {
          const last = i === layer.slides.length - 1;
          return (
            <Fold
              flat
              key={slide.id}
              data={{ slide: slide.id }}
              open={openSlide === slide.id}
              onOpenChange={(open) => setOpenSlide(open ? slide.id : null)}
              title={`${fmt(t.overlays.slide, { n: i + 1 })} · ${slide.durationMs === 0 ? t.overlays.untilHiddenShort : spokenDuration(slide.durationMs)}`}
              summary={slideSummary(layer, slide, media, sponsors, animations) || t.overlays.slideEmpty}
              actions={
                <>
                  <Button size="sm" variant="secondary" isIconOnly aria-label={t.overlays.moveUp} onPress={() => moveSlide(i, -1)} isDisabled={i === 0}>
                    <ArrowUp size={16} aria-hidden />
                  </Button>
                  <Button size="sm" variant="secondary" isIconOnly aria-label={t.overlays.moveDown} onPress={() => moveSlide(i, 1)} isDisabled={last}>
                    <ArrowDown size={16} aria-hidden />
                  </Button>
                  <Button size="sm" variant="danger-soft" isIconOnly aria-label={t.overlays.removeSlide} onPress={() => setSlides(layer.slides.filter((s) => s.id !== slide.id))} isDisabled={layer.slides.length <= 1}>
                    <Trash2 size={16} aria-hidden />
                  </Button>
                </>
              }
            >
              <div className="flex flex-wrap items-end gap-4">
                {slide.durationMs !== 0 ? <DurationField label={t.overlays.slideSeconds} className="w-48" valueMs={slide.durationMs} minMs={1000} maxMs={3_600_000} onChange={(ms) => setSlide(slide.id, { durationMs: ms })} /> : null}
                {videoOfSlide(layer, slide, media) ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onPress={async () => {
                      const video = videoOfSlide(layer, slide, media);
                      const seconds = video ? await readVideoSeconds(mediaUrl(video)) : null;
                      if (seconds === null) return void toast.danger(t.overlays.videoLengthFailed);
                      const ms = slideMsForVideo(seconds);
                      setSlide(slide.id, { durationMs: ms });
                      toast.success(fmt(t.overlays.videoLength, { time: durationLabel(ms) }));
                    }}
                  >
                    {t.overlays.useVideoLength}
                  </Button>
                ) : null}
                {timing.mode === "manual" && last ? <Toggle label={t.overlays.slideUntilHidden} value={slide.durationMs === 0} onChange={(on) => setSlide(slide.id, { durationMs: on ? 0 : 10_000 })} /> : null}
              </div>
              {contentZones.map((z) => {
                const own = Object.hasOwn(slide.contents, z.id);
                return (
                  <div key={z.id} className="flex flex-col gap-2">
                    <Toggle label={`${t.overlays.roles[z.role]}: ${t.overlays.slideOverride}`} value={own} onChange={(on) => setSlideContent(slide.id, z.id, on ? (z.content ?? null) : undefined)} />
                    {own ? (
                      <ContentField
                        role={z.role as "image" | "video" | "text" | "animation"}
                        animations={animations}
                        teams={teams}
                        label={`${t.overlays.content} · ${t.overlays.roles[z.role]}`}
                        value={slide.contents[z.id] ?? null}
                        media={media}
                        sponsors={sponsors}
                        onChange={(content) => setSlideContent(slide.id, z.id, content)}
                      />
                    ) : (
                      <p className="text-xs text-[var(--muted)]">{t.overlays.slideInherit}</p>
                    )}
                  </div>
                );
              })}
            </Fold>
          );
        })}
      </Tabs.Panel>

      {/* ---- how it comes in and goes out */}
      <Tabs.Panel id="transitions" shouldForceMount className="flex flex-col gap-4 pt-4 data-[inert]:hidden" data-section="transitions">
        {(["in", "out"] as const).map((which) => (
          <div key={which} className="flex flex-wrap items-end gap-3">
            <SelectField<OverlayTransitionType>
              label={which === "in" ? t.overlays.transitionIn : t.overlays.transitionOut}
              className="min-w-52 flex-1"
              value={layer.transition[which].type}
              options={OVERLAY_TRANSITIONS.map((x) => ({ value: x, label: t.overlays.transitions[x] }))}
              onChange={(type) => setTransition(which, { type })}
            />
            {layer.transition[which].type !== "none" ? (
              <NumField label={t.overlays.transitionDuration} className="w-40" value={layer.transition[which].durationMs} min={50} max={5000} step={50} onChange={(durationMs) => setTransition(which, { durationMs })} />
            ) : null}
          </div>
        ))}
      </Tabs.Panel>
    </Tabs>
  );
}
