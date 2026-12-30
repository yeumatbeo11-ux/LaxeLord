import type { ServerContext } from "../core/context.js";
import * as world from "./world/index.js";
import * as npc from "./npc/index.js";
import * as combat from "./combat/index.js";
import * as items from "./items/index.js";
import * as party from "./party/index.js";
import * as guild from "./guild/index.js";
import * as chat from "./chat/index.js";
import * as systems from "./systems/index.js";

export const domains = [world, npc, combat, items, party, guild, chat, systems] as const;

export function registerGame(ctx: ServerContext): void {
  for (const d of domains) d.register(ctx);
}
