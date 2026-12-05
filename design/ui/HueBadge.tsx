import type { ComponentType } from "react";

/** Hues of the design system: one per area, each with an icon colour and a soft background (`--rs-<hue>` and `--rs-<hue>-tint`). */
export type Hue = "estado" | "conexion" | "contenido" | "reproduccion" | "dispositivo" | "seguridad" | "emision";

/** An icon in a rounded chip tinted with one of the hues. Used by the settings navigation and the admin sidebar. */
export function HueBadge({ hue, icon: Icon, size = 28 }: { hue: Hue; icon: ComponentType<{ size?: number; "aria-hidden"?: boolean; style?: React.CSSProperties }>; size?: number }) {
  return (
    <span className="grid shrink-0 place-items-center rounded-[10px]" style={{ width: size, height: size, background: `var(--rs-${hue}-tint)` }}>
      <Icon size={Math.round(size * 0.57)} aria-hidden style={{ color: `var(--rs-${hue})` }} />
    </span>
  );
}
