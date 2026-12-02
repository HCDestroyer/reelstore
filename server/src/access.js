/**
 * Who may do what. Every resource (media, playlist, screen token, category) has an owner; media and playlists can also be
 * shared with groups of users. Administrators see and manage everything.
 */

/** @returns {{ id: string, user: object, isAdmin: boolean, groupIds: Set<string> }} */
export function makeActor(db, user) {
  return {
    id: user.id,
    user,
    isAdmin: user.role === "admin",
    groupIds: new Set(db.groups.filter((g) => g.memberIds.includes(user.id)).map((g) => g.id)),
  };
}

/** Owner, a member of a group it is shared with, or an administrator. */
export const canSee = (actor, resource) =>
  actor.isAdmin || resource.ownerId === actor.id || (resource.groupIds ?? []).some((g) => actor.groupIds.has(g));

/** Only the owner (or an administrator) may delete a resource or change who it is shared with. */
export const canManage = (actor, resource) => actor.isAdmin || resource.ownerId === actor.id;

/** A media file can be played by whoever sees it, and by whoever sees a playlist that contains it. */
export const canViewMedia = (db, actor, media) =>
  canSee(actor, media) || db.carousels.some((c) => canSee(actor, c) && c.items.some((i) => i.mediaId === media.id));

/** Same as media: whoever sees the stream, or a playlist that contains it. */
export const canViewStream = (db, actor, stream) =>
  canSee(actor, stream) || db.carousels.some((c) => canSee(actor, c) && c.items.some((i) => i.streamId === stream.id));

/** Groups the actor may share with: the ones it belongs to (all of them for an administrator). */
export const shareableGroupIds = (db, actor) => new Set(actor.isAdmin ? db.groups.map((g) => g.id) : [...actor.groupIds]);
