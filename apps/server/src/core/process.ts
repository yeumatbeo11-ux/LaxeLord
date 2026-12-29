import { ClientMessage } from "@laxelore/protocol/ids.js";
import { ProcessRequest } from "@laxelore/protocol/wire.js";
import type { ServerContext } from "./context.js";
import type { GameSession } from "./session.js";
import { leaveWorld } from "./enter.js";

export function registerProcess(ctx: ServerContext): void {
  ctx.on(ClientMessage.Ping, (s, _r, f) => s.send({ id: f.id, body: f.body }), ["auth", "select", "loading", "world"]);

  ctx.on(
    ClientMessage.ProcessRequest,
    async (s, r) => {
      const request = r.u32(20);
      if (request === ProcessRequest.quitGame) {
        // Only here: a kicked session shares its token with the one that replaced it.
        ctx.tokens.revoke(s.token);
        await leaveWorld(ctx, s, "closed");
        // Gone before the connection closes, so that no place is held for it.
        if (ctx.online.get(s.accountId) === s) ctx.online.delete(s.accountId);
        s.conn.close(1000, "quit");
        return true;
      }
      if (request === ProcessRequest.returnToCharacterSelect) {
        await leaveWorld(ctx, s, "select");
        s.char = undefined;
        return true;
      }
      return false;
    },
    ["select", "loading", "world"],
  );
}

export async function gameClosed(ctx: ServerContext, s: GameSession): Promise<void> {
  await leaveWorld(ctx, s, "closed");
  if (ctx.online.get(s.accountId) !== s) return;
  ctx.online.delete(s.accountId);
  ctx.seats.hold(s.accountId);
}
