import type { ReactNode } from "react";
import { CheckCircle2, CircleAlert, Info, TriangleAlert } from "lucide-react";

export type AlertKind = "info" | "success" | "warning" | "danger";

const ICONS = { info: Info, success: CheckCircle2, warning: TriangleAlert, danger: CircleAlert } as const;

/**
 * Notice with a vivid look: soft gradient, hairline edge and a solid badge with a glow. The corner that points at the
 * source of the message is tighter. Danger and warning are announced at once (role="alert").
 */
export function RsAlert({ kind, title, children, action, className = "" }: { kind: AlertKind; title: string; children?: ReactNode; action?: ReactNode; className?: string }) {
  const Icon = ICONS[kind];
  return (
    <div
      role={kind === "danger" || kind === "warning" ? "alert" : "status"}
      className={`flex items-center gap-3.5 rounded-[22px_22px_22px_8px] border p-3.5 ${className}`}
      style={{ background: `var(--rs-${kind}-gradient)`, borderColor: `var(--rs-${kind}-edge)` }}
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-[14px]" style={{ background: `var(--rs-${kind}-solid)`, boxShadow: `0 8px 18px var(--rs-${kind}-glow)` }}>
        <Icon size={22} aria-hidden style={{ color: kind === "warning" ? "var(--rs-on-warning)" : "var(--rs-on-solid)" }} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-bold">{title}</span>
        {children ? <span className="min-w-0 break-words text-[13px] leading-snug opacity-80">{children}</span> : null}
      </div>
      {action}
    </div>
  );
}
