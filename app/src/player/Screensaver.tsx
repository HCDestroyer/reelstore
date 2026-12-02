import { Clapperboard } from "lucide-react";
import { Spinner } from "@heroui/react";
import { t } from "../i18n/es";

interface ScreensaverProps {
  /** What the screen is waiting for, shown small under the logo. */
  message: string;
  /** Show a spinner (a download is in progress). */
  busy?: boolean;
}

/**
 * Shown when there is nothing to play. It is deliberately unlike a video: a logo that drifts slowly across the screen
 * and slowly changes colour. The movement tells a person the app is alive (a frozen black screen looks like a broken
 * video) and keeps OLED panels from burning in the same pixels. See `.screensaver-*` in styles/index.css.
 */
export function Screensaver({ message, busy = false }: ScreensaverProps) {
  return (
    <div data-testid="screensaver" className="fixed inset-0 z-20 overflow-hidden bg-black text-white">
      <div className="screensaver-x">
        <div className="screensaver-y">
          <div className="screensaver-logo flex flex-col items-center gap-2 text-center">
            <Clapperboard size={56} aria-hidden strokeWidth={1.5} />
            <p className="text-3xl font-bold tracking-tight">{t.brand}</p>
            <p data-testid="screensaver-message" role="status" className="flex items-center gap-2 text-sm opacity-60">
              {busy ? <Spinner size="sm" /> : null}
              {message}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
