import { eq } from "drizzle-orm";
import type { Frame } from "@laxelore/protocol/framing.js";
import type { GameSession } from "../../core/session.js";
import { bountiesOf, listedBounties } from "./bounty-data.js";
import { ACTIVE, DONE, book, draftQuests, quests, save } from "./quests.js";
import { characterBounties } from "./schema.js";
import type { NpcService, Op } from "./service.js";
import { questList } from "./wire.js";

const DAY_MS = 86_400_000;
export const today = (): number => Math.floor(Date.now() / DAY_MS);

/** What the client must know of the day's bounties; nothing when it knows already. */
export async function dailyBounties(n: NpcService, s: GameSession, day = today()): Promise<Frame[]> {
  const st = n.session(s);
  if (st.bounties?.day === day) return [];
  let offered: number[] = [];
  await n.transact(s, async (op) => {
    offered = await offer(n, op, day);
    return [];
  });
  st.bounties = { day, offered };
  const all = await quests(n, s, n.ctx.db);
  const shown = [...listedBounties.values()].filter((q) => offered.includes(q.id) || all.get(q.id)?.state === ACTIVE);
  for (const q of shown) st.toldBounties.add(q.id);
  // The book comes last: with it the client redraws.
  return [questList(s.charId, shown), book(n, await n.tables(), s, all)];
}

/** On a new day, the finished ones are cleared and others offered; one still in progress stays, to be handed in later. */
async function offer(n: NpcService, op: Op, day: number): Promise<number[]> {
  const { db, c } = op;
  const [row] = await db.select().from(characterBounties).where(eq(characterBounties.characterId, c.id));
  // Not for a clock that was put back: it would pay twice for a day.
  if (row && row.day >= day) return row.quests;
  const all = await draftQuests(n, op);
  for (const id of listedBounties.keys()) {
    if (all.get(id)?.state !== DONE) continue;
    all.delete(id);
    await save(op, id, undefined);
  }
  const fresh = { day, quests: bountiesOf(c.level, day) };
  await db.insert(characterBounties).values({ characterId: c.id, ...fresh }).onConflictDoUpdate({ target: characterBounties.characterId, set: fresh });
  return fresh.quests;
}
