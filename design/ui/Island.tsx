import type { HTMLAttributes } from "react";

/** A floating surface detached from the content: the navigation and the save bar. Colours and shadow come from the tokens. */
export function Island({ className = "", ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...rest}
      className={`rounded-[28px] border border-[var(--border)] bg-[var(--rs-island-glass)] shadow-[var(--rs-island-shadow)] backdrop-blur-md ${className}`}
    />
  );
}
