import type { GameSession } from "./session.js";

export interface Limit {
  /** Uses in one go; after that one more every `everyMs`. */
  burst: number;
  everyMs: number;
}

/** False once the session has used up `limit`; `key` names the count, which is each connection's own. */
export function withinLimit(s: GameSession, key: string, { burst, everyMs }: Limit, now = performance.now()): boolean {
  const used = s.state(key, () => ({ until: 0 }));
  const until = Math.max(now, used.until) + everyMs;
  if (until - now > burst * everyMs) return false;
  used.until = until;
  return true;
}
