import { useMemo, useState } from "react";
import { RsAlert } from "./rs/RsAlert";
import { Button, Input, Label, Switch, TextField, toast, type UseOverlayStateReturn } from "@heroui/react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { api, ApiError } from "../api";
import { fmt, t } from "../i18n/es";
import { useAsync } from "../hooks/useAsync";
import { draftProblem, emptyOverlayDraft, newId, toOverlayDraft } from "../overlays";
import { OVERLAY_FORMATS, type Group, type Media, type Overlay, type OverlayDraft, type OverlayFormat, type OverlayLayer, type OverlayScene, type Sponsor } from "../types";
import { LayerEditor } from "./LayerEditor";
import { ResponsiveOverlay } from "./ResponsiveOverlay";
import { SelectField } from "./SelectField";
import { ShareGroups } from "./ShareGroups";
import { useUnsavedGuard } from "./UnsavedGuard";

interface Props {
  state: UseOverlayStateReturn;
  /** The overlay being edited, or undefined to create one. */
  overlay?: Overlay;
  media: readonly Media[];
  sponsors: readonly Sponsor[];
  groups: readonly Group[];
  onSaved: () => void;
}

export function OverlayEditor(props: Props) {
  // Mounted only while open, so every open starts from fresh fields.
  return props.state.isOpen ? <EditorBody key={props.overlay?.id ?? "new"} {...props} /> : null;
}

const CANVASES = [
  { key: "1920x1080", w: 1920, h: 1080 },
  { key: "1280x720", w: 1280, h: 720 },
  { key: "1080x1920", w: 1080, h: 1920 },
] as const;

