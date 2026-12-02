import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { ScreenOrientation } from "@capacitor/screen-orientation";
import type { Orientation } from "./types";

export const isNative = (): boolean => Capacitor.isNativePlatform();

/** Android-only setup; harmless in a browser. */
export function setupNative(): void {
  if (!isNative()) return;
  // A signage player must not be closed by a stray Back press; leaving is done from the app's settings screen.
  void App.addListener("backButton", () => {});
}

/** Locks the screen to the format this player was configured for. Browsers that refuse the lock are ignored. */
export async function lockOrientation(orientation: Orientation): Promise<void> {
  try {
    if (isNative()) await ScreenOrientation.lock({ orientation });
    else await screen.orientation?.lock?.(orientation);
  } catch {
    // Desktop browsers and some WebViews cannot lock; the layout simply fills whatever shape the screen has.
  }
}

/** Settings can be used in either orientation. */
export async function unlockOrientation(): Promise<void> {
  try {
    if (isNative()) await ScreenOrientation.unlock();
    else screen.orientation?.unlock?.();
  } catch {
    // Nothing to unlock.
  }
}

/** Keeps the screen on while the player is shown (the Android window flag does the same natively). */
export function keepScreenAwake(): () => void {
  let lock: WakeLockSentinel | null = null;
  let stopped = false;
  const acquire = async () => {
    try {
      lock = (await navigator.wakeLock?.request("screen")) ?? null;
    } catch {
      lock = null;
    }
  };
  const onVisible = () => {
    if (document.visibilityState === "visible" && !stopped) void acquire();
  };
  void acquire();
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    stopped = true;
    document.removeEventListener("visibilitychange", onVisible);
    void lock?.release();
  };
}
