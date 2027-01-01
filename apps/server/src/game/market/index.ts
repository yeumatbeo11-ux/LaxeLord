import type { ServerContext } from "../../core/context.js";
import { readRequest } from "../../core/wire.js";
import { marketOf } from "./service.js";
import { MARKET } from "./wire.js";

export { marketOf, MarketService } from "./service.js";

export function register(ctx: ServerContext): void {
  const market = marketOf(ctx);
  ctx.onEnterWorld((s) => market.enter(s));
  ctx.onLeaveWorld((s) => market.leave(s));
  ctx.onMayDeleteCharacter((charId) => market.forget(charId));
  ctx.onTick(() => market.tick());

  ctx.on(MARKET, async (s, _r, f) => {
    const q = readRequest(f);
    if (q && s.char) await market.request(s, q);
  });
}
