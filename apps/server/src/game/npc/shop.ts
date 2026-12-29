import type { Frame } from "@laxelore/protocol/framing.js";
import type { ItemSlot } from "@laxelore/protocol/item-codec.js";
import type { GameSession } from "../../core/session.js";
import { Box, type Container } from "./bag.js";
import type { NpcInfo } from "./data.js";
import { own, type NpcService } from "./service.js";
import { ItemOp, itemUpdate, money } from "./wire.js";
import { recount } from "./quests.js";

export const ItemError = { noMoney: 57, cannotSell: 130, tooMany: 135, badCount: 703 } as const;

const refuse = (s: GameSession, code: number): Frame => itemUpdate(s.charId, ItemOp.move, undefined, undefined, code);

export async function buy(n: NpcService, s: GameSession, from: ItemSlot): Promise<Frame[]> {
  const c = s.char!;
  const npc = await n.near(s, from.owner);
  const data = await n.tables();
  const goods = npc && data.stock.get(npc.info.id)?.find((g) => g.index === from.slot);
  const count = from.item?.count ?? 0;
  if (!npc || !goods || goods.itemId !== from.item?.id) return [refuse(s, ItemError.cannotSell)];
  if (count < 1 || count > data.maxStack(goods.itemId)) return [refuse(s, ItemError.badCount)];
  const price = data.unitPrice(goods.itemId, c.tendency, npc.info) * count;
  if (price > c.money) return [refuse(s, ItemError.noMoney)];
  const bag = await n.open(s, Box.bag);
  const max = n.ctx.rules.deriveStats(c).maxWeight;
  if ((await n.weight(s, bag)) + data.weight(goods.itemId) * count > max) return [refuse(s, ItemError.tooMany)];
  const changes = await bag.add(goods.itemId, count, data);
  if (!changes) return [refuse(s, ItemError.tooMany)];
  c.money -= price;
  await n.save(s);
  return [
    ...changes.map((ch) => itemUpdate(s.charId, ItemOp.added, undefined, own(s, Box.bag, ch))),
    money(s.charId, c.money),
    await n.charUi(s, bag),
    ...(await recount(n, s, bag)),
  ];
}

export async function sell(n: NpcService, s: GameSession, from: ItemSlot, to: ItemSlot): Promise<Frame[]> {
  const c = s.char!;
  const npc = await n.near(s, to.owner);
  const data = await n.tables();
  if (!npc || !hasShop(npc.info)) return [refuse(s, ItemError.cannotSell)];
  const bag = await n.open(s, Box.bag);
  const have = bag.item(from.slot);
  const count = Math.min(from.item?.count ?? 0, have?.count ?? 0);
  if (!have || have.id !== from.item?.id || count < 1) return [refuse(s, ItemError.badCount)];
  if (data.unitPrice(have.id, c.tendency, npc.info) <= 0) return [refuse(s, ItemError.cannotSell)];
  const price = data.sellPrice(have.id, count, c.tendency, npc.info);
  const left = await bag.setCount(from.slot, have.count - count);
  c.money += price;
  const sold = { ...have, count };
  n.remember(s, npc.objectId, { item: sold, price });
  await n.save(s);
  return [
    itemUpdate(s.charId, ItemOp.sold, { owner: npc.objectId, container: Box.shop, slot: 0, item: sold }, own(s, Box.bag, left)),
    money(s.charId, c.money),
    await n.charUi(s, bag),
    ...(await recount(n, s, bag)),
  ];
}

export async function buyBack(n: NpcService, s: GameSession, npcObject: number, itemId: number, index: number): Promise<Frame[]> {
  const c = s.char!;
  const npc = await n.near(s, npcObject);
  const list = n.session(s).sold.get(npcObject);
  const entry = list?.[index];
  if (!npc || !list || !entry || entry.item.id !== itemId) return [refuse(s, ItemError.cannotSell)];
  if (entry.price > c.money) return [money(s.charId, c.money, Box.bag, ItemError.noMoney)];
  const bag = await n.open(s, Box.bag);
  const slot = bag.firstFree();
  if (slot < 0) return [refuse(s, ItemError.tooMany)];
  const placed = await bag.put(slot, entry.item);
  list.splice(index, 1);
  c.money -= entry.price;
  await n.save(s);
  return [
    itemUpdate(s.charId, ItemOp.boughtBack, { owner: npcObject, container: Box.shop, slot: index, item: null }, own(s, Box.bag, placed)),
    money(s.charId, c.money),
    await n.charUi(s, bag),
  ];
}

export async function repair(n: NpcService, s: GameSession, npcObject: number, spots: { box: number; slot: number }[] | "all"): Promise<Frame[]> {
  const c = s.char!;
  const npc = await n.near(s, npcObject);
  if (!npc || !hasShop(npc.info)) return [refuse(s, ItemError.cannotSell)];
  const data = await n.tables();
  const boxes = new Map<number, Container>([[Box.equipment, await n.open(s, Box.equipment)]]);
  const list = spots === "all" ? boxes.get(Box.equipment)!.slots.map((_, slot) => ({ box: Box.equipment, slot })) : spots;
  const work: { box: number; slot: number; max: number }[] = [];
  let cost = 0;
  for (const spot of list) {
    if (!boxes.has(spot.box)) {
      if (spot.box !== Box.bag) continue;
      boxes.set(spot.box, await n.open(s, spot.box));
    }
    const item = boxes.get(spot.box)!.item(spot.slot);
    const max = item && data.isEquipment(item.id) ? (data.items.get(item.id)?.durability ?? 0) : 0;
    if (!item || max <= 0 || item.durability >= max) continue;
    const percent = Math.floor((item.durability * 100) / max);
    const price = data.unitPrice(item.id, c.tendency, npc.info);
    cost += Math.floor(price / (percent < 50 ? 20 : 10));
    work.push({ ...spot, max });
  }
  if (!work.length) return [];
  if (cost > c.money) return [money(s.charId, c.money, Box.bag, ItemError.noMoney)];
  const out: Frame[] = [];
  for (const w of work) {
    const box = boxes.get(w.box)!;
    const done = await box.put(w.slot, { ...box.item(w.slot)!, durability: w.max });
    out.push(itemUpdate(s.charId, ItemOp.repaired, undefined, own(s, w.box, done)));
  }
  c.money -= cost;
  await n.save(s);
  out.push(money(s.charId, c.money), await n.charUi(s));
  return out;
}

const hasShop = (info: NpcInfo): boolean => info.shopId > 0;
