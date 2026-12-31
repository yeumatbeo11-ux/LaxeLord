import { and, eq, gte, lt, sql } from "drizzle-orm";
import type { ServerContext } from "../../core/context.js";
import type { GameSession } from "../../core/session.js";
import type { CharacterTx } from "../../core/saves.js";
import { Inventory, itemData } from "../items/index.js";
import type { Place } from "../items/inventory.js";
import { EMPTY_SLOT, ItemOp, itemUpdate } from "../items/wire.js";
import { bagChanged } from "../npc/index.js";
import type { BossKey } from "./data.js";
import { cryptChests, cryptProgress } from "./schema.js";

const DAY_MS = 86_400_000;
export const today = (): number => Math.floor(Date.now() / DAY_MS);
/** When the chests of that day are there again. */
export const nextUtc = (day: number): number => (day + 1) * DAY_MS;

export interface Goods {
  id: number;
  count: number;
}

class Undone extends Error {}

/** All of it in the bag, or nothing: "full" without room, "no" when `pay`, in the same transaction, says so. */
export async function give(ctx: ServerContext, s: GameSession, goods: readonly Goods[], pay?: (t: CharacterTx) => Promise<boolean>): Promise<"ok" | "full" | "no"> {
  const c = s.char!;
  const data = await itemData(ctx);
  const places: Place[] = [];
  let why: "full" | "no" = "no";
  try {
    await ctx.saves.transact(c, async (t) => {
      if (pay && !(await pay(t))) throw new Undone();
      const bag = await Inventory.open(t.db, c.id, data);
      for (const { id, count } of goods) {
        const put = await bag.add(id, count);
        if (!put) {
          why = "full";
          throw new Undone();
        }
        places.push(...put);
      }
    });
  } catch (e) {
    if (e instanceof Undone) return why;
    throw e;
  }
  s.sendAll(places.map(({ box, slot, item }) => itemUpdate(c.id, ItemOp.picked, 0, EMPTY_SLOT, { owner: c.id, container: box, slot, item })));
  await bagChanged(ctx, s);
  return "ok";
}

export async function sealsOf(ctx: ServerContext, charId: number): Promise<number> {
  const [row] = await ctx.db.select().from(cryptProgress).where(eq(cryptProgress.characterId, charId));
  return row?.seals ?? 0;
}

/** False without enough. */
export async function paySeals({ db, c }: CharacterTx, cost: number): Promise<boolean> {
  const paid = await db
    .update(cryptProgress)
    .set({ seals: sql`${cryptProgress.seals} - ${cost}` })
    .where(and(eq(cryptProgress.characterId, c.id), gte(cryptProgress.seals, cost)))
    .returning();
  return paid.length > 0;
}

export async function chestDays(ctx: ServerContext, charId: number): Promise<Map<string, number>> {
  const rows = await ctx.db.select().from(cryptChests).where(eq(cryptChests.characterId, charId));
  return new Map(rows.map((r) => [r.boss, r.day]));
}

export interface Share {
  gold: number;
  seals: number;
  first: boolean;
  /** All it has now. */
  total: number;
}

/** What each gets of a chest once a day, gold and seals together with the mark that it had them; undefined when it had it today. */
export function claimChest(ctx: ServerContext, s: GameSession, boss: BossKey, gold: number, seals: number, firstTimes: number): Promise<Share | undefined> {
  return ctx.saves.transact(s.char!, async ({ db, c }) => {
    const mine = { characterId: c.id, boss, day: today() };
    const had = await db.select().from(cryptChests).where(and(eq(cryptChests.characterId, c.id), eq(cryptChests.boss, boss)));
    const marked = await db
      .insert(cryptChests)
      .values(mine)
      .onConflictDoUpdate({ target: [cryptChests.characterId, cryptChests.boss], set: { day: mine.day }, setWhere: lt(cryptChests.day, mine.day) })
      .returning();
    if (!marked.length) return undefined;
    const first = !had.length;
    const got = seals * (first ? firstTimes : 1);
    c.money += gold;
    const [row] = await db
      .insert(cryptProgress)
      .values({ characterId: c.id, seals: got })
      .onConflictDoUpdate({ target: cryptProgress.characterId, set: { seals: sql`${cryptProgress.seals} + ${got}` } })
      .returning();
    return { gold, seals: got, first, total: row!.seals };
  });
}
