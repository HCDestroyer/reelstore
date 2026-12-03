import type { ReactNode } from "react";
import { Button, Spinner } from "@heroui/react";
import { fmt, t } from "../i18n/es";
import { RsAlert } from "./rs/RsAlert";

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start gap-3">
      <div className="min-w-0 flex-1">
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        <p className="text-sm text-[var(--muted)]">{subtitle}</p>
      </div>
      {actions}
    </div>
  );
}

export function Loading() {
  return (
    <div className="grid place-items-center py-16" role="status" aria-label={t.common.loading}>
      <Spinner />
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
