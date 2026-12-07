import type { MediaShare } from "./types";

/** How long a new share link lasts, in minutes (null = it does not expire). */
export const SHARE_EXPIRIES: { value: string; minutes: number | null }[] = [
  { value: "never", minutes: null },
  { value: "day", minutes: 1440 },
  { value: "week", minutes: 10_080 },
  { value: "month", minutes: 43_200 },
];

export const expiryMinutes = (value: string): number | null => SHARE_EXPIRIES.find((e) => e.value === value)?.minutes ?? null;

/** The address a file's share link opens on `base` (the public address of the server). */
export const shareUrl = (base: string, share: Pick<MediaShare, "key">): string => `${base.trim().replace(/\/+$/, "")}/s/${encodeURIComponent(share.key)}`;

/** What to tell the person about a link's life: no expiry, when it ends, or that it already has. */
export function shareStatus(share: Pick<MediaShare, "expiresAt">, now: number): { kind: "never" } | { kind: "until"; at: string } | { kind: "expired" } {
  if (!share.expiresAt) return { kind: "never" };
  const end = Date.parse(share.expiresAt);
  if (!Number.isFinite(end)) return { kind: "never" };
  return end <= now ? { kind: "expired" } : { kind: "until", at: share.expiresAt };
}
