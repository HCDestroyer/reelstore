import type { ReactNode } from "react";
import { Button, Skeleton } from "@heroui/react";
import { fmt, t } from "../i18n/es";
import { RsAlert } from "./rs/RsAlert";

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start gap-3">
      {/* The title keeps at least 14 rem: when the buttons do not fit beside it they wrap below instead of squeezing it. */}
      <div className="min-w-[min(100%,14rem)] flex-1">
        <h1 className="text-2xl font-bold tracking-tight [overflow-wrap:anywhere]">{title}</h1>
        <p className="text-sm text-[var(--muted)] [overflow-wrap:anywhere]">{subtitle}</p>
      </div>
      {actions}
    </div>
  );
}

/** Placeholder cards while a list loads: the page keeps its shape instead of flashing a spinner. */
export function Loading({ rows = 4 }: { rows?: number }) {
  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2" role="status" aria-label={t.common.loading}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex flex-col gap-3 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <Skeleton className="h-5 w-1/3 rounded-lg" />
          <Skeleton className="h-4 w-2/3 rounded-lg" />
          <Skeleton className="h-9 w-full rounded-xl" />
        </div>
      ))}
    </div>
  );
}

export function LoadError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <RsAlert
      kind="danger"
      title={fmt(t.common.loadFailed, { detail: error.message })}
      action={
        <Button size="sm" variant="secondary" onPress={onRetry}>
          {t.common.retry}
        </Button>
      }
    />
  );
}
