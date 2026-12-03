import { Activity, Layers, Monitor, Play, ShieldCheck, Wifi } from "lucide-react";
import type { SettingsSection } from "../../core/draft";
import { HueBadge } from "./HueBadge";

const ICONS = { estado: Activity, conexion: Wifi, contenido: Layers, reproduccion: Play, dispositivo: Monitor, seguridad: ShieldCheck } as const;

/** The icon chip of a settings section, in the section's own colour. */
export function SectionBadge({ section, size = 28 }: { section: SettingsSection; size?: number }) {
  return <HueBadge hue={section} icon={ICONS[section]} size={size} />;
}
