import type { Frame } from "@laxelore/protocol/framing.js";
import type { Reader } from "@laxelore/protocol/reader.js";
import type { ServerContext } from "../../core/context.js";
import type { GameSession } from "../../core/session.js";
import { ItemType, itemData } from "../items/data.js";
import { Box, fresh, type Change, type Container } from "../npc/bag.js";
import { recount } from "../npc/quests.js";
import { npcOf, own, type Op } from "../npc/service.js";
import { itemUpdate, money } from "../npc/wire.js";
import { worldOf } from "../world/service.js";
import { CRAFTSMAN, ODDS, POWDERS, SKILLS, Skill, apartPowder, apartSkill, craftData, type Learnable, type Recipe } from "./data.js";
import { CraftError, CraftMode, CraftOp, craftReply, learnReply } from "./wire.js";

/** Thrown inside the transaction, so whatever was taken by then is back. */
class Refused extends Error {
  readonly code: number;

  constructor(code: number) {
    super(`craft refused: ${code}`);
    this.code = code;
  }
}

export function demand(ok: unknown, code: number): asserts ok {
  if (!ok) throw new Refused(code);
}

export function codeOf(e: unknown): number {
  if (e instanceof Refused) return e.code;
  console.error("[craft]", e);
  return CraftError.data;
}

const knows = ({ c }: Op, { bit }: Learnable): boolean => c.recipes.includes(bit);

export const changed = (s: GameSession, op: number, changes: Change[]): Frame[] =>
  changes.map((ch) => itemUpdate(s.charId, op, undefined, own(s, Box.bag, ch)));

export async function pay(bag: Container, items: [number, number][]): Promise<Change[]> {
  const out: Change[] = [];
  for (const [itemId, count] of items) {
    demand(bag.count(itemId) >= count, CraftError.materials);
    out.push(...(await bag.take(itemId, count)));
  }
  return out;
}

async function give(op: Op, bag: Container, itemId: number, count: number): Promise<Change[]> {
  const changes = await bag.add(itemId, count, op.data);
  demand(changes, CraftError.bagFull);
  return changes;
}

export async function learn(ctx: ServerContext, s: GameSession, r: Reader): Promise<Frame[]> {
  const n = npcOf(ctx);
  const id = r.u32(28);
  try {
    demand(n.nearTemplate(s, CRAFTSMAN), CraftError.npc);
    const entry = SKILLS.get(id) ?? (await craftData(ctx)).recipes.get(id);
    demand(entry, CraftError.data);
    return await n.transact(s, async (op) => {
      const { c } = op;
      demand(!knows(op, entry), CraftError.notPossible);
      demand(c.money >= entry.fee, CraftError.fee);
      const bag = await n.open(op, Box.bag);
      const used = await pay(bag, entry.learnItems);
      c.money -= entry.fee;
      c.recipes = [...c.recipes, entry.bit];
      return [
        ...changed(s, CraftOp.changed, used),
        money(c.id, c.money),
        await n.charUi(op, bag),
        ...(await recount(n, op, bag)),
        learnReply(c.id, id, c.recipes),
      ];
    });
  } catch (e) {
    return [learnReply(s.charId, id, s.char!.recipes, codeOf(e))];
  }
}

export async function craft(ctx: ServerContext, s: GameSession, r: Reader): Promise<Frame[]> {
  const n = npcOf(ctx);
  const [mode, id, slot] = [r.u32(20), r.u32(28), r.u8(32)];
  try {
    demand(s.char!.hp > 0, CraftError.notPossible);
    const { recipes } = await craftData(ctx);
    const essence = POWDERS.some((p) => p + 1 === id) ? [...recipes.values()].find((x) => x.productId === id) : undefined;
    return await n.transact(s, async (op) => {
      const bag = await n.open(op, Box.bag);
      const before = await n.weight(op, bag);
      let products: [number, number][] = [];
      let out: Frame[];
      if (mode === CraftMode.one) {
        const recipe = recipes.get(id);
        demand(recipe, CraftError.data);
        demand(knows(op, recipe), CraftError.notLearned);
        out = await make(ctx, op, bag, recipe);
      } else if (mode === CraftMode.combine) {
        demand(essence, CraftError.data);
        demand(knows(op, SKILLS.get(Skill.combine)!), CraftError.notLearned);
        out = await make(ctx, op, bag, essence);
      } else if (mode === CraftMode.split) {
        demand(essence, CraftError.data);
        demand(knows(op, SKILLS.get(Skill.split)!), CraftError.notLearned);
        const [powder, count] = essence.materials[0]!;
        out = [...changed(s, CraftOp.changed, await pay(bag, [[id, 1]])), ...changed(s, CraftOp.made, await give(op, bag, powder, count))];
      } else if (mode === CraftMode.apart) {
        ({ out, products } = await takeApart(ctx, op, bag, slot, id));
      } else throw new Refused(CraftError.notPossible);
      const after = await n.weight(op, bag);
      demand(after <= before || after <= ctx.rules.deriveStats(op.c).maxWeight, CraftError.heavy);
      return [...out, await n.charUi(op, bag), ...(await recount(n, op, bag)), craftReply(op.c.id, mode, id, products)];
    });
  } catch (e) {
    return [craftReply(s.charId, mode, id, [], codeOf(e))];
  }
}

async function make(ctx: ServerContext, op: Op, bag: Container, { productId, materials, better }: Recipe): Promise<Frame[]> {
  const { s, c, data } = op;
  const { rng } = worldOf(ctx);
  const used = changed(s, CraftOp.changed, await pay(bag, materials));
  if (!data.isEquipment(productId)) return [...used, ...changed(s, CraftOp.crafted, await give(op, bag, productId, 1))];
  const free = bag.firstFree();
  demand(free >= 0, CraftError.bagFull);
  let roll = rng();
  const kind = better.find(([, grade]) => (roll -= ODDS.grades[grade - 1]!) < 0)?.[0] ?? productId;
  // The maker's name also keeps it from being taken apart.
  const item = { ...fresh(kind, 1, data), quality: rng() < ODDS.excellent ? 2 : 0, text: c.name };
  return [...used, ...changed(s, CraftOp.crafted, [await bag.put(free, item)])];
}

async function takeApart(ctx: ServerContext, op: Op, bag: Container, slot: number, id: number): Promise<{ out: Frame[]; products: [number, number][] }> {
  const { s } = op;
  const { rng } = worldOf(ctx);
  const item = bag.item(slot);
  demand(item?.id === id, CraftError.data);
  const rule = (await itemData(ctx)).rule(id);
  demand(rule?.type === ItemType.equipment, CraftError.notEquipment);
  demand(item.text === "", CraftError.crafted);
  demand(knows(op, SKILLS.get(apartSkill(rule.level))!), CraftError.skill);
  const changes = [await bag.clear(slot)];
  const first = Math.floor(rng() * POWDERS.length);
  const second = (first + 1 + Math.floor(rng() * (POWDERS.length - 1))) % POWDERS.length;
  const products = [first, second].map((i): [number, number] => [POWDERS[i]!, apartPowder(rule.level)]);
  for (const [powder, count] of products) changes.push(...(await give(op, bag, powder, count)));
  return { out: changed(s, CraftOp.changed, changes), products };
}
