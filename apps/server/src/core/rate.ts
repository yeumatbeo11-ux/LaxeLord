import type { GameSession } from "./session.js";

export interface Limit {
  /** Uses in one go; after that one more every `everyMs`. */
  burst: number;
  everyMs: number;
}

/** When each count is back to nothing, by its name and account. */
export const limitsUsed = new Map<string, number>();

/** False once the account has used up `limit`; `key` names the count. Logging in again or changing the character does not reset it. */
export function withinLimit(s: GameSession, key: string, { burst, everyMs }: Limit, now = performance.now()): boolean {
  const id = `${key} ${s.accountId}`;
  const used = limitsUsed.get(id);
  // Only what still counts is kept, so it holds no more than the accounts of the last minutes.
  if (used === undefined) for (const [k, end] of limitsUsed) if (end <= now) limitsUsed.delete(k);
  const until = Math.max(now, used ?? 0) + everyMs;
  if (until - now > burst * everyMs) return false;
  limitsUsed.set(id, until);
  return true;
}
