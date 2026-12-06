import { Button } from "@heroui/react";
import { ArrowLeft, ExternalLink, Pencil } from "lucide-react";
import { t } from "../i18n/es";
import type { Overlay } from "../types";
import { designerHash } from "../overlays";

/**
 * The control as a page of the panel: the very same page the control link opens on a phone (the pads, the scenes, pause and hide all), so there is
 * one control and not two that drift apart. It is the control link inside a frame, so it needs the link: whoever may not see it uses the dialog.
 */
export function OverlayControlPage({ overlay }: { overlay: Overlay }) {
  const src = overlay.ctlKey ? `/c/${encodeURIComponent(overlay.ctlKey)}` : "";
  return (
    <div className="flex flex-col gap-3" data-control-page>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" onPress={() => { location.hash = "#/overlays"; }}>
          <ArrowLeft size={16} aria-hidden />
          {t.overlays.designerBack}
        </Button>
        <h2 className="min-w-0 flex-1 truncate text-lg font-bold tracking-tight">{t.overlays.controlTitle}: {overlay.name}</h2>
        <Button variant="secondary" size="sm" onPress={() => { location.hash = designerHash(overlay.id); }}>
          <Pencil size={16} aria-hidden />
          {t.overlays.edit}
        </Button>
        <a href={src} target="_blank" rel="noopener" className="inline-flex items-center gap-1 text-xs underline">
          <ExternalLink size={14} aria-hidden />
          {t.overlays.designerOpenWindow}
        </a>
      </div>
      <p className="text-xs text-[var(--muted)]">{t.overlays.controlPageHelp}</p>
      <iframe
        title={t.overlays.controlTitle}
        src={src}
        data-testid="control-frame"
        className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)]"
        style={{ height: "max(560px, calc(100dvh - 190px))" }}
      />
    </div>
  );
}
