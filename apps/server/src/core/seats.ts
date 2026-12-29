/** How long an account whose connection was lost keeps its place on a full server. */
const HOLD_MS = 2 * 60_000;

export class Seats {
  private readonly online: ReadonlyMap<number, unknown>;
  private readonly held = new Map<number, number>();

  constructor(online: ReadonlyMap<number, unknown>) {
    this.online = online;
  }

  hold(accountId: number, now = Date.now()): void {
    this.held.set(accountId, now + HOLD_MS);
  }

  /** For an account that is back: its place is the one it has by being online. */
  release(accountId: number): void {
    this.held.delete(accountId);
  }

  /** No place left for this account; one that is online or was cut off a moment ago always has its own. */
  fullFor(accountId: number, max: number, now = Date.now()): boolean {
    for (const [id, until] of this.held) if (until <= now) this.held.delete(id);
    return !this.online.has(accountId) && !this.held.has(accountId) && this.online.size + this.held.size >= max;
  }
}
