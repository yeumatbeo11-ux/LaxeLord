import { eq } from "drizzle-orm";
import type { Frame } from "@laxelore/protocol/framing.js";
import type { ItemSlot } from "@laxelore/protocol/item-codec.js";
import type { Db } from "../../db/client.js";
import type { GameSession } from "../../core/session.js";
import { Box, type Container } from "./bag.js";
import { recount } from "./quests.js";
import { characterStorage } from "./schema.js";
import { own, type NpcService } from "./service.js";
import { ItemError, refuse } from "./shop.js";
import { ItemOp, itemUpdate, money, storage } from "./wire.js";

async function storedMoney(db: Db, charId: number): Promise<number> {
  const [row] = await db.select().from(characterStorage).where(eq(characterStorage.characterId, charId)).limit(1);
  return row?.money ?? 0;
}

async function saveMoney(db: Db, charId: number, total: number): Promise<void> {
  await db
    .insert(characterStorage)
    .values({ characterId: charId, money: total })
    .onConflictDoUpdate({ target: characterStorage.characterId, set: { money: total } });
}

export async function openStorage(n: NpcService, s: GameSession, objectId: number): Promise<Frame[]> {
  n.session(s).storageNpc = objectId;
  return n.transact(s, async (op) => {
    const box = await n.open(op, Box.storage);
    return [storage(s.charId, await storedMoney(op.db, s.charId), box.items())];
  });
}

export async function atStorage(n: NpcService, s: GameSession): Promise<boolean> {
  const id = n.session(s).storageNpc;
  return id !== 0 && (await n.near(s, id))?.info.storage === true;
}

const feeOf = (price: number): number => (price >= 100 ? Math.floor(price / 100) : 0);

export async function moveStored(n: NpcService, s: GameSession, from: ItemSlot, to: ItemSlot): Promise<Frame[]> {
  if (!(await atStorage(n, s))) return [refuse(s, ItemError.cannotSell)];
  return n.transact(s, async (op) => {
    const { c, data } = op;
    const src = await n.open(op, from.container);
    const dst = from.container === to.container ? src : await n.open(op, to.container);
    const have = src.item(from.slot);
    const count = Math.min(from.item?.count ?? have?.count ?? 0, have?.count ?? 0);
    if (!have || have.id !== from.item?.id || count < 1) return [refuse(s, ItemError.badCount)];
    const fee = to.container === Box.storage && from.container !== Box.storage ? feeOf(data.items.get(have.id)?.price ?? 0) : 0;
    if (fee > c.money) return [refuse(s, ItemError.noMoney)];
    const slot = target(dst, to.slot, have.id, count, data.maxStack(have.id), src === dst ? from.slot : -1);
    if (slot < 0) return [refuse(s, ItemError.tooMany)];
    const there = dst.item(slot);
    const left = await src.setCount(from.slot, have.count - count);
    const placed = await dst.put(slot, there ? { ...there, count: there.count + count } : { ...have, count });
    const out: Frame[] = [itemUpdate(s.charId, ItemOp.stored, own(s, from.container, left), own(s, to.container, placed))];
    if (fee > 0) {
      c.money -= fee;
      out.push(money(s.charId, c.money));
    }
    const bag = from.container === Box.bag ? src : to.container === Box.bag ? dst : undefined;
    out.push(await n.charUi(op, bag));
    if (bag) out.push(...(await recount(n, op, bag)));
    return out;
  });
}

function target(box: Container, wanted: number, itemId: number, count: number, most: number, self: number): number {
  const fits = (slot: number): boolean => {
    if (slot < 0 || slot >= box.slots.length || slot === self) return false;
    const r = box.slots[slot];
    return !r || (most > 1 && r.itemId === itemId && r.count + count <= most);
  };
  if (fits(wanted)) return wanted;
  return box.slots.findIndex((r, slot) => r === null && slot !== self);
}

export async function moveMoney(n: NpcService, s: GameSession, amount: number): Promise<Frame[]> {
  if (!(await atStorage(n, s)) || amount === 0) return [money(s.charId, s.char!.money, Box.bag, ItemError.badCount)];
  return n.transact(s, async ({ db, c }) => {
    const kept = await storedMoney(db, s.charId);
    if (amount > c.money || -amount > kept) return [money(s.charId, c.money, Box.bag, ItemError.noMoney)];
    c.money -= amount;
    await saveMoney(db, s.charId, kept + amount);
    return [money(s.charId, c.money), money(s.charId, kept + amount, Box.storage)];
  });
}
