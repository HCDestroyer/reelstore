import type { Team, TeamDraft, TeamPlayer } from "./types";

export const emptyTeam = (): TeamDraft => ({ name: "", short: "", color: "#5b4bf0", color2: "#ffffff", logoMediaId: null, players: [], groupIds: [] });

export const toTeamDraft = (t: Team): TeamDraft => ({
  name: t.name,
  short: t.short,
  color: t.color,
  color2: t.color2,
  logoMediaId: t.logoMediaId,
  players: t.players.map((p) => ({ id: p.id, number: p.number, name: p.name, position: p.position, photoMediaId: p.photoMediaId })),
  groupIds: t.groupIds,
});

/**
 * A pasted list, one player per line: "9 Ana Ruiz, Delantera", "10. Bea Soto", "7 - Cris Paz (Medio)". The number comes first, then the name, then
 * an optional position after a comma or in brackets. Lines that do not start with a number are ignored; the count of those that did not make it is returned.
 */
export function parsePlayerList(text: string): { players: TeamPlayer[]; skipped: number } {
  const players: TeamPlayer[] = [];
  let skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^#?(\d{1,3})\s*[.)\-–:]?\s+(.+)$/.exec(line);
    if (!m) { skipped += 1; continue; }
    let name = m[2]!.trim();
    let position = "";
    const bracket = /^(.*?)\s*[([]([^)\]]{1,20})[)\]]\s*$/.exec(name);
    if (bracket) { name = bracket[1]!.trim(); position = bracket[2]!.trim(); }
    else {
      const comma = name.indexOf(",");
      if (comma >= 0) { position = name.slice(comma + 1).trim().slice(0, 20); name = name.slice(0, comma).trim(); }
    }
    if (!name) { skipped += 1; continue; }
    players.push({ number: Number(m[1]), name: name.slice(0, 80), position, photoMediaId: null });
  }
  return { players, skipped };
}

/** The players in shirt-number order (the list is kept as typed; this is for showing). */
export const byNumber = <T extends { number: number }>(players: readonly T[]): T[] => [...players].sort((a, b) => a.number - b.number);
