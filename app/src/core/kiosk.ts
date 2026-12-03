import { registerPlugin } from "@capacitor/core";
import { isNative } from "./native";

/** What the native side reports (see KioskPlugin.java). */
export interface KioskState {
  /** Open the player when the device powers on. */
  autostart: boolean;
  /** Android 10+ only lets an app open itself from the background if it may "display over other apps". */
  overlayRequired: boolean;
  overlayGranted: boolean;
  sdk: number;
}

interface KioskPlugin {
  getState(): Promise<KioskState>;
  setAutostart(options: { enabled: boolean }): Promise<KioskState>;
  requestOverlayPermission(): Promise<void>;
  setImmersive(options: { enabled: boolean }): Promise<void>;
}

const Kiosk = registerPlugin<KioskPlugin>("Kiosk");

export type AutostartStatus = "off" | "needs-permission" | "ready";

/** "ready" only when Android will really let the app open itself: the switch is on and, where required, the permission is granted. */
export function autostartStatus(state: KioskState): AutostartStatus {
  if (!state.autostart) return "off";
  return state.overlayRequired && !state.overlayGranted ? "needs-permission" : "ready";
}

/** Null in a browser (there is no device to configure) or if the native side is missing. */
export async function getKioskState(): Promise<KioskState | null> {
  if (!isNative()) return null;
  try {
    return await Kiosk.getState();
  } catch {
    return null;
  }
}

export async function setAutostart(enabled: boolean): Promise<KioskState | null> {
  if (!isNative()) return null;
  try {
    return await Kiosk.setAutostart({ enabled });
  } catch {
    return null;
  }
}

/** Opens the Android screen where the permission is granted; the state must be read again when the person comes back. */
export async function requestOverlayPermission(): Promise<void> {
  if (isNative()) await Kiosk.requestOverlayPermission().catch(() => {});
}

/** The player hides the status and navigation bars (immersive); the settings need them back so their header and footer are not covered. */
export async function setImmersive(enabled: boolean): Promise<void> {
  if (isNative()) await Kiosk.setImmersive({ enabled }).catch(() => {});
}
