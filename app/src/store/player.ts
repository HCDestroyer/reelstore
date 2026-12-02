import { create } from "zustand";
import type { Manifest, SyncStatus } from "../core/types";

interface PlayerState {
  /** Last manifest the device has accepted (from the server, or from disk when started offline). */
  manifest: Manifest | null;
  /** sha256 of every media file stored and verified on this device. */
  ready: ReadonlySet<string>;
  status: SyncStatus;
  /** Whether the WebSocket is connected right now. */
  live: boolean;
  progress: { done: number; total: number } | null;
  lastSyncAt: number | null;
  error: string | null;
  /** A priority stream that failed to start or stalled is left out until this time (ms since epoch). */
  priorityBlockedUntil: number;
  set: (patch: Partial<Omit<PlayerState, "set">>) => void;
}

export const usePlayer = create<PlayerState>()((set) => ({
  manifest: null,
  ready: new Set(),
  status: "idle",
  live: false,
  progress: null,
  lastSyncAt: null,
  error: null,
  priorityBlockedUntil: 0,
  set: (patch) => set(patch),
}));
