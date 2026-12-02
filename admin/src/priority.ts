import type { PriorityInterrupt, PriorityMode, StreamPriority } from "./types";

export const DEFAULT_PRIORITY: StreamPriority = { enabled: false, mode: "live", interrupt: "now", rank: 5, target: "all", tokenIds: [] };
export const RANKS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

export const PRIORITY_MODES: readonly PriorityMode[] = ["live", "always"];
export const PRIORITY_INTERRUPTS: readonly PriorityInterrupt[] = ["now", "after-item"];

/** What to send: a target of "all" carries no tokens, and a "tokens" target without any would reach nobody. */
export function priorityDraft(p: StreamPriority): StreamPriority {
  return { ...p, tokenIds: p.target === "tokens" ? [...new Set(p.tokenIds)] : [] };
}

/** Why a priority cannot be saved as it is, or null. */
export function priorityProblem(p: StreamPriority): "no-tokens" | null {
  return p.enabled && p.target === "tokens" && p.tokenIds.length === 0 ? "no-tokens" : null;
}

/** What the list shows for a stream: nothing when it has no priority, else how it stands. */
export function priorityBadge(s: { priority: StreamPriority; priorityState: { live: boolean } | null }): "off" | "always" | "live" | "waiting" {
  if (!s.priority.enabled) return "off";
  if (s.priority.mode === "always") return "always";
  return s.priorityState?.live ? "live" : "waiting";
}
