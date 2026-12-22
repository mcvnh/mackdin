/** Clearing out what a user stored, before their account is deleted. */
import { circuitImageKey } from "./circuitShares";
import type { DB } from "./circuits";
import { imageKey, type Bucket } from "./shares";

/** The most keys R2 deletes in one call. */
const R2_DELETE_MAX = 1000;

/**
 * Deletes a user's circuits, and the preview pictures of their circuits and share links. Pictures go
 * first: the rows are the only record of which ones exist, so if R2 fails, trying again still finds them.
 * The share rows themselves go with the account (foreign key).
 */
export async function deleteUserData(userId: string, db: DB, images?: Bucket): Promise<void> {
  if (images) {
    const circuits = await db.prepare(`select id from circuits where user_id = ? and image = 1`).bind(userId).all<{ id: string }>();
    const shares = await db.prepare(`select id from shares where user_id = ? and image = 1`).bind(userId).all<{ id: string }>();
    const keys = [...circuits.results.map((r) => circuitImageKey(r.id)), ...shares.results.map((r) => imageKey(r.id))];
    for (let i = 0; i < keys.length; i += R2_DELETE_MAX) await images.delete(keys.slice(i, i + R2_DELETE_MAX));
  }
  // the circuits table also cascades on delete; this makes sure nothing is left even if
  // foreign keys were ever switched off
  await db.prepare(`delete from circuits where user_id = ?`).bind(userId).run();
}
