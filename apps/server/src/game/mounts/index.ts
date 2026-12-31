import { ClientMessage } from "@laxelore/protocol/ids.js";
import type { ServerContext } from "../../core/context.js";
import type { CharacterRow } from "../../core/session.js";
import { combatOf } from "../combat/service.js";
import { raised } from "../combat/stats.js";
import { useItemReply } from "../combat/wire.js";
import { itemData } from "../items/data.js";
import { Box, Inventory } from "../items/inventory.js";
import { MOUNTS } from "./data.js";
import { mountsOf } from "./service.js";
import { MountMessage, PAYLOAD, TAME_HELLO, mountsFrame } from "./wire.js";

export { MOUNTS } from "./data.js";
export { mountsOf } from "./service.js";

const NOT_IN_BAG = 101;

/** After combat, whose stats this adds the speed to, and before items, which refuses to use what its table calls no usable item. */
export function register(ctx: ServerContext): void {
  const mounts = mountsOf(ctx);

  const derive = ctx.rules.deriveStats;
  ctx.rules.deriveStats = (c) => {
    const d = derive(c);
    const id = (c as Partial<CharacterRow>).id;
    const mount = id === undefined ? undefined : mounts.mountOf(id);
    return mount ? { ...d, moveSpeed: raised(d.moveSpeed, mount.percent) } : d;
  };

  combatOf(ctx).onAct.push((s, act) => mounts.acted(s, act));
  ctx.onTick((_dt, now) => mounts.tick(now));
  ctx.onLeaveWorld((s) => mounts.leave(s));

  ctx.on(MountMessage.tame, async (s, r) => {
    if (r.u32(PAYLOAD) !== TAME_HELLO) return false;
    s.send(mountsFrame());
    await mounts.tellOwned(s);
    return true;
  });

  ctx.on(MountMessage.ride, async (s, r) => {
    const id = r.u32(PAYLOAD);
    await mounts.toggle(s, MOUNTS.find((m) => m.id === id));
    return true;
  });

  ctx.on(ClientMessage.UseItem, async (s, r) => {
    const c = s.char;
    const code = r.u32(16);
    const mount = MOUNTS.find((m) => m.item === code);
    if (!c || !mount) return false;
    const inv = await Inventory.open(ctx.db, c.id, await itemData(ctx));
    const slot = Math.round(r.f32(32));
    const has = inv.valid(Box.bag, slot) && inv.item(Box.bag, slot)?.id === code;
    s.send(useItemReply(c.id, code, has ? 0 : NOT_IN_BAG, c.hp, c.mp));
    if (has) await mounts.toggle(s, mount);
    return true;
  });
}
