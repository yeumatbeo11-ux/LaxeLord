import type { ServerContext } from "../core/context.js";
import * as world from "./world/index.js";
import * as npc from "./npc/index.js";
import * as combat from "./combat/index.js";
import * as mounts from "./mounts/index.js";
import * as craft from "./craft/index.js";
import * as items from "./items/index.js";
import * as party from "./party/index.js";
import * as guild from "./guild/index.js";
import * as chat from "./chat/index.js";
import * as systems from "./systems/index.js";
import * as worldBoss from "./world-boss/index.js";
import * as friends from "./friends/index.js";
import * as trade from "./trade/index.js";
import * as duels from "./duels/index.js";
import * as crypt from "./crypt/index.js";
import * as market from "./market/index.js";
import * as guildBoss from "./guild-boss/index.js";

/** Trade first: it refuses what would touch the bag or the gold of who is trading or in a duel. Friends before npc, which takes the same request ids. */
export const domains = [trade, duels, friends, world, npc, combat, mounts, craft, items, party, guild, chat, systems, worldBoss, crypt, market, guildBoss] as const;

export function registerGame(ctx: ServerContext): void {
  for (const d of domains) d.register(ctx);
}
