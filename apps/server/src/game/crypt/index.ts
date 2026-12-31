import type { ServerContext } from "../../core/context.js";
import { readRequest } from "../../core/wire.js";
import { combatOf } from "../combat/index.js";
import { cryptOf } from "./service.js";
import { CryptMessage } from "./wire.js";

export { cryptOf } from "./service.js";

export function register(ctx: ServerContext): void {
  const crypt = cryptOf(ctx);
  combatOf(ctx).riseAt = (s) => crypt.riseAt(s);
  ctx.onLeaveWorld((s) => crypt.leave(s));
  ctx.onTick((_dt, now) => crypt.tick(now));

  ctx.on(CryptMessage.crypt, async (s, _r, f) => {
    const q = readRequest(f);
    if (q && s.char) await crypt.request(s, q);
  });
  ctx.on(CryptMessage.loot, (s, _r, f) => {
    const q = readRequest(f);
    if (q && s.char) crypt.lootRequest(s, q);
  });
}
