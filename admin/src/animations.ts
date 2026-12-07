import { t } from "./i18n/es";
import type { Animation, AnimationCategory, AnimationParam, GalleryAnimation, Team } from "./types";

/** The value of every parameter of an animation for one use: what was filled in, or else the default. */
export function paramValues(params: readonly AnimationParam[], given: Record<string, string | number> | undefined): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = {};
  for (const p of params) out[p.id] = given && Object.hasOwn(given, p.id) ? given[p.id]! : p.default;
  return out;
}

/** What the output page's animation drawer takes: the design plus the parameters as `p.<id>` variables (see resolve() in server/src/overlays.js). */
export function drawable(
  animation: Pick<Animation, "elements" | "motions" | "rules" | "params" | "weight"> & { rev?: number; id?: string; vars?: Record<string, string | number>; clocks?: string[] },
  given?: Record<string, string | number>,
  /** The address of a library picture (an image parameter holds its media id); none = nothing to draw there. */
  imageUrl?: (mediaId: string) => string | null,
  teams: readonly Team[] = [],
) {
  const values = paramValues(animation.params, given);
  const params: Record<string, string | number> = {};
  const images: Record<string, string> = {};
  for (const p of animation.params) {
    const v = values[p.id];
    if (p.type === "team") {
      // Mirrors resolve() in server/src/overlays.js: the team of the library wins, else the typed name with the design's colour.
      const team = teams.find((t) => t.id === given?.[`${p.id}Team`]);
      const name = team ? team.name : String(v ?? "");
      params[`p.${p.id}`] = name;
      params[`p.${p.id}.short`] = team ? team.short : name.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 3).toUpperCase();
      params[`p.${p.id}.color`] = team ? team.color : (p.color ?? "#5b4bf0");
      params[`p.${p.id}.color2`] = team ? team.color2 : "#ffffff";
      for (let k = 0; k < 18; k++) {
        const player = team?.players?.[k];
        params[`p.${p.id}.n${k + 1}`] = player ? String(player.number) : "";
        params[`p.${p.id}.p${k + 1}`] = player ? player.name : "";
        params[`p.${p.id}.pos${k + 1}`] = player ? player.position : "";
      }
      const url = team?.logoMediaId && imageUrl ? imageUrl(team.logoMediaId) : null;
      if (url) images[`p.${p.id}.logo`] = url;
    } else if (p.type === "image") {
      const url = typeof v === "string" && imageUrl ? imageUrl(v) : null;
      if (url) images[`p.${p.id}`] = url;
    } else if (v !== null && v !== undefined) params[`p.${p.id}`] = v;
  }
  return { type: "animation" as const, animationId: animation.id ?? "preview", rev: animation.rev ?? 1, weight: animation.weight, elements: animation.elements, motions: animation.motions, rules: animation.rules, vars: animation.vars ?? {}, clocks: animation.clocks ?? [], images, params };
}

export type CategoryFilter = AnimationCategory | "all";

/** Which animations match a category and a search (accents and case ignored), in their own order. */
export function filterAnimations<T extends { name: string; description: string; category: AnimationCategory }>(list: readonly T[], category: CategoryFilter, query: string): T[] {
  const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const q = fold(query.trim());
  return list.filter((a) => (category === "all" || a.category === category) && (q === "" || fold(`${a.name} ${a.description}`).includes(q)));
}

/** The categories present in a list, with how many each has, in a fixed order. */
export function categoryCounts(list: readonly { category: AnimationCategory }[]): { category: AnimationCategory; count: number }[] {
  const order = Object.keys(t.animations.category) as AnimationCategory[];
  return order.map((category) => ({ category, count: list.filter((a) => a.category === category).length })).filter((c) => c.count > 0);
}

export const isGallery = (a: Animation | GalleryAnimation): a is GalleryAnimation => "galleryId" in a;
