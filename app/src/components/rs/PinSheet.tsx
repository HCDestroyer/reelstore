import type { ReactNode } from "react";
import { Island } from "./Island";

/**
 * The frame of every PIN dialog. Tall screens stack header, pad, notice and buttons; short ones (a tablet held sideways)
 * keep the pad on the right so nothing falls below the edge.
 */
export function PinSheet({ label, header, pad, notice, actions }: { label: string; header: ReactNode; pad: ReactNode; notice?: ReactNode; actions: ReactNode }) {
  return (
    <main className="fixed inset-0 z-40 grid place-items-end overflow-y-auto bg-black/55 px-4 pt-safe pb-safe sm:place-items-center short:place-items-center" aria-modal="true" role="dialog" aria-label={label}>
      <Island className="mb-9 flex w-full max-w-sm flex-col items-center gap-4 rounded-[32px] bg-[var(--surface)] p-6 sm:mb-0 short:mb-0 short:grid short:max-w-2xl short:grid-cols-[minmax(0,1fr)_auto] short:items-start short:gap-x-8 short:gap-y-3 short:p-5">
        <div className="flex flex-col items-center gap-3 short:col-start-1 short:row-start-1 short:items-start">{header}</div>
        <div className="short:col-start-2 short:row-span-3 short:row-start-1">{pad}</div>
        <div className="flex min-h-[52px] w-full items-center justify-center short:col-start-1 short:row-start-2 short:justify-start">{notice}</div>
        <div className="flex w-full gap-2 short:col-start-1 short:row-start-3">{actions}</div>
      </Island>
    </main>
  );
}
