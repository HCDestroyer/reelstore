import { Button } from "@heroui/react";
import { ArrowLeft, ExternalLink, Pencil } from "lucide-react";
import { t } from "../i18n/es";
import type { Overlay } from "../types";
import { designerHash } from "../overlays";
import { PageHeader } from "./PageHeader";
import { resolveTheme, usePrefs } from "../store/prefs";

/**
 * The control as a page of the panel. It is the very same page the control link opens on a phone, so there is one control and not two that
 * drift apart, but in its embedded mode (`?embed=1`): no title or theme button of its own, the panel's theme, and no frame look. The title and
 * the buttons are the panel's header like every other page; the control fills what is left of the screen and is the only thing that scrolls.
 */
export function OverlayControlPage({ overlay }: { overlay: Overlay }) {
  const theme = resolveTheme(usePrefs((s) => s.theme));
  const link = overlay.ctlKey ? `/c/${encodeURIComponent(overlay.ctlKey)}` : "";
  return (
    <div className="flex flex-col gap-3" data-control-page>
      <PageHeader
        title={`${t.overlays.controlTitle}: ${overlay.name}`}
        subtitle={t.overlays.controlPageHelp}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onPress={() => { location.hash = "#/overlays"; }}>
              <ArrowLeft size={16} aria-hidden />
              {t.overlays.designerBack}
            </Button>
            <Button variant="secondary" size="sm" onPress={() => { location.hash = designerHash(overlay.id); }}>
              <Pencil size={16} aria-hidden />
              {t.overlays.edit}
            </Button>
            <a href={link} target="_blank" rel="noopener" className="inline-flex items-center gap-1 text-xs underline">
              <ExternalLink size={14} aria-hidden />
              {t.overlays.designerOpenWindow}
            </a>
          </div>
        }
      />
      <iframe
        key={theme}
        title={t.overlays.controlTitle}
        src={`${link}?embed=1&theme=${theme}`}
        data-testid="control-frame"
        className="block min-h-[520px] w-full border-0 bg-transparent"
        style={{ height: "calc(100dvh - 15rem)" }}
      />
    </div>
  );
}
