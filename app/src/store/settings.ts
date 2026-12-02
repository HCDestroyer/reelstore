import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Orientation, TransitionType } from "../core/types";

export type ThemePref = "system" | "light" | "dark";

export interface Settings {
  /** Address of the content server, e.g. `http://192.168.1.10:8080`. */
  serverUrl: string;
  /** Player token of the server. */
  token: string;
  /** Format this screen asks the server for. */
  orientation: Orientation;
  /** Playlists (carousel ids) this screen plays; empty means every one the server offers it. */
  carouselIds: string[];
  /** Tap-to-show previous / pause / next buttons. Off by default: a plain, controls-free player. */
  showControls: boolean;
  /** Lets the server take over the screen with a priority stream (live broadcast, announcement). */
  acceptPriority: boolean;
  /** Small dots at the bottom showing the position in the list; independent of the controls. */
  showDots: boolean;
  /** Videos play without sound (the usual setting for a shop screen, and always allowed to autoplay). */
  muted: boolean;
  /** `server` obeys the carousels' transitions; any other value overrides them all. */
  transitionMode: "server" | TransitionType;
  /** Duration of the overriding transition. */
  forcedTransitionMs: number;
  /** How long an image stays when the server does not say. */
  imageSeconds: number;
  /** Checks the server this often even if the WebSocket is silent. */
  pollSeconds: number;
  /** Required to open Settings from the player; empty means no PIN. */
  pin: string;
  theme: ThemePref;
}

interface SettingsStore extends Settings {
  update: (patch: Partial<Settings>) => void;
}

export const DEFAULT_SETTINGS: Settings = {
  serverUrl: "",
  token: "",
  orientation: "landscape",
  carouselIds: [],
  showControls: false,
  muted: true,
  showDots: false,
  acceptPriority: true,
  transitionMode: "server",
  forcedTransitionMs: 600,
  imageSeconds: 10,
  pollSeconds: 60,
  pin: "",
  theme: "system",
};

// The storage key is also read by the inline script in index.html to pick the theme before first paint.
export const useSettings = create<SettingsStore>()(
  persist(
    (set) => ({
      ...DEFAULT_SETTINGS,
      update: (patch) => set(patch),
    }),
    { name: "reelstore:settings", version: 1 },
  ),
);

export function applyTheme(theme: ThemePref): void {
  const dark =
    theme === "dark" || (theme === "system" && typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches);
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.setAttribute("data-theme", dark ? "dark" : "light");
}

export function startThemeSync(): void {
  applyTheme(useSettings.getState().theme);
  useSettings.subscribe((state, previous) => {
    if (state.theme !== previous.theme) applyTheme(state.theme);
  });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (useSettings.getState().theme === "system") applyTheme("system");
  });
}
