import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Chip, Switch } from "@heroui/react";
import { Eye, EyeOff, RotateCcw, SkipForward } from "lucide-react";
import { mediaUrl } from "../api";
import { fmt, t } from "../i18n/es";
import { PREVIEW_SPEEDS, previewDraft, previewStatus, type PreviewLayerState } from "../overlays";
import type { Animation, Team, Media, OverlayDraft, OverlayCommand, Sponsor } from "../types";

interface Report {
  now: number;
  speed: number;
  scene: string | null;
  layers: PreviewLayerState[];
}

type Backdrop = "checker" | "dark" | "green" | "light";

// What the person puts the overlay over is content of the test, not interface: a chroma green, a dark and a light picture to judge legibility.
const BACKDROPS: Record<Backdrop, React.CSSProperties> = {
  checker: { backgroundColor: "var(--surface)", backgroundImage: "repeating-conic-gradient(var(--surface-secondary) 0% 25%, transparent 0% 50%)", backgroundSize: "20px 20px" },
  dark: { background: "linear-gradient(135deg, #1b2735, #090a0f)" },
  green: { background: "#00ff00" },
  light: { background: "linear-gradient(135deg, #f5f7fa, #c3cfe2)" },
};

const clock = (ms: number) => `${String(Math.floor(ms / 60_000)).padStart(2, "0")}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, "0")}`;

/**
 * Tries the overlay being designed, with its unsaved changes: the real output page in preview mode inside a frame, a simulated clock that can
 * run faster, and the same commands the control page has. Nothing is sent to any transmission: the page simulates its own state.
 */
