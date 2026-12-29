import { eq } from "drizzle-orm";
import type { Frame } from "@laxelore/protocol/framing.js";
import type { ItemSlot } from "@laxelore/protocol/item-codec.js";
import type { GameSession } from "../../core/session.js";
import { Box, type Container } from "./bag.js";
import { characterStorage } from "./schema.js";
import { own, type NpcService } from "./service.js";
import { ItemError } from "./shop.js";
import { ItemOp, itemUpdate, money, storage } from "./wire.js";

const refuse = (s: GameSession, code: number): Frame => itemUpdate(s.charId, ItemOp.move, undefined, undefined, code);

export async function storedMoney(n: NpcService, charId: number): Promise<number> {
  const [row] = await n.ctx.db.select().from(characterStorage).where(eq(characterStorage.characterId, charId)).limit(1);
  return row?.money ?? 0;
}

async function saveMoney(n: NpcService, charId: number, total: number): Promise<void> {
  await n.ctx.db
    .insert(characterStorage)
    .values({ characterId: charId, money: total })
    .onConflictDoUpdate({ target: characterStorage.characterId, set: { money: total } });
}

export async function openStorage(n: NpcService, s: GameSession, objectId: number): Promise<Frame[]> {
  n.session(s).storageNpc = objectId;
  const box = await n.open(s, Box.storage);
  return [storage(s.charId, await storedMoney(n, s.charId), box.items())];
}

async function atStorage(n: NpcService, s: GameSession): Promise<boolean> {
  const id = n.session(s).storageNpc;
  return id !== 0 && (await n.near(s, id))?.info.storage === true;
}

const feeOf = (price: number): number => (price >= 100 ? Math.floor(price / 100) : 0);

export async function moveStored(n: NpcService, s: GameSession, from: ItemSlot, to: ItemSlot): Promise<Frame[]> {
  const c = s.char!;
  if (!(await atStorage(n, s))) return [refuse(s, ItemError.cannotSell)];
  const data = await n.tables();
  const src = await n.open(s, from.container);
  const dst = from.container === to.container ? src : await n.open(s, to.container);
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
    await n.save(s);
    out.push(money(s.charId, c.money));
  }
  out.push(await n.charUi(s, from.container === Box.bag ? src : to.container === Box.bag ? dst : undefined));
  return out;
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
  const c = s.char!;
  if (!(await atStorage(n, s)) || amount === 0) return [money(s.charId, c.money, Box.bag, ItemError.badCount)];
  const kept = await storedMoney(n, s.charId);
  if (amount > c.money || -amount > kept) return [money(s.charId, c.money, Box.bag, ItemError.noMoney)];
  c.money -= amount;
  await saveMoney(n, s.charId, kept + amount);
  await n.save(s);
  return [money(s.charId, c.money), money(s.charId, kept + amount, Box.storage)];
}
