import { decodeItemUpdate, ItemMessage } from "@laxelore/protocol/item-codec.js";
import type { ServerContext } from "../../core/context.js";
import { combatOf } from "../combat/service.js";
import { Box } from "../npc/bag.js";
import { clearAnvil, enhance, layDown, takeBack } from "./enhance.js";
import { gatherersOf } from "./gather.js";
import { craft, learn } from "./service.js";
import { ANVIL, CANCEL_GATHER, CraftMessage, ENHANCE_LAID, oddsFrame } from "./wire.js";

export { seedCraft } from "./seed.js";

const MOVE = 2;

export function register(ctx: ServerContext): void {
  const gatherers = gatherersOf(ctx);

  ctx.onEnterWorld((s) => s.send(oddsFrame()));
  ctx.onLeaveWorld((s) => gatherers.leave(s));
  ctx.onLeaveWorld(clearAnvil);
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

  ctx.on(ItemMessage.updateItem, async (s, r) => {
    const { op, from, to } = decodeItemUpdate(r);
    if (!s.char || op !== MOVE) return false;
    if (from.container === Box.bag && to.container === ANVIL && to.slot < 2) s.sendAll(await layDown(ctx, s, from.slot, to.slot));
    else if (from.container === ANVIL && to.container === Box.bag && from.slot < 2) s.sendAll(await takeBack(ctx, s));
    else return false;
    return true;
  });

  ctx.on(CraftMessage.enhance, async (s, r) => {
    if (!s.char || r.u32(16) !== ENHANCE_LAID) return false;
    s.sendAll(await enhance(ctx, s));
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
