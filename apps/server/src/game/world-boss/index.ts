import type { ServerContext } from "../../core/context.js";
import { worldBossesOf } from "./service.js";

export { worldBossesOf } from "./service.js";

export function register(ctx: ServerContext): void {
  const bosses = worldBossesOf(ctx);
  // Not waited for: the first visit to a map reads it from the database, and the world must not stand still meanwhile.
  ctx.onTick(() => void bosses.tick(Date.now()).catch((e: unknown) => console.error("[world boss]", e)));
}
