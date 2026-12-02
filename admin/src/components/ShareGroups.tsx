import { Checkbox, CheckboxGroup, Chip } from "@heroui/react";
import { fmt, t } from "../i18n/es";
import type { Group } from "../types";

interface Props {
  /** The groups the person may share with (their own, or all of them for an administrator). */
  groups: readonly Group[];
  value: string[];
  onChange: (ids: string[]) => void;
  /** Members of a shared item can see who it is shared with, but not change it. */
  readOnlyOwner?: string;
}

/** "Compartir con grupos": ticks groups; read-only (with the reason) when the viewer is not the owner. */
export function ShareGroups({ groups, value, onChange, readOnlyOwner }: Props) {
  if (readOnlyOwner) {
    const names = groups.filter((g) => value.includes(g.id)).map((g) => g.name);
    return (
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">{t.share.title}</span>
        <div className="flex flex-wrap gap-1.5">
          {names.length > 0 ? names.map((n) => <Chip key={n} size="sm">{n}</Chip>) : <span className="text-xs text-[var(--muted)]">{t.share.notShared}</span>}
        </div>
        <p className="text-xs text-[var(--muted)]">{fmt(t.share.helpMember, { owner: readOnlyOwner })}</p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium">{t.share.title}</span>
      {groups.length === 0 ? (
        <p className="text-sm text-[var(--muted)]">{t.share.none}</p>
      ) : (
        <CheckboxGroup value={value} onChange={onChange} aria-label={t.share.title}>
          {groups.map((g) => (
            <Checkbox key={g.id} value={g.id}>
              <Checkbox.Content>
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="truncate text-sm font-medium">{g.name}</span>
                  <span className="text-xs text-[var(--muted)]">{fmt(t.groups.members, { n: g.memberIds.length })}</span>
                </span>
              </Checkbox.Content>
            </Checkbox>
          ))}
        </CheckboxGroup>
      )}
      <p className="text-xs text-[var(--muted)]">{t.share.help}</p>
    </div>
  );
}
