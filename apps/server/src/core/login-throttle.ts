const FORGET_MS = 10 * 60_000;
const FIRST_LOCK_MS = 5_000;

interface Limit {
  /** The failure that starts the first lock; each one after it doubles the wait, up to `maxLockMs`. */
  failures: number;
  maxLockMs: number;
}

/** Short on purpose: anyone who knows an account name can cause this lock. */
export const PER_ACCOUNT: Limit = { failures: 5, maxLockMs: 30_000 };
/** Higher, since players behind one router or proxy share an address. */
export const PER_IP: Limit = { failures: 20, maxLockMs: 60_000 };

interface Failures {
  count: number;
  until: number;
  last: number;
}

const recent = new Map<string, Failures>();

export const lockedOut = (key: string, now = Date.now()): boolean => (recent.get(key)?.until ?? 0) > now;

/**
 * Counts a failure before the password is checked, so parallel guesses cannot all pass first.
 * Call the result when the login turns out to be good.
 */
export function countFailure(key: string, limit: Limit, now = Date.now()): () => void {
  for (const [k, f] of recent) if (now - f.last > FORGET_MS) recent.delete(k);
  const before = recent.get(key);
  const count = (before?.count ?? 0) + 1;
  const over = count - limit.failures;
  const mine = { count, last: now, until: over < 0 ? 0 : now + Math.min(limit.maxLockMs, FIRST_LOCK_MS * 2 ** over) };
  recent.set(key, mine);
  return () => {
    const f = recent.get(key);
    if (!f) return;
    f.count--;
    // A later attempt keeps the lock it started.
    if (f === mine) Object.assign(f, { until: 0, last: before?.last ?? 0 });
  };
}
