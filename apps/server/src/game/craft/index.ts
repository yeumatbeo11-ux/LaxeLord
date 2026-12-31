import type { ServerContext } from "../../core/context.js";
import { combatOf } from "../combat/service.js";
import { gatherersOf } from "./gather.js";
import { craft, learn } from "./service.js";
import { CANCEL_GATHER, CraftMessage, oddsFrame } from "./wire.js";

export { seedCraft } from "./seed.js";

export function register(ctx: ServerContext): void {
  const gatherers = gatherersOf(ctx);

  ctx.onEnterWorld((s) => s.send(oddsFrame()));
  ctx.onLeaveWorld((s) => gatherers.leave(s));
  ctx.onTick((_dt, now) => gatherers.tick(now));
  combatOf(ctx).onAct.push((s) => gatherers.stop(s));

  ctx.on(CraftMessage.learn, async (s, r) => {
    if (!s.char) return false;
    s.sendAll(await learn(ctx, s, r));
    return true;
  });

  ctx.on(CraftMessage.craft, async (s, r) => {
    if (!s.char) return false;
    s.sendAll(await craft(ctx, s, r));
    return true;
  });

  ctx.on(CraftMessage.collect, async (s, r) => {
    if (!s.char) return false;
    await gatherers.begin(s, r.u32(24));
    return true;
  });

  ctx.on(CraftMessage.castCancel, (s, r) => {
    if (r.u32(16) !== CANCEL_GATHER) return false;
    gatherers.stop(s);
    return true;
  });
}
