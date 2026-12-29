import { randomInt } from "node:crypto";

export interface TokenOwner {
  accountId: number;
  account: string;
}

const TTL_MS = 10 * 60_000;

export class Tokens {
  private readonly byToken = new Map<number, TokenOwner & { expires: number }>();

  issue(owner: TokenOwner): number {
    this.sweep();
    let token = 0;
    while (token === 0 || this.byToken.has(token)) token = randomInt(1, 2 ** 32 - 1);
    this.byToken.set(token, { ...owner, expires: Date.now() + TTL_MS });
    return token;
  }

  get(token: number): TokenOwner | undefined {
    const t = this.byToken.get(token);
    if (!t || t.expires < Date.now()) return undefined;
    return { accountId: t.accountId, account: t.account };
  }

  renew(token: number): void {
    const t = this.byToken.get(token);
    if (t) t.expires = Date.now() + TTL_MS;
  }

  revoke(token: number): void {
    this.byToken.delete(token);
  }

  private sweep(): void {
    const now = Date.now();
    for (const [k, v] of this.byToken) if (v.expires < now) this.byToken.delete(k);
  }
}
