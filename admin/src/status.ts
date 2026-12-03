import type { ServerStatus } from "./types";

export interface SetupStep {
  id: "media" | "playlist" | "screen";
  done: boolean;
  /** Where to go to do it. */
  hash: string;
}

/** The first-steps checklist: upload something, make a playlist, connect a screen. */
export function setupSteps(status: Pick<ServerStatus, "media" | "carousels" | "tokens" | "players">): SetupStep[] {
  return [
    { id: "media", done: status.media.count > 0, hash: "#/media" },
    { id: "playlist", done: status.carousels.total > 0, hash: "#/carousels" },
    { id: "screen", done: status.players.length > 0 || status.tokens > 0, hash: "#/screens" },
  ];
}

/** The checklist is shown until every step is done. */
export const setupComplete = (steps: readonly SetupStep[]): boolean => steps.every((s) => s.done);

/** The step to highlight: the first one still to do. */
export const nextStep = (steps: readonly SetupStep[]): SetupStep | undefined => steps.find((s) => !s.done);
