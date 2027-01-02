/** Where a board outside an account was made or kept. Shared by the app and the Worker. */
export const PLACES = ["guest", "browser", "drive"] as const;
/** guest: made signed out. browser and drive: kept there by someone signed in (drive: by anyone). */
export type Place = (typeof PLACES)[number];
/** The most boards one request can count. */
export const MAX_COUNT = 500;
