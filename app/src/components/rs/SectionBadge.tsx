import { Activity, Layers, Monitor, Play, ShieldCheck, Wifi } from "lucide-react";
import type { SettingsSection } from "../../core/draft";

const ICONS = { estado: Activity, conexion: Wifi, contenido: Layers, reproduccion: Play, dispositivo: Monitor, seguridad: ShieldCheck } as const;

/** The icon chip of a settings section, in the section's own colour. */
export function SectionBadge({ section, size = 28 }: { section: SettingsSection; size?: number }) {
  const Icon = ICONS[section];
  return (
    <span className="grid shrink-0 place-items-center rounded-[10px]" style={{ width: size, height: size, background: `var(--rs-${section}-tint)` }}>
      <Icon size={Math.round(size * 0.57)} aria-hidden style={{ color: `var(--rs-${section})` }} />
    </span>
  );
}
