import { check } from "./overlay-model.js";

/**
 * A team of the library (design/animations-plan.md, "Equipos"): a name, a short name, two colours, a crest and a list of players. Scoreboards and
 * line-ups are filled in by choosing a team instead of typing. Owned and shared like every other resource (access.js).
 */
const { fail, nameOf, color, idOf, integer } = check;
export const MAX_PLAYERS = 40;
const POSITIONS = 20;

function mediaOf(value, ctx, label) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || !ctx.mediaTypes.has(value)) fail(`${label} does not match any picture you can use`);
  if (ctx.mediaTypes.get(value) !== "image") fail(`${label} must be a picture`);
  return value;
}

function parsePlayer(raw, seen, ctx, label) {
  if (typeof raw !== "object" || raw === null) fail(`${label} must be an object`);
  const position = typeof raw.position === "string" ? raw.position.trim() : "";
  if (position.length > POSITIONS) fail(`${label}.position is too long (at most ${POSITIONS} characters)`);
  return {
    id: idOf(raw.id, `${label}.id`, seen),
    number: integer(raw.number, `${label}.number`, 0, 999),
    name: nameOf(raw.name, `${label}.name`),
    position,
    photoMediaId: mediaOf(raw.photoMediaId, ctx, `${label}.photoMediaId`),
  };
}

/** Validates a team body. `ctx.mediaTypes` is what the editor may use (the pictures they can see plus the ones the team already had). */
export function parseTeam(body, ctx) {
  if (typeof body !== "object" || body === null) fail("body must be an object");
  const short = typeof body.short === "string" ? body.short.trim() : "";
  if (short.length > 6) fail("short must be at most 6 characters");
  const rawPlayers = body.players ?? [];
  if (!Array.isArray(rawPlayers) || rawPlayers.length > MAX_PLAYERS) fail(`players must be a list of at most ${MAX_PLAYERS}`);
  const seen = new Set();
  const name = nameOf(body.name, "name");
  return {
    name,
    short: (short || name.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 3)).toUpperCase(),
    color: color(body.color ?? "#5b4bf0", "color") ?? "#5b4bf0",
    color2: color(body.color2 ?? "#ffffff", "color2") ?? "#ffffff",
    logoMediaId: mediaOf(body.logoMediaId, ctx, "logoMediaId"),
    players: rawPlayers.map((p, i) => parsePlayer(p, seen, ctx, `players[${i}]`)),
  };
}
