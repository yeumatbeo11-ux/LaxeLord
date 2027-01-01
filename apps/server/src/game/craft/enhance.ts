import type { Frame } from "@laxelore/protocol/framing.js";
import type { Item } from "@laxelore/protocol/item-codec.js";
import type { ServerContext } from "../../core/context.js";
import type { GameSession } from "../../core/session.js";
import { itemData, type ItemData } from "../items/data.js";
import { Box, Container } from "../npc/bag.js";
import { recount } from "../npc/quests.js";
import { npcOf, own } from "../npc/service.js";
import { itemUpdate, money } from "../npc/wire.js";
import { worldOf } from "../world/service.js";
import { ODDS, canEnhance, craftData, enhanceFee, stoneSuits } from "./data.js";
import { changed, codeOf, demand, pay } from "./service.js";
import { CraftOp, EnhanceError, onAnvil } from "./wire.js";

/**
 * The bag slots of the piece and the stone the client shows on the anvil, -1 for none. They stay in the bag here, so
 * a lost connection loses nothing, and what lies there is looked at again when it is enhanced.
 */
const anvil = (s: GameSession): [number, number] => s.state("craft.anvil", (): [number, number] => [-1, -1]);
export const isLaid = (s: GameSession): boolean => anvil(s).some((slot) => slot >= 0);
export const clearAnvil = (s: GameSession): void => s.dropState("craft.anvil");
const bagOf = (ctx: ServerContext, s: GameSession): Promise<Container> => Container.open(ctx.db, s.charId, Box.bag);

/** Empties the anvil on the client and shows the bag as it is. */
function restore(s: GameSession, bag: Container): Frame[] {
  const laid = anvil(s);
  const out = laid.map((slot, i) =>
    itemUpdate(s.charId, CraftOp.moved, onAnvil(s.charId, i), slot < 0 ? undefined : own(s, Box.bag, { slot, item: bag.item(slot) })),
  );
  laid.fill(-1);
  return out;
}

export const takeBack = async (ctx: ServerContext, s: GameSession): Promise<Frame[]> => restore(s, await bagOf(ctx, s));

export async function layDown(ctx: ServerContext, s: GameSession, slot: number, place: number): Promise<Frame[]> {
  const laid = anvil(s);
  const bag = await bagOf(ctx, s);
  const out = laid[place]! >= 0 || laid.includes(slot) ? restore(s, bag) : [];
  const item = bag.item(slot);
  if (!item) return [...out, itemUpdate(s.charId, CraftOp.moved, undefined, undefined, EnhanceError.notInBag)];
  laid[place] = slot;
  const left = item.count > 1 ? { ...item, count: item.count - 1 } : null;
  return [...out, itemUpdate(s.charId, CraftOp.moved, own(s, Box.bag, { slot, item: left }), onAnvil(s.charId, place, { ...item, count: 1 }))];
}

export async function enhance(ctx: ServerContext, s: GameSession): Promise<Frame[]> {
  const n = npcOf(ctx);
  const laid = anvil(s);
  const [slot, stoneSlot] = laid;
  try {
    demand(s.char!.hp > 0, EnhanceError.cannot);
    const { stones } = await craftData(ctx);
    const data = await itemData(ctx);
    const out = await n.transact(s, async (op) => {
      const { c } = op;
      const bag = await n.open(op, Box.bag);
      const item = bag.item(slot);
      const rule = item && data.rule(item.id);
      demand(item && rule && canEnhance(rule), EnhanceError.nothing);
      const next = stones.filter((x) => x.level === item.intensify + 1);
      demand(next.length, EnhanceError.highest);
      const have = bag.item(stoneSlot);
      const stone = next.find((x) => x.stoneId === have?.id && stoneSuits(rule, x.attribute));
      demand(have && stone, EnhanceError.stone);
      demand(rule.durability <= 0 || item.durability > 0, EnhanceError.broken);
      demand(c.money >= enhanceFee(rule), EnhanceError.fee);
      demand(stone.extra.every(([id, count]) => bag.count(id) >= count), EnhanceError.materials);
      c.money -= enhanceFee(rule);
      const used = [await bag.setCount(stoneSlot, have.count - 1), ...(await pay(bag, stone.extra))];
      const result = await bag.put(slot, rolled(item, stone.attribute, data, worldOf(ctx).rng));
      return [
        ...changed(s, CraftOp.changed, used),
        money(c.id, c.money),
        await n.charUi(op, bag),
        ...(await recount(n, op, bag)),
        itemUpdate(c.id, CraftOp.enhanced, onAnvil(c.id, 0), own(s, Box.bag, result)),
      ];
    });
    laid.fill(-1);
    return out;
  } catch (e) {
    return [...(await takeBack(ctx, s)), itemUpdate(s.charId, CraftOp.enhanced, undefined, undefined, codeOf(e))];
  }
}

/** As the client foretells it (enhanceOutlook in its craft rules). */
function rolled(item: Item, attribute: number, data: ItemData, rng: () => number): Item {
  const [option = 0, ...others] = item.options;
  const step = option & 255;
  const { intensify } = item;
  if (rng() < ODDS.enhance[intensify]!) {
    const [low, high] = ODDS.bonusStep;
    let to = step + low + Math.floor(rng() * (high - low + 1));
    while (to > step && !data.options.has(attribute * 256 + to)) to--;
    return { ...item, intensify: intensify + 1, options: [attribute * 256 + to, ...others] };
  }
  if (intensify < ODDS.dropFrom) return item;
  return { ...item, intensify: intensify - 1, options: [option - step + Math.floor((step * (intensify - 1)) / intensify), ...others] };
}
