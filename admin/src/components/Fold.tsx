import { useState, type ReactNode } from "react";
import { Disclosure } from "@heroui/react";

interface Props {
  title: ReactNode;
  /** One line under the title that says what is inside, so a closed fold is still readable. */
  summary?: ReactNode;
  /** Buttons at the right of the header (move, remove): outside the trigger, so pressing them does not open or close the fold. */
  actions?: ReactNode;
  defaultOpen?: boolean;
  /** Controlled: the parent decides which one is open (one at a time, for example). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
  className?: string;
  /** No card of its own: a row with a thin separator, for lists inside something that already is a card (no border inside a border). */
  flat?: boolean;
  /** Set as data attributes on the card (tests and anchors). */
  data?: Record<string, string>;
}

/** A card that opens and closes: a header that says what it is and what is inside, and a body. The way to keep a long editor readable. */
export function Fold({ title, summary, actions, defaultOpen = false, open, onOpenChange, children, className = "", flat = false, data }: Props) {
  const [inner, setInner] = useState(defaultOpen);
  const expanded = open ?? inner;
  const attrs = Object.fromEntries(Object.entries(data ?? {}).map(([k, v]) => [`data-${k}`, v]));
  return (
    <Disclosure
      isExpanded={expanded}
      onExpandedChange={(value) => {
        setInner(value);
        onOpenChange?.(value);
      }}
      className={`${flat ? `border-b border-[var(--border)] last:border-b-0 ${expanded ? "bg-[var(--surface-secondary)] rounded-xl border-b-transparent" : ""}` : `rounded-2xl border bg-[var(--surface)] ${expanded ? "border-[var(--accent)]" : "border-[var(--border)]"}`} ${className}`}
      {...attrs}
    >
      <div className="flex items-center gap-1.5 p-1.5">
        <Disclosure.Heading className="min-w-0 flex-1">
          <Disclosure.Trigger className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 text-left">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{title}</span>
              {summary ? <span className="block truncate text-xs text-[var(--muted)]">{summary}</span> : null}
            </span>
            <Disclosure.Indicator />
          </Disclosure.Trigger>
        </Disclosure.Heading>
        {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
      </div>
      <Disclosure.Content>
        <Disclosure.Body className={`flex flex-col gap-4 p-3 sm:p-4 ${flat ? "" : "border-t border-[var(--border)]"}`}>{children}</Disclosure.Body>
      </Disclosure.Content>
    </Disclosure>
  );
}
