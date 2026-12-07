import { useEffect, useMemo, useRef, useState } from "react";
import { RsAlert } from "./rs/RsAlert";
import { Button, Checkbox, CheckboxGroup, Chip, Input, Label, Switch, TextField, toast, useOverlayState } from "@heroui/react";
import { ArrowDown, ArrowLeft, ArrowUp, ExternalLink, Eye, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { api, ApiError } from "../api";
import { fmt, t } from "../i18n/es";
import { useAsync } from "../hooks/useAsync";
import { controlHash, designerHash, draftProblem, emptyOverlayDraft, newId, OVERLAYS_LIST, slidesSummary, toOverlayDraft } from "../overlays";
import { OVERLAY_FORMATS, type Animation, type Team, type Group, type Media, type Overlay, type OverlayDraft, type OverlayFormat, type OverlayLayer, type OverlayScene, type Sponsor } from "../types";
import { LayerEditor } from "./LayerEditor";
import { Fold } from "./Fold";
import { ResponsiveOverlay } from "./ResponsiveOverlay";
import { OverlayPreview } from "./OverlayPreview";
import { SelectField } from "./SelectField";
import { ShareGroups } from "./ShareGroups";
import { useUnsavedGuard } from "./UnsavedGuard";

interface Props {
  /** The overlay being edited, or undefined to create one. */
  overlay?: Overlay;
  media: readonly Media[];
  sponsors: readonly Sponsor[];
  animations?: readonly Animation[];
  teams?: readonly Team[];
  groups: readonly Group[];
  /** The list changed (saved): load it again. */
  onSaved: () => void;
}


/** The designer: a page of its own (it also opens in a new window) with the design on one side and the preview on the other. */
export function OverlayEditor(props: Props) {
  // A new key = fresh fields when another overlay is opened.
  return <EditorBody key={props.overlay?.id ?? "new"} {...props} />;
}

/** A schematic of a format: its zones as boxes in a 16:9 frame, so a format is chosen by what it looks like. */
function MiniLayout({ layer, canvas }: { layer: OverlayLayer; canvas: { w: number; h: number } }) {
  return (
    <span className="relative block w-full overflow-hidden rounded-md border border-[var(--border)] bg-[var(--surface-secondary)]" style={{ aspectRatio: `${canvas.w} / ${canvas.h}` }} aria-hidden>
      {layer.zones.map((z) => (
        <span
          key={z.id}
          className="absolute"
          style={{
            left: `${z.x}%`,
            top: `${z.y}%`,
            width: `${z.w}%`,
            height: `${z.h}%`,
            background: z.role === "window" ? "transparent" : z.role === "box" ? "var(--muted)" : "var(--accent)",
            opacity: z.role === "box" ? 0.55 : z.role === "window" ? 1 : 0.8,
            border: z.role === "window" ? "1.5px dashed var(--muted)" : undefined,
            borderRadius: 2,
          }}
        />
      ))}
    </span>
  );
}

const CANVASES = [
  { key: "1920x1080", w: 1920, h: 1080 },
  { key: "1280x720", w: 1280, h: 720 },
  { key: "1080x1920", w: 1080, h: 1920 },
] as const;

function EditorBody({ overlay, media, sponsors, animations = [], teams = [], groups, onSaved }: Props) {
  const [start] = useState<OverlayDraft>(() => (overlay ? toOverlayDraft(overlay) : emptyOverlayDraft()));
  const initial = useMemo(() => JSON.stringify(start), [start]);
  const [draft, setDraft] = useState<OverlayDraft>(start);
  const [selected, setSelected] = useState<string | null>(start.layers[0]?.id ?? null);
  const [newFormat, setNewFormat] = useState<OverlayFormat>("recurring-logo");
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const formats = useAsync(api.overlayFormats);
  const [saved, setSaved] = useState(false);
  const dirty = JSON.stringify(draft) !== initial && !saved;
  // Leaving by the Back button asks first when there are unsaved changes (the sidebar and reloading are guarded below).
  const leave = useOverlayState({ isOpen: true, onOpenChange: (open) => { if (!open) location.hash = OVERLAYS_LIST; } });
  const guard = useUnsavedGuard(leave, dirty);
  const lastHash = useRef(location.hash);
  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    const onHash = () => {
      if (location.hash.startsWith("#/overlays/edit/")) {
        lastHash.current = location.hash;
        return;
      }
      if (!confirm(`${t.common.unsavedTitle}\n${t.common.unsavedBody}`)) location.replace(lastHash.current);
    };
    addEventListener("beforeunload", beforeUnload);
    addEventListener("hashchange", onHash);
    return () => {
      removeEventListener("beforeunload", beforeUnload);
      removeEventListener("hashchange", onHash);
    };
  }, [dirty]);
  const memberOnly = overlay && !overlay.canManage ? overlay : undefined;
  const problem = draftProblem(draft);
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
      // Saved: nothing to ask on the way out.
      setSaved(true);
      leave.close();
    } catch (e) {
      toast.danger(fmt(t.overlays.saveFailed, { detail: e instanceof ApiError ? e.message : String(e) }));
    } finally {
      setPending(false);
    }
  };

  const canvasKey = `${draft.canvas.w}x${draft.canvas.h}`;
  const chooser = useOverlayState();
  const formatCards = (
  <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label={t.overlays.addLayerFormat}>
              {OVERLAY_FORMATS.map((f) => {
                const template = formats.data?.find((l) => l.format === f);
                const on = newFormat === f;
                return (
                  <li key={f}>
                    <button
                      type="button"
                      data-format={f}
                      aria-pressed={on}
                      onClick={() => setNewFormat(f)}
                      className={`flex h-full w-full cursor-pointer flex-col gap-1.5 rounded-xl p-2 text-left outline-offset-2 transition-colors hover:bg-[var(--surface-secondary)] ${on ? "bg-[var(--surface-secondary)] outline outline-2 outline-[var(--accent)]" : "outline outline-1 outline-[var(--border)]"}`}
                    >
                      {template ? <MiniLayout layer={template} canvas={draft.canvas} /> : <span className="block h-12 rounded-md bg-[var(--surface-secondary)]" aria-hidden />}
                      <span className="text-xs font-semibold">{t.overlays.formats[f]}</span>
                      <span className="text-[11px] leading-snug text-[var(--muted)]">{t.overlays.formatInfo[f]}</span>
                    </button>
                  </li>
                );
              })}
  </ul>
  );
  const problemText = problem === "name" ? null : problem === "layerName" ? t.overlays.layerNameRequired : problem === "everyShort" ? t.overlays.everyShort : problem ? t.overlays.problems[problem] : null;

  return (
    <div className="flex flex-col gap-5" data-designer>
      {/* The bar stays in view: where you are, what is unsaved, and how to save, whatever you are editing. */}
      <div className="top-0 z-10 flex flex-wrap sm:sticky items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 shadow-sm">
        <Button variant="secondary" size="sm" onPress={guard.state.close}>
          <ArrowLeft size={16} aria-hidden />
          {t.overlays.designerBack}
        </Button>
        <div className="order-last min-w-0 basis-full sm:order-none sm:basis-0 sm:flex-1">
          <h2 className="truncate text-lg font-bold tracking-tight">{draft.name.trim() || (overlay ? t.overlays.editTitle : t.overlays.newTitle)}</h2>
        </div>
        {dirty ? <Chip size="sm" color="warning">{t.overlays.designerUnsaved}</Chip> : null}
        <a href="#overlay-preview" className="text-xs underline lg:hidden" onClick={(e) => { e.preventDefault(); document.getElementById("overlay-preview")?.scrollIntoView({ behavior: "smooth" }); }}>
          <Eye size={14} aria-hidden className="mr-1 inline" />
          {t.overlays.designerGoPreview}
        </a>
        {overlay?.ctlKey ? (
          <Button variant="secondary" size="sm" onPress={() => { location.hash = controlHash(overlay.id); }} isDisabled={dirty}>
            <SlidersHorizontal size={16} aria-hidden />
            {t.overlays.control}
          </Button>
        ) : null}
        {overlay ? (
          <a href={designerHash(overlay.id)} target="_blank" rel="noopener" className="hidden items-center gap-1 text-xs underline sm:inline-flex">
            <ExternalLink size={14} aria-hidden />
            {t.overlays.designerOpenWindow}
          </a>
        ) : null}
        <Button variant="primary" className="ml-auto sm:ml-0" onPress={() => void save()} isPending={pending}>{t.common.save}</Button>
      </div>

      <ol className="grid grid-cols-1 gap-2 sm:grid-cols-3" aria-label="Pasos">
        {t.overlays.designerSteps.map((step, i) => (
          <li key={step.title} className="flex gap-3 rounded-xl border border-[var(--border)] p-3">
            <span className="tabular grid size-7 shrink-0 place-items-center rounded-full bg-[var(--surface-secondary)] text-sm font-bold">{i + 1}</span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold">{step.title}</span>
              <span className="block text-xs text-[var(--muted)]">{step.text}</span>
            </span>
          </li>
        ))}
      </ol>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(340px,480px)]">
        <div className="flex min-w-0 flex-col gap-6">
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

        {/* The short list of teams the control may pick from while on air. */}
        <section className="flex flex-col gap-2" data-testid="control-teams">
          <div>
            <h3 className="text-base font-semibold">{t.animations.controlTeamsTitle}</h3>
            <p className="text-xs text-[var(--muted)]">{t.animations.controlTeamsHelp}</p>
          </div>
          {teams.length === 0 ? (
            <p className="text-sm text-[var(--muted)]">{t.animations.controlTeamsNone}</p>
          ) : (
            <CheckboxGroup value={draft.controlTeams ?? []} onChange={(ids) => set("controlTeams", ids.slice(0, 20))} aria-label={t.animations.controlTeamsTitle}>
              {teams.map((team) => (
                <Checkbox key={team.id} value={team.id}>
                  <Checkbox.Content>
                    <Checkbox.Control>
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                    <span className="text-sm">{team.name}</span>
                  </Checkbox.Content>
                </Checkbox>
              ))}
            </CheckboxGroup>
          )}
        </section>

        {/* ---- layers */}
        <section className="flex flex-col gap-3">
          <div>
            <h3 className="text-base font-semibold">{t.overlays.layersTitle}</h3>
            <p className="text-xs text-[var(--muted)]">{t.overlays.layersHelp}</p>
          </div>
          {draft.layers.length === 0 ? <p className="rounded-lg bg-[var(--surface-secondary)] p-3 text-sm text-[var(--muted)]">{t.overlays.noLayers}</p> : null}
          <div className="flex flex-col gap-2">
            {draft.layers.map((l, i) => (
              <Fold
                key={l.id}
                data={{ "layer-row": l.id }}
                open={l.id === selected}
                onOpenChange={(open) => setSelected(open ? l.id : null)}
                title={l.name || t.overlays.layerName}
                summary={`${t.overlays.formats[l.format]} · ${t.overlays.modes[l.timing.mode]} · ${slidesSummary(l.slides)}`}
                actions={
                  <>
                    <Button size="sm" variant="secondary" isIconOnly aria-label={t.overlays.moveUp} onPress={() => moveLayer(l.id, -1)} isDisabled={i === 0}>
                      <ArrowUp size={16} aria-hidden />
                    </Button>
                    <Button size="sm" variant="secondary" isIconOnly aria-label={t.overlays.moveDown} onPress={() => moveLayer(l.id, 1)} isDisabled={i === draft.layers.length - 1}>
                      <ArrowDown size={16} aria-hidden />
                    </Button>
                    <Button size="sm" variant="danger-soft" isIconOnly aria-label={`${t.overlays.removeLayer}: ${l.name}`} onPress={() => removeLayer(l.id)}>
                      <Trash2 size={16} aria-hidden />
                    </Button>
                  </>
                }
              >
                <div className="flex flex-col gap-5" data-layer-editor={l.id}>
                  <TextField value={l.name} onChange={(name) => setLayer({ ...l, name })} isInvalid={submitted && !l.name.trim()}>
                    <Label>{t.overlays.layerName}</Label>
                    <Input maxLength={80} />
                  </TextField>
                  <LayerEditor layer={l} canvas={draft.canvas} onChange={setLayer} media={media} sponsors={sponsors} animations={animations} teams={teams} />
                </div>
              </Fold>
            ))}
          </div>
          {/* With no layers the formats are right there; with some, one button opens them so the page does not fill up. */}
          {draft.layers.length === 0 ? (
            <div className="flex flex-col gap-2">
              <div>
                <h4 className="text-sm font-semibold">{t.overlays.addLayerPick}</h4>
                <p className="text-xs text-[var(--muted)]">{t.overlays.addLayerPickHelp}</p>
              </div>
              {formatCards}
              <div>
                <Button variant="primary" onPress={() => addLayer()} isDisabled={!formats.data}>
                  <Plus size={16} aria-hidden />
                  {t.overlays.addLayer}: {t.overlays.formats[newFormat]}
                </Button>
              </div>
            </div>
          ) : (
            <div>
              <Button variant="secondary" onPress={chooser.open} isDisabled={!formats.data || draft.layers.length >= 12} data-testid="add-layer-open">
                <Plus size={16} aria-hidden />
                {t.overlays.addLayer}
              </Button>
            </div>
          )}
        </section>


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
            <Fold
              key={scene.id}
              data={{ scene: scene.id }}
              defaultOpen={!scene.name.trim()}
              title={scene.name.trim() || t.overlays.sceneName}
              summary={fmt(t.overlays.sceneSummary, { on: Object.values(scene.layers).filter(Boolean).length, total: draft.layers.length })}
              actions={
                <Button size="sm" variant="danger-soft" isIconOnly aria-label={t.overlays.removeScene} onPress={() => set("scenes", draft.scenes.filter((s) => s.id !== scene.id))}>
                  <Trash2 size={16} aria-hidden />
                </Button>
              }
            >
              <TextField value={scene.name} onChange={(name) => setScene(scene.id, { name })} isInvalid={submitted && !scene.name.trim()}>
                <Label>{t.overlays.sceneName}</Label>
                <Input maxLength={80} />
                {submitted && !scene.name.trim() ? <p className="text-xs text-[var(--danger)]">{t.overlays.sceneNameRequired}</p> : null}
              </TextField>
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
            </Fold>
          ))}
        </section>
          {submitted && problemText ? <RsAlert kind="danger" title={problemText} /> : null}
        </div>

        <div id="overlay-preview" className="min-w-0 lg:sticky lg:top-20">
          <OverlayPreview draft={draft} media={media} sponsors={sponsors} animations={animations} teams={teams} />
        </div>
      </div>
      {guard.dialog}
      <ResponsiveOverlay
        state={chooser}
        size="lg"
        title={t.overlays.addLayerPick}
        footer={
          <>
            <Button variant="tertiary" onPress={chooser.close}>{t.common.cancel}</Button>
            <Button
              variant="primary"
              isDisabled={!formats.data}
              onPress={() => {
                addLayer();
                chooser.close();
              }}
            >
              <Plus size={16} aria-hidden />
              {t.overlays.addLayer}: {t.overlays.formats[newFormat]}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="text-xs text-[var(--muted)]">{t.overlays.addLayerPickHelp}</p>
          {formatCards}
        </div>
      </ResponsiveOverlay>
    </div>
  );
}