function EditorBody({ state, overlay, media, sponsors, groups, onSaved }: Props) {
  const [start] = useState<OverlayDraft>(() => (overlay ? toOverlayDraft(overlay) : emptyOverlayDraft()));
  const initial = useMemo(() => JSON.stringify(start), [start]);
  const [draft, setDraft] = useState<OverlayDraft>(start);
  const [selected, setSelected] = useState<string | null>(start.layers[0]?.id ?? null);
  const [newFormat, setNewFormat] = useState<OverlayFormat>("recurring-logo");
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const formats = useAsync(api.overlayFormats);
  const dirty = JSON.stringify(draft) !== initial;
  const guard = useUnsavedGuard(state, dirty);
  const memberOnly = overlay && !overlay.canManage ? overlay : undefined;
  const problem = draftProblem(draft);
  const layer = draft.layers.find((l) => l.id === selected) ?? null;
  const set = <K extends keyof OverlayDraft>(key: K, value: OverlayDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  // ---------------------------------------------------------------------------------------------------- layers
  const addLayer = () => {
    const template = formats.data?.find((l) => l.format === newFormat);
    if (!template) return;
    // Fresh ids: the same format can be added twice.
    const fresh: OverlayLayer = JSON.parse(JSON.stringify(template)) as OverlayLayer;
    fresh.id = `l${newId().slice(0, 7)}`;
    fresh.name = t.overlays.formats[newFormat];
    fresh.slides = fresh.slides.map((s) => ({ ...s, id: `s${newId().slice(0, 6)}` }));
    setDraft((d) => ({ ...d, layers: [...d.layers, fresh] }));
    setSelected(fresh.id);
  };
  const setLayer = (next: OverlayLayer) => setDraft((d) => ({ ...d, layers: d.layers.map((l) => (l.id === next.id ? next : l)) }));
  const moveLayer = (id: string, by: number) =>
    setDraft((d) => {
      const i = d.layers.findIndex((l) => l.id === id);
      const j = i + by;
      const a = d.layers[i];
      const b = d.layers[j];
      if (!a || !b) return d;
      const layers = [...d.layers];
      layers[i] = b;
      layers[j] = a;
      return { ...d, layers };
    });
  const removeLayer = (id: string) => {
    setDraft((d) => ({
      ...d,
      layers: d.layers.filter((l) => l.id !== id),
      // A scene no longer mentions a layer that is gone.
      scenes: d.scenes.map((s) => ({ ...s, layers: Object.fromEntries(Object.entries(s.layers).filter(([k]) => k !== id)) })),
    }));
    setSelected(draft.layers.find((l) => l.id !== id)?.id ?? null);
  };

  // ---------------------------------------------------------------------------------------------------- scenes
  const addScene = () => setDraft((d) => ({ ...d, scenes: [...d.scenes, { id: `sc${newId().slice(0, 6)}`, name: "", layers: {} }] }));
  const setScene = (id: string, change: Partial<OverlayScene>) => setDraft((d) => ({ ...d, scenes: d.scenes.map((s) => (s.id === id ? { ...s, ...change } : s)) }));

  const save = async () => {
    setSubmitted(true);
    if (problem) return;
    if (draft.scenes.some((s) => !s.name.trim())) return;
    setPending(true);
    try {
      if (overlay) await api.updateOverlay(overlay.id, draft);
      else await api.createOverlay(draft);
      toast.success(t.overlays.saved);
      onSaved();
      state.close();
    } catch (e) {
      toast.danger(fmt(t.overlays.saveFailed, { detail: e instanceof ApiError ? e.message : String(e) }));
    } finally {
      setPending(false);
    }
  };

  const canvasKey = `${draft.canvas.w}x${draft.canvas.h}`;
  const problemText = problem === "name" ? null : problem === "layerName" ? t.overlays.layerNameRequired : problem === "everyShort" ? t.overlays.everyShort : problem ? t.overlays.problems[problem] : null;

  return (
    <>
      <ResponsiveOverlay
        state={guard.state}
        size="lg"
        title={overlay ? t.overlays.editTitle : t.overlays.newTitle}
        footer={
          <>
            <Button variant="tertiary" onPress={guard.state.close}>{t.common.cancel}</Button>
            <Button variant="primary" onPress={() => void save()} isPending={pending}>{t.common.save}</Button>
          </>
        }
      >
        <div className="flex flex-col gap-6">
          <TextField value={draft.name} onChange={(v) => set("name", v)} isInvalid={submitted && problem === "name"} autoFocus>
            <Label>{t.overlays.name}</Label>
            <Input placeholder={t.overlays.namePlaceholder} maxLength={80} />
            {submitted && problem === "name" ? <p className="text-xs text-[var(--danger)]">{t.overlays.nameRequired}</p> : null}
          </TextField>

          <div className="flex flex-col gap-1">
            <SelectField
              label={t.overlays.canvas}
              value={CANVASES.some((c) => c.key === canvasKey) ? canvasKey : "1920x1080"}
              options={CANVASES.map((c) => ({ value: c.key, label: c.key === "1920x1080" ? t.overlays.canvasLandscape : c.key === "1280x720" ? t.overlays.canvasHd : t.overlays.canvasPortrait }))}
              onChange={(key) => {
                const c = CANVASES.find((x) => x.key === key);
                if (c) set("canvas", { w: c.w, h: c.h });
              }}
            />
            <p className="text-xs text-[var(--muted)]">{t.overlays.canvasHelp}</p>
          </div>

          <ShareGroups groups={groups} value={draft.groupIds ?? []} onChange={(ids) => set("groupIds", ids)} readOnlyOwner={memberOnly?.ownerName} />

          {/* ---- layers */}
          <section className="flex flex-col gap-3">
            <div>
              <h3 className="text-base font-semibold">{t.overlays.layersTitle}</h3>
              <p className="text-xs text-[var(--muted)]">{t.overlays.layersHelp}</p>
            </div>
            {draft.layers.length === 0 ? <p className="rounded-lg bg-[var(--surface-secondary)] p-3 text-sm text-[var(--muted)]">{t.overlays.noLayers}</p> : null}
            <div className="flex flex-col gap-2">
              {draft.layers.map((l, i) => (
                <div key={l.id} data-layer-row={l.id} className={`flex items-center gap-2 rounded-xl border p-2 ${l.id === selected ? "border-[var(--accent)] bg-[var(--surface-secondary)]" : "border-[var(--border)]"}`}>
                  <button type="button" className="min-w-0 flex-1 cursor-pointer px-2 py-1 text-left" aria-pressed={l.id === selected} onClick={() => setSelected(l.id)}>
                    <span className="block truncate text-sm font-semibold">{l.name || t.overlays.layerName}</span>
                    <span className="block truncate text-xs text-[var(--muted)]">{t.overlays.formats[l.format]} · {t.overlays.modes[l.timing.mode]}</span>
                  </button>
                  <Button size="sm" variant="secondary" isIconOnly aria-label={t.overlays.moveUp} onPress={() => moveLayer(l.id, -1)} isDisabled={i === 0}>
                    <ArrowUp size={16} aria-hidden />
                  </Button>
                  <Button size="sm" variant="secondary" isIconOnly aria-label={t.overlays.moveDown} onPress={() => moveLayer(l.id, 1)} isDisabled={i === draft.layers.length - 1}>
                    <ArrowDown size={16} aria-hidden />
                  </Button>
                  <Button size="sm" variant="danger-soft" isIconOnly aria-label={`${t.overlays.removeLayer}: ${l.name}`} onPress={() => removeLayer(l.id)}>
                    <Trash2 size={16} aria-hidden />
                  </Button>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <SelectField<OverlayFormat> label={t.overlays.addLayerFormat} className="min-w-56 flex-1" value={newFormat} options={OVERLAY_FORMATS.map((f) => ({ value: f, label: t.overlays.formats[f] }))} onChange={setNewFormat} />
              <Button variant="secondary" onPress={addLayer} isDisabled={!formats.data || draft.layers.length >= 12}>
                <Plus size={16} aria-hidden />
                {t.overlays.addLayer}
              </Button>
            </div>
          </section>

          {layer ? (
            <section className="flex flex-col gap-4 rounded-2xl border border-[var(--border)] p-3 sm:p-4" data-layer-editor={layer.id}>
              <TextField value={layer.name} onChange={(name) => setLayer({ ...layer, name })} isInvalid={submitted && !layer.name.trim()}>
                <Label>{t.overlays.layerName}</Label>
                <Input maxLength={80} />
              </TextField>
              <LayerEditor layer={layer} canvas={draft.canvas} onChange={setLayer} media={media} sponsors={sponsors} />
            </section>
          ) : null}

          {/* ---- scenes */}
          <section className="flex flex-col gap-3">
            <div className="flex items-start gap-2">
              <div className="flex-1">
                <h3 className="text-base font-semibold">{t.overlays.scenesTitle}</h3>
                <p className="text-xs text-[var(--muted)]">{t.overlays.scenesHelp}</p>
              </div>
              <Button size="sm" variant="secondary" onPress={addScene} isDisabled={draft.scenes.length >= 12 || draft.layers.length === 0}>
                <Plus size={16} aria-hidden />
                {t.overlays.addScene}
              </Button>
            </div>
            {draft.scenes.map((scene) => (
              <div key={scene.id} data-scene={scene.id} className="flex flex-col gap-3 rounded-xl border border-[var(--border)] p-3">
                <div className="flex items-end gap-2">
                  <TextField value={scene.name} onChange={(name) => setScene(scene.id, { name })} isInvalid={submitted && !scene.name.trim()} className="flex-1">
                    <Label>{t.overlays.sceneName}</Label>
                    <Input maxLength={80} />
                    {submitted && !scene.name.trim() ? <p className="text-xs text-[var(--danger)]">{t.overlays.sceneNameRequired}</p> : null}
                  </TextField>
                  <Button size="sm" variant="danger-soft" isIconOnly aria-label={t.overlays.removeScene} onPress={() => set("scenes", draft.scenes.filter((s) => s.id !== scene.id))}>
                    <Trash2 size={16} aria-hidden />
                  </Button>
                </div>
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  {draft.layers.map((l) => (
                    <Switch key={l.id} isSelected={scene.layers[l.id] === true} onChange={(on) => setScene(scene.id, { layers: { ...scene.layers, [l.id]: on } })} aria-label={`${scene.name}: ${l.name}`}>
                      <Switch.Content className="flex items-center gap-2">
                        <Switch.Control>
                          <Switch.Thumb />
                        </Switch.Control>
                        <span className="text-sm">{l.name}</span>
                      </Switch.Content>
                    </Switch>
                  ))}
                </div>
              </div>
            ))}
          </section>

          {submitted && problemText ? <RsAlert kind="danger" title={problemText} /> : null}
        </div>
      </ResponsiveOverlay>
      {guard.dialog}
    </>
  );
}
