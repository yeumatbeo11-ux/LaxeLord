import type { ServerContext } from "../../core/context.js";
import { combatOf } from "../combat/service.js";
import { guildBossesOf } from "./service.js";

export { guildBossesOf } from "./service.js";

export function register(ctx: ServerContext): void {
  const bosses = guildBossesOf(ctx);
  const combat = combatOf(ctx);
  const elsewhere = combat.riseAt;
  combat.riseAt = (s) => bosses.riseAt(s) ?? elsewhere(s);
  ctx.onDeleteCharacter(async (charId) => bosses.forget(charId));
  ctx.onTick((_dt, now) => bosses.tick(now));
}
