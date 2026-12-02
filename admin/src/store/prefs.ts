import { create } from "zustand";
import { persist } from "zustand/middleware";

export type ThemePref = "system" | "light" | "dark";

interface PrefsState {
  theme: ThemePref;
  setTheme: (theme: ThemePref) => void;
}

// The storage key is also read by the inline script in index.html.
export const usePrefs = create<PrefsState>()(
  persist((set) => ({ theme: "system", setTheme: (theme) => set({ theme }) }), { name: "reelstore:admin-prefs", version: 1 }),
);

export const resolveTheme = (theme: ThemePref): "light" | "dark" =>
  theme !== "system" ? theme : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";

export function applyTheme(theme: ThemePref): void {
  const resolved = resolveTheme(theme);
  document.documentElement.classList.toggle("dark", resolved === "dark");
  document.documentElement.setAttribute("data-theme", resolved);
}

export function startThemeSync(): void {
  applyTheme(usePrefs.getState().theme);
  usePrefs.subscribe((state, previous) => {
    if (state.theme !== previous.theme) applyTheme(state.theme);
  });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (usePrefs.getState().theme === "system") applyTheme("system");
  });
}
