/**
 * What an account can keep on our server (Cloudflare D1, free plan). Shared by the Worker, which
 * enforces it, and the app, which explains it. Anything bigger goes to the user's Google Drive.
 */
export const LIMITS = {
  /** saved boards per account */
  circuits: 3,
  /** parts on a board saved to the account */
  parts: 20,
  /** components in My components kept in the account */
  components: 20,
  /** share links per account */
  shares: 10,
  /** largest board, component or share, as stored JSON */
  bytes: 32 * 1024,
  /** largest preview image of a share link (kept in R2, not D1) */
  imageBytes: 300 * 1024,
  /** longest description of a share link */
  description: 300,
  /** longest feature request title and description */
  requestTitle: 120,
  requestBody: 2000,
  /** open (not yet planned, done or declined) feature requests one account can have at a time */
  openRequests: 1,
  /** feature requests one account can make in a day, so deleting and posting again doesn't get round the above */
  requestsPerDay: 5,
} as const;

/** Why the server refused a save; the app offers Google Drive for these. */
export type LimitCode = "circuits" | "parts" | "components" | "shares" | "bytes";

export const limitMessage = (code: LimitCode): string =>
  ({
    circuits: `Your account can keep ${LIMITS.circuits} boards.`,
    parts: `Boards saved to your account can have up to ${LIMITS.parts} parts.`,
    components: `Your account can keep ${LIMITS.components} components.`,
    shares: `You can have up to ${LIMITS.shares} share links. Delete an old one to make room.`,
    bytes: `That's over ${LIMITS.bytes / 1024} KB, the most your account keeps for one item.`,
  })[code];
