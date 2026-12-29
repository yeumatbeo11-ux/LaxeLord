import { eq, sql } from "drizzle-orm";
import { ClientMessage } from "@laxelore/protocol/ids.js";
import type { ServerContext } from "./context.js";
import { accounts } from "./schema.js";
import { PER_ACCOUNT, PER_IP, countFailure, lockedOut } from "./login-throttle.js";
import { hashPassword, verifyPassword } from "./password.js";
import { gameServerConnect, loginResult, worldList, type WorldInfo } from "./wire.js";

export const LoginError = { account: 1, password: 2, connected: 3, blocked: 4, tooMany: 5, failed: 100 } as const;

const WORLD_ID = 1;

/** Runs a password check under the lock for wrong guesses; `check` resolves to a LoginError, or 0 when the password is right. */
export async function throttled(remote: string, accountId: number | undefined, check: () => Promise<number>): Promise<number> {
  const ip = `ip ${remote}`;
  const account = accountId !== undefined && `account ${accountId}`;
  if (lockedOut(ip) || (account && lockedOut(account))) return LoginError.tooMany;
  const forgive = [countFailure(ip, PER_IP), ...(account ? [countFailure(account, PER_ACCOUNT)] : [])];
  const error = await check();
  if (!error) for (const undo of forgive) undo();
  return error;
}

export function registerLogin(ctx: ServerContext): void {
  const world = (): WorldInfo => ({
    worldId: WORLD_ID,
    name: ctx.config.worldName,
    channelName: ctx.config.channelName,
    users: ctx.online.size,
    maxUsers: ctx.config.maxUsers,
    ip: ctx.config.publicHost,
    port: ctx.config.port,
  });

  ctx.onLogin(ClientMessage.LogIn, async (s, r) => {
    const name = r.text(4, 16).trim();
    const password = r.text(20, 16);
    let [acc] = await ctx.db
      .select()
      .from(accounts)
      .where(sql`lower(${accounts.name}) = lower(${name})`)
      .limit(1);
    const error = await throttled(s.conn.remote, acc?.id, async () => {
      if (!acc && process.env.AUTO_REGISTER === "1" && name && password) {
        [acc] = await ctx.db.insert(accounts).values({ name, passwordHash: await hashPassword(password) }).returning();
      }
      if (!acc) return LoginError.account;
      return (await verifyPassword(password, acc.passwordHash)) ? 0 : LoginError.password;
    });
    if (error || !acc) return s.send(loginResult(error, 0));
    if (acc.blocked) return s.send(loginResult(LoginError.blocked, 0));
    if (ctx.seats.fullFor(acc.id, ctx.config.maxUsers)) return s.send(loginResult(LoginError.failed, 0));
    await ctx.db.update(accounts).set({ lastLoginAt: new Date() }).where(eq(accounts.id, acc.id));
    s.accountId = acc.id;
    s.account = acc.name;
    s.token = ctx.tokens.issue({ accountId: acc.id, account: acc.name });
    s.send(loginResult(0, s.token));
  });

  ctx.onLogin(ClientMessage.WorldList, (s) => {
    s.send(worldList(s.token ? 0 : 1, world(), ctx.enc));
  });

  ctx.onLogin(ClientMessage.SelectWorld, (s) => {
    if (s.token) s.send(gameServerConnect(ctx.config.publicHost, ctx.config.port, ctx.enc));
  });
}
