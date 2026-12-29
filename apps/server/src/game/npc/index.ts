import type { Frame } from "@laxelore/protocol/framing.js";
import { decodeItemUpdate } from "@laxelore/protocol/item-codec.js";
import type { ServerContext } from "../../core/context.js";
import type { GameSession } from "../../core/session.js";
import type { MonsterObject } from "../world/index.js";
import { Box } from "./bag.js";
import { QuestWhat } from "./data.js";
import { abandon, accept, advance, complete, quests, recount, book } from "./quests.js";
import { npcOf, type NpcService } from "./service.js";
import { buy, buyBack, repair, sell } from "./shop.js";
import { learn } from "./skills.js";
import { moveMoney, moveStored, openStorage } from "./storage.js";
import { NpcMessage, Process, ItemOp } from "./wire.js";

export { npcOf, NpcService } from "./service.js";
export { seedNpc } from "./seed.js";

const USE_SKILL = 34036;
const STORAGE_MONEY = 4;
const STORED = new Set<number>([Box.bag, Box.storage]);

async function reply(s: GameSession, work: () => Promise<Frame[]>): Promise<true> {
  try {
    s.sendAll(await work());
  } catch (e) {
    console.error("[npc]", e);
  }
  return true;
}

export function register(ctx: ServerContext): void {
  const n = npcOf(ctx);

  ctx.onEnterWorld(async (s) => {
    n.session(s).quests = undefined;
    const all = await quests(n, s);
    if ([...all.values()].some((q) => q.state === 1 && q.progress.some((v) => v !== 0))) s.send(await book(n, s));
  });
  ctx.onLeaveWorld((s) => s.dropState("npc"));

  ctx.on(NpcMessage.selectTarget, async (s, r) => {
    const npc = await n.near(s, r.u32(8));
    if (npc?.info.storage) await reply(s, () => openStorage(n, s, npc.objectId));
    return false;
  });

  ctx.on(NpcMessage.updateItem, (s, r) => {
    const { op, from, to } = decodeItemUpdate(r);
    if (op !== ItemOp.move || !s.char) return false;
    if (from.container === Box.shop) return reply(s, () => buy(n, s, from));
    if (to.container === Box.shop) return reply(s, () => sell(n, s, from, to));
    const storage = from.container === Box.storage || to.container === Box.storage;
    if (storage && STORED.has(from.container) && STORED.has(to.container)) return reply(s, () => moveStored(n, s, from, to));
    return false;
  });

  ctx.on(NpcMessage.process, (s, r) => {
    if (!s.char) return false;
    switch (r.u32(20)) {
      case Process.accept:
        return reply(s, () => accept(n, s, r));
      case Process.complete:
        return reply(s, () => complete(n, s, r));
      case Process.abandon:
        return reply(s, () => abandon(n, s, r));
      case Process.buyBack:
        return reply(s, () => buyBack(n, s, r.u32(48), r.u32(88), r.u32(92)));
      case Process.repairAll:
        return reply(s, () => repair(n, s, r.u32(48), "all"));
      case Process.repair:
        return reply(s, () => repair(n, s, r.u32(48), [{ box: r.u32(88), slot: r.u32(92) }]));
      case Process.enterQuests:
      case Process.offer:
        return true;
      default:
        return false;
    }
  });

  ctx.on(NpcMessage.skillBook, (s, r) => (s.char && r.u32(20) === 1 ? reply(s, () => learn(n, s, r)) : false));

  ctx.on(NpcMessage.moveMoney, (s, r) =>
    s.char && r.u16(16) === STORAGE_MONEY ? reply(s, () => moveMoney(n, s, r.i32(18))) : false,
  );

  ctx.on(USE_SKILL, (s, r) => {
    const code = r.u32(16);
    setImmediate(() => void reply(s, () => advance(n, s, [QuestWhat.skill], code)));
    return false;
  });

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

export const questItems = (n: NpcService, s: GameSession): Promise<Frame[]> => recount(n, s);