export function OverlayPreview({ draft, media, sponsors, animations = [], teams = [] }: { draft: OverlayDraft; media: readonly Media[]; sponsors: readonly Sponsor[]; animations?: readonly Animation[]; teams?: readonly Team[] }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const ready = useRef(false);
  const t0 = useRef<number | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [speed, setSpeed] = useState<number>(1);
  const [backdrop, setBackdrop] = useState<Backdrop>("checker");
  const payload = useMemo(() => previewDraft(draft, media, sponsors, mediaUrl, animations, teams), [draft, media, sponsors, animations, teams]);
  const latest = useRef({ payload, speed });
  latest.current = { payload, speed };

  const post = (message: object) => frame.current?.contentWindow?.postMessage(message, location.origin);
  const command = (cmd: OverlayCommand) => post({ type: "rs-cmd", cmd });

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== frame.current?.contentWindow) return;
      const data = event.data as { type?: string } & Partial<Report>;
      if (data?.type === "rs-ready") {
        ready.current = true;
        post({ type: "rs-draft", draft: latest.current.payload });
        post({ type: "rs-speed", speed: latest.current.speed });
      } else if (data?.type === "rs-state" && typeof data.now === "number" && Array.isArray(data.layers)) {
        if (t0.current === null) t0.current = data.now;
        setReport(data as Report);
      }
    };
    addEventListener("message", onMessage);
    return () => removeEventListener("message", onMessage);
  }, []);

  // The design changed: the page redraws it in place and the simulation goes on.
  useEffect(() => {
    if (!ready.current) return;
    const id = setTimeout(() => post({ type: "rs-draft", draft: payload }), 150);
    return () => clearTimeout(id);
  }, [payload]);

  const portrait = draft.canvas.h > draft.canvas.w;
  const stateOf = (id: string) => report?.layers.find((l) => l.id === id);

  return (
    <section className="flex flex-col gap-3" data-testid="preview">
      <div>
        <h3 className="text-base font-semibold">{t.overlays.previewTitle}</h3>
        <p className="text-xs text-[var(--muted)]">{t.overlays.previewHelp}</p>
      </div>

      <div className="mx-auto overflow-hidden rounded-xl border border-[var(--border)]" style={{ aspectRatio: `${draft.canvas.w} / ${draft.canvas.h}`, width: portrait ? "min(100%, 38vh)" : "100%", ...BACKDROPS[backdrop] }}>
        <iframe ref={frame} title={t.overlays.previewTitle} src="/o/assets/preview.html?preview=1" className="size-full border-0" style={{ background: "transparent" }} data-testid="preview-frame" />
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t.overlays.previewBackdrop}>
          <span className="text-xs text-[var(--muted)]">{t.overlays.previewBackdrop}</span>
          {(["checker", "dark", "green", "light"] as const).map((b) => (
            <Button key={b} size="sm" variant={backdrop === b ? "primary" : "secondary"} aria-pressed={backdrop === b} onPress={() => setBackdrop(b)}>
              {t.overlays.previewBackdrops[b]}
            </Button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1.5 rounded-lg bg-[var(--surface-secondary)] p-3">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t.overlays.previewSpeed}>
          <span className="text-xs font-medium">{t.overlays.previewSpeed}</span>
          {PREVIEW_SPEEDS.map((s) => (
            <Button
              key={s}
              size="sm"
              variant={speed === s ? "primary" : "secondary"}
              aria-pressed={speed === s}
              onPress={() => {
                setSpeed(s);
                post({ type: "rs-speed", speed: s });
              }}
            >
              ×{s}
            </Button>
          ))}
          <span className="tabular ml-auto text-xs text-[var(--muted)]" data-testid="preview-clock">{report && t0.current !== null ? fmt(t.overlays.previewElapsed, { time: clock(report.now - t0.current) }) : ""}</span>
        </div>
        <p className="text-xs text-[var(--muted)]">{t.overlays.previewSpeedHelp}</p>
        <div>
          <Button
            size="sm"
            variant="secondary"
            onPress={() => {
              t0.current = null;
              post({ type: "rs-restart" });
            }}
          >
            <RotateCcw size={14} aria-hidden />
            {t.overlays.previewRestart}
          </Button>
        </div>
      </div>

      {draft.scenes.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <h4 className="text-sm font-semibold">{t.overlays.scenesTitle}</h4>
          <div className="flex flex-wrap gap-1.5">
            {draft.scenes.map((scene) => (
              <Button key={scene.id} size="sm" variant={report?.scene === scene.id ? "primary" : "secondary"} aria-pressed={report?.scene === scene.id} isDisabled={!scene.name.trim()} onPress={() => command({ cmd: "scene", sceneId: scene.id })}>
                {scene.name || t.overlays.sceneName}
              </Button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <h4 className="text-sm font-semibold">{t.overlays.previewLayers}</h4>
        {draft.layers.length === 0 ? <p className="text-xs text-[var(--muted)]">{t.overlays.previewNoLayers}</p> : null}
        {draft.layers.map((layer) => {
          const st = stateOf(layer.id);
          const manual = layer.timing.mode === "manual";
          const status = st && report ? previewStatus(st, report.now, manual) : null;
          const onAir = !!st && st.enabled && st.visible;
          return (
            <div key={layer.id} data-preview-layer={layer.id} className="flex flex-col gap-2 rounded-xl border border-[var(--border)] p-2.5">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm font-semibold">{layer.name || t.overlays.layerName}</span>
                {status ? (
                  <Chip size="sm" color={status.kind === "live" ? "success" : "default"} data-testid="preview-status">
                    {status.text}
                  </Chip>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button size="sm" variant={onAir ? "secondary" : "primary"} onPress={() => command(onAir ? { cmd: "hide", layerId: layer.id } : { cmd: "show", layerId: layer.id })}>
                  {onAir ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
                  {onAir ? t.overlays.hide : t.overlays.show}
                </Button>
                {layer.slides.length > 1 || layer.timing.mode === "recurring" || layer.timing.mode === "cycle" ? (
                  <>
                    <Button size="sm" variant="secondary" onPress={() => command({ cmd: "next", layerId: layer.id })}>
                      <SkipForward size={14} aria-hidden />
                      {t.overlays.next}
                    </Button>
                    <Button size="sm" variant="secondary" onPress={() => command({ cmd: "reset", layerId: layer.id })}>
                      <RotateCcw size={14} aria-hidden />
                      {t.overlays.reset}
                    </Button>
                  </>
                ) : null}
                {!manual && st ? (
                  <Switch isSelected={st.enabled} onChange={(on) => command({ cmd: "toggle", layerId: layer.id, enabled: on })} aria-label={`${t.overlays.previewFollow}: ${layer.name}`} className="ml-auto">
                    <Switch.Content className="flex items-center gap-2">
                      <Switch.Control>
                        <Switch.Thumb />
                      </Switch.Control>
                      <span className="text-xs">{t.overlays.previewFollow}</span>
                    </Switch.Content>
                  </Switch>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
