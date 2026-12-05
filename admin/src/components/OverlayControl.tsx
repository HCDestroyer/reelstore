import { useState } from "react";
import { Button, Chip, Switch, toast, type UseOverlayStateReturn } from "@heroui/react";
import { EyeOff, Play, RotateCcw, SkipForward } from "lucide-react";
import { api, ApiError } from "../api";
import { useAsync } from "../hooks/useAsync";
import { fmt, t } from "../i18n/es";
import { timelineBars } from "../overlays";
import type { Overlay, OverlayCommand } from "../types";
import { ResponsiveOverlay } from "./ResponsiveOverlay";

interface Props {
  state: UseOverlayStateReturn;
  overlay: Overlay;
}

export function OverlayControl(props: Props) {
  return props.state.isOpen ? <ControlBody key={props.overlay.id} {...props} /> : null;
}

const MINUTES = 10;

/** The same commands the control link sends, from the panel; the state and the timeline follow what the overlay is doing. */
function ControlBody({ state, overlay }: Props) {
  const live = useAsync(() => api.getOverlay(overlay.id), 2000);
  const timeline = useAsync(() => api.overlayTimeline(overlay.id, MINUTES), 2000);
  const [busy, setBusy] = useState(false);
  const current = live.data ?? overlay;
  const tl = timeline.data;

  const send = async (command: OverlayCommand) => {
    setBusy(true);
    try {
      await api.controlOverlay(overlay.id, command);
      await Promise.all([live.reload(), timeline.reload()]);
    } catch (e) {
      toast.danger(fmt(t.overlays.commandFailed, { detail: e instanceof ApiError ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ResponsiveOverlay state={state} size="lg" title={`${t.overlays.controlTitle}: ${current.name}`} footer={<Button variant="primary" onPress={state.close}>{t.common.close}</Button>}>
      <div className="flex flex-col gap-5">
        <p className="text-xs text-[var(--muted)]">{t.overlays.controlPanelHelp}</p>

        {current.scenes.length > 0 ? (
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">{t.overlays.scenesTitle}</h3>
            <div className="flex flex-wrap gap-2">
              {current.scenes.map((scene) => (
                <Button key={scene.id} variant={current.live.scene === scene.id ? "primary" : "secondary"} isDisabled={busy} onPress={() => void send({ cmd: "scene", sceneId: scene.id })} aria-pressed={current.live.scene === scene.id}>
                  {scene.name}
                </Button>
              ))}
            </div>
          </div>
        ) : null}

        <div className="flex flex-col gap-3">
          {current.layers.map((layer) => {
            const st = current.live.layers[layer.id];
            const enabled = st?.enabled ?? true;
            const windows = tl?.layers.find((l) => l.layerId === layer.id)?.windows ?? [];
            const visible = enabled && !!tl && windows.some((w) => w.start <= tl.now && tl.now < w.end);
            const bars = tl ? timelineBars(windows, tl.now, tl.now + MINUTES * 60_000) : [];
            return (
              <div key={layer.id} data-control-layer={layer.id} className="flex flex-col gap-3 rounded-xl border border-[var(--border)] p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{layer.name}</p>
                    <p className="truncate text-xs text-[var(--muted)]">{t.overlays.formats[layer.format]} · {t.overlays.modes[layer.timing.mode]}</p>
                  </div>
                  <Chip size="sm" color={!enabled ? "default" : visible ? "success" : "accent"} data-status={!enabled ? "off" : visible ? "on" : "waiting"}>
                    {!enabled ? t.overlays.statusOff : visible ? t.overlays.statusOn : t.overlays.statusWaiting}
                  </Chip>
                  <Switch isSelected={enabled} isDisabled={busy} onChange={(on) => void send({ cmd: "toggle", layerId: layer.id, enabled: on })} aria-label={`${t.overlays.layerOn}: ${layer.name}`}>
                    <Switch.Content>
                      <Switch.Control>
                        <Switch.Thumb />
                      </Switch.Control>
                    </Switch.Content>
                  </Switch>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="primary" isDisabled={busy} onPress={() => void send({ cmd: "show", layerId: layer.id })}>
                    <Play size={14} aria-hidden />
                    {t.overlays.show}
                  </Button>
                  <Button size="sm" variant="secondary" isDisabled={busy} onPress={() => void send({ cmd: "hide", layerId: layer.id })}>
                    <EyeOff size={14} aria-hidden />
                    {t.overlays.hide}
                  </Button>
                  {layer.slides.length > 1 || layer.timing.mode === "recurring" || layer.timing.mode === "cycle" ? (
                    <Button size="sm" variant="secondary" isDisabled={busy} onPress={() => void send({ cmd: "next", layerId: layer.id })}>
                      <SkipForward size={14} aria-hidden />
                      {t.overlays.next}
                    </Button>
                  ) : null}
                  <Button size="sm" variant="secondary" isDisabled={busy} onPress={() => void send({ cmd: "reset", layerId: layer.id })}>
                    <RotateCcw size={14} aria-hidden />
                    {t.overlays.reset}
                  </Button>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-xs text-[var(--muted)]">{t.overlays.timeline} · {t.overlays.timelineHelp}</span>
                  <div className="relative h-3 overflow-hidden rounded-full bg-[var(--surface-secondary)]" role="img" aria-label={t.overlays.timeline}>
                    {bars.map((b, i) => (
                      <span key={i} className={`absolute top-0 h-full rounded-full ${b.forced ? "bg-[var(--warning)]" : "bg-[var(--accent)]"}`} style={{ left: `${b.left}%`, width: `${b.width}%` }} />
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </ResponsiveOverlay>
  );
}
