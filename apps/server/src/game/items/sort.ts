import { isDeepStrictEqual } from "node:util";
import type { Frame } from "@laxelore/protocol/framing.js";
import type { Item } from "@laxelore/protocol/item-codec.js";
import { sortReply } from "@laxelore/protocol/item-sort.js";
import type { ServerContext } from "../../core/context.js";
import type { GameSession } from "../../core/session.js";
import { inventory } from "../../core/wire.js";
import { isLaid } from "../craft/enhance.js";
import { Box, Container, isPlain } from "../npc/bag.js";
import { npcOf } from "../npc/service.js";
import { atStorage, openStorage } from "../npc/storage.js";
import { itemData, type ItemData } from "./data.js";
import { Inventory } from "./inventory.js";

/** Same kinds together, best first, as the client's button says; plain stacks that are not full are joined. */
export function arrange(slots: (Item | null)[], data: ItemData): (Item | null)[] {
  const out: Item[] = [];
  const loose = new Map<number, { item: Item; count: number }>();
  for (const item of slots) {
    if (!item) continue;
    if (!isPlain(item) || item.count >= data.maxStack(item.id)) {
      out.push(item);
      continue;
    }
    const pile = loose.get(item.id);
    if (pile) pile.count += item.count;
    else loose.set(item.id, { item, count: item.count });
  }
  for (const { item, count } of loose.values()) {
    const most = data.maxStack(item.id);
    for (let left = count; left > 0; left -= most) out.push({ ...item, count: Math.min(left, most) });
  }
  const key = (i: Item): number[] => {
    const r = data.rule(i.id);
    // What the item table has no type for goes last.
    return [r?.type || 99, r?.kind ?? 0, -(r?.level ?? 0), i.id, -i.intensify, -i.quality, -i.count];
  };
  const keyed = out.map((item) => ({ item, key: key(item) }));
  keyed.sort((a, b) => a.key.map((k, n) => k - b.key[n]!).find((d) => d !== 0) ?? 0);
  return slots.map((_, slot) => keyed[slot]?.item ?? null);
}

/** What answers the client's sort button: the box as it is now, if anything moved, and that it is done. */
export async function sortPlace(ctx: ServerContext, s: GameSession, place: unknown): Promise<Frame[]> {
  const no = (why: string): Frame[] => [sortReply({ t: "no", why })];
  if ((place !== "bag" && place !== "storage") || s.char!.hp <= 0) return no("busy");
  const n = npcOf(ctx);
  // The anvil knows its piece and stone by their bag slots.
  if (place === "bag" && isLaid(s)) return no("enhance");
  if (place === "storage" && !(await atStorage(n, s))) return no("far");
  const data = await itemData(ctx);
  const moved = await ctx.saves.transact(s.char!, async ({ db }) => {
    const box = await Container.open(db, s.charId, Box[place]);
    const was = box.items();
    let any = false;
    for (const [slot, item] of arrange(was, data).entries()) {
      if (isDeepStrictEqual(item, was[slot])) continue;
      any = true;
      await (item ? box.put(slot, item) : box.clear(slot));
    }
    return any;
  });
  const done = sortReply({ t: "done" });
  if (!moved) return [done];
  if (place === "storage") return [...(await openStorage(n, s, n.session(s).storageNpc)), done];
  const inv = await Inventory.open(ctx.db, s.charId, data);
  return [inventory(s.charId, inv.weight(), inv.list(Box.bag)), done];
}
