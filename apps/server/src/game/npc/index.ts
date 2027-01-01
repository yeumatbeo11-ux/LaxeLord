import type { Frame } from "@laxelore/protocol/framing.js";
import { QUEST_GO } from "@laxelore/protocol/ids.js";
import { decodeItemUpdate } from "@laxelore/protocol/item-codec.js";
import { decodeQuestGo } from "@laxelore/protocol/quest-go.js";
import type { ServerContext } from "../../core/context.js";
import type { GameSession } from "../../core/session.js";
import { combatOf } from "../combat/index.js";
import { charUiFrame } from "../combat/wire.js";
import { weightOf } from "../items/inventory.js";
import type { MonsterObject } from "../world/index.js";
import { Box } from "./bag.js";
import { QuestWhat } from "./data.js";
import { BOUNTY_NPC, mountQuest, today } from "./bounty-data.js";
import { dailyBounties } from "./bounties.js";
import { REFUSED, abandon, accept, advance, complete, questItems } from "./quests.js";
import { travelTo } from "./quest-travel.js";
import { npcOf, type NpcService } from "./service.js";
import { ItemError, buy, buyBack, refuse, repair, sell } from "./shop.js";
import { SkillError, learn } from "./skills.js";
import { moveMoney, moveStored, openStorage } from "./storage.js";
import { NpcMessage, Process, ItemOp, money, processEcho, questList, skillBook } from "./wire.js";

export { npcOf, NpcService } from "./service.js";
export { acceptFirst } from "./quests.js";
export { seedNpc } from "./seed.js";

const STORAGE_MONEY = 4;
const STORED = new Set<number>([Box.bag, Box.storage]);

/** `refusal` is what the client gets when the work fails; by then it has been rolled back. */
async function reply(s: GameSession, work: () => Promise<Frame[]>, refusal?: () => Frame): Promise<true> {
  try {
    s.sendAll(await work());
  } catch (e) {
    console.error("[npc]", e);
    if (refusal) s.send(refusal());
  }
  return true;
}

/** The same for what the dead cannot do: shop, storage and quests. */
async function living(s: GameSession, work: () => Promise<Frame[]>, refusal: () => Frame): Promise<true> {
  if (s.char && s.char.hp > 0) return reply(s, work, refusal);
  s.send(refusal());
  return true;
}

export function register(ctx: ServerContext): void {
  const n = npcOf(ctx);

  ctx.onEnterWorld(async (s) => {
    Object.assign(n.session(s), { quests: undefined, bounties: undefined, toldBounties: new Set() });
    // Before the book that comes with the bounties: with it the client redraws.
    await reply(s, async () => [questList(s.charId, [mountQuest]), ...(await dailyBounties(n, s))]);
  });
  ctx.onLeaveWorld((s) => s.dropState("npc"));
  let day = today();
  ctx.onTick(() => {
    if (today() === day) return;
    day = today();
    // Nobody goes on hunting for a bounty of yesterday.
    for (const s of ctx.online.values()) if (s.phase === "world") void s.conn.enqueue("bounties", async () => void (await reply(s, () => dailyBounties(n, s))));
  });

  ctx.on(NpcMessage.selectTarget, async (s, r) => {
    const npc = await n.near(s, r.u32(8));
    if (npc?.info.storage && s.char && s.char.hp > 0) await reply(s, () => openStorage(n, s, npc.objectId));
    if (npc?.info.id === BOUNTY_NPC) await reply(s, () => dailyBounties(n, s));
    return false;
  });

  ctx.on(NpcMessage.updateItem, (s, r) => {
    const { op, from, to } = decodeItemUpdate(r);
    if (op !== ItemOp.move || !s.char) return false;
    const refusal = () => refuse(s, ItemError.cannotSell);
    if (from.container === Box.shop) return living(s, () => buy(n, s, from), refusal);
    if (to.container === Box.shop) return living(s, () => sell(n, s, from, to), refusal);
    const storage = from.container === Box.storage || to.container === Box.storage;
    if (storage && STORED.has(from.container) && STORED.has(to.container)) return living(s, () => moveStored(n, s, from, to), refusal);
    return false;
  });

  ctx.on(NpcMessage.process, (s, r) => {
    if (!s.char) return false;
    const refusedItem = () => refuse(s, ItemError.cannotSell);
    const refusedQuest = () => processEcho(s.charId, r.frame.body, REFUSED);
    // Handing over or getting items for one quest may change the count of another.
    const quest = async (work: () => Promise<Frame[]>): Promise<true> => {
      await reply(s, () => dailyBounties(n, s));
      return (await living(s, work, refusedQuest)) && reply(s, () => questItems(n, s));
    };
    switch (r.u32(20)) {
      case Process.accept:
        return quest(() => accept(n, s, r));
      case Process.complete:
        return quest(() => complete(n, s, r));
      case Process.abandon:
        return quest(() => abandon(n, s, r));
      case Process.buyBack:
        return living(s, () => buyBack(n, s, r.u32(48), r.u32(88), r.u32(92)), refusedItem);
      case Process.repairAll:
        return living(s, () => repair(n, s, r.u32(48), "all"), refusedItem);
      case Process.repair:
        return living(s, () => repair(n, s, r.u32(48), [{ box: r.u32(88), slot: r.u32(92) }]), refusedItem);
      case Process.enterQuests:
      case Process.offer:
        return true;
      default:
        return false;
    }
  });

  ctx.on(QUEST_GO, (s, r) => travelTo(n, s, decodeQuestGo(r)));

  ctx.on(NpcMessage.skillBook, (s, r) => {
    const c = s.char;
    if (!c || r.u32(20) !== 1) return false;
    return reply(s, () => learn(n, s, r), () => skillBook(c.id, c.skills, c.skillPoints, SkillError.class));
  });

  ctx.on(NpcMessage.moveMoney, (s, r) => {
    const c = s.char;
    if (!c || r.u16(16) !== STORAGE_MONEY) return false;
    return living(s, () => moveMoney(n, s, r.i32(18)), () => money(c.id, c.money, Box.bag, ItemError.badCount));
  });

  combatOf(ctx).onCast.push((s, code) => void reply(s, () => advance(n, s, [QuestWhat.skill], code)));

  watchKills(n);
}

function watchKills(n: NpcService): void {
  const w = n.world;
  const kill = w.killMonster.bind(w);
  w.killMonster = (m: MonsterObject, killerId: number, now?: number): void => {
    const fresh = !m.dead;
    kill(m, killerId, now);
    if (!fresh || !m.dead) return;
    const v = [...w.viewers.values()].find((x) => x.player.id === killerId);
    if (v) void reply(v.session, () => questKill(n, v.session, m.templateId));
  };
}

export const questKill = (n: NpcService, s: GameSession, monsterId: number): Promise<Frame[]> =>
  advance(n, s, [QuestWhat.kill, QuestWhat.killAll], monsterId);

/** To call after the bag changed outside this domain. The change itself is done, so a failure here is only logged. */
export const bagChanged = (ctx: ServerContext, s: GameSession): Promise<true> =>
  reply(s, async () => {
    const c = s.char;
    if (!c) return [];
    return [charUiFrame(c, ctx.rules.deriveStats(c), await weightOf(ctx, c.id)), ...(await questItems(npcOf(ctx), s))];
  });
