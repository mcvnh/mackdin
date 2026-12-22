/**
 * Accounts that the account limits (src/io/limits.ts) don't apply to, named by email in the
 * UNLIMITED_EMAILS secret (separated by commas, spaces or new lines).
 *
 * Only an email the sign-in provider has verified counts: anyone can type someone else's address.
 */
import type { AccountLimits } from "./circuits";

/** `body` is what the database can hold: D1 refuses rows over 2 MB. */
export const UNLIMITED: AccountLimits = { circuits: Infinity, parts: Infinity, components: Infinity, shares: Infinity, bytes: Infinity, body: 1800 * 1024 };

export function isUnlimited(user: { email: string; emailVerified: boolean }, list: string | undefined): boolean {
  if (!list || !user.emailVerified) return false;
  const email = user.email.trim().toLowerCase();
  return email !== "" && list.toLowerCase().split(/[\s,;]+/).includes(email);
}
