import type { Settings } from "../store/settings";

/** The settings screen's sections, in the order they are shown. */
export const SECTIONS = ["estado", "conexion", "contenido", "reproduccion", "dispositivo", "seguridad"] as const;
export type SettingsSection = (typeof SECTIONS)[number];

/** What the person edits in the settings screen: nothing is applied until they save. */
export type Draft = Pick<
  Settings,
  | "serverUrl"
  | "token"
  | "orientation"
  | "carouselIds"
  | "acceptPriority"
  | "pollSeconds"
  | "showControls"
  | "muted"
  | "showDots"
  | "transitionMode"
  | "forcedTransitionMs"
  | "imageSeconds"
  | "pin"
  | "theme"
> & { autostart: boolean };

export type DraftKey = keyof Draft;

/** Which section each setting lives in (the dot on a section's navigation entry). */
export const SECTION_OF: Record<DraftKey, SettingsSection> = {
  serverUrl: "conexion",
  token: "conexion",
  orientation: "contenido",
  carouselIds: "contenido",
  acceptPriority: "contenido",
  pollSeconds: "contenido",
  showControls: "reproduccion",
  muted: "reproduccion",
  showDots: "reproduccion",
  transitionMode: "reproduccion",
  forcedTransitionMs: "reproduccion",
  imageSeconds: "reproduccion",
  autostart: "dispositivo",
  pin: "seguridad",
  theme: "seguridad",
};

const same = (a: unknown, b: unknown): boolean =>
  Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((v, i) => v === b[i]) : a === b;

/** The settings whose draft value differs from the saved one. */
export function changedKeys(saved: Draft, draft: Draft): DraftKey[] {
  return (Object.keys(SECTION_OF) as DraftKey[]).filter((key) => !same(saved[key], draft[key]));
}

export function changedSections(keys: readonly DraftKey[]): Set<SettingsSection> {
  return new Set(keys.map((key) => SECTION_OF[key]));
}
