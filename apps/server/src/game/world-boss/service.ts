import { ChatType } from "@laxelore/protocol/wire.js";
import type { ServerContext } from "../../core/context.js";
import { chatFrame } from "../chat/wire.js";
import { worldBosses, type WorldBoss } from "../monsters/index.js";
import { CELL, type MonsterObject } from "../world/objects.js";
import { worldOf } from "../world/index.js";

/** NEW, not original data. */
export const STAY_MINUTES = 30;
const MINUTE = 60_000;
/** With a space, which no character's name can have. */
const SENDER = "World Boss";

export class WorldBosses {
  private readonly ctx: ServerContext;
  /** Intervals since 1970: the clock decides when and which, so a restart neither delays nor repeats a boss. */
  private slot: number | undefined;
  private present: { boss: WorldBoss; monster: MonsterObject; until: number } | undefined;

  constructor(ctx: ServerContext) {
    this.ctx = ctx;
  }

  /** `clock` is the time of day, as of Date.now(). */
  async tick(clock: number): Promise<void> {
    const every = this.ctx.config.worldBossMinutes * MINUTE;
    if (!every) return;
    if (this.present?.monster.dead) this.slain();
    else if (this.present && clock >= this.present.until) this.leave();
    const slot = Math.floor(clock / every);
    const due = this.slot !== undefined && slot > this.slot;
    this.slot = Math.max(slot, this.slot ?? slot);
    const boss = worldBosses[slot % worldBosses.length];
    if (due && boss) await this.come(boss, clock + STAY_MINUTES * MINUTE);
  }

  private async come(boss: WorldBoss, until: number): Promise<void> {
    const w = worldOf(this.ctx);
    const at = { x: (Math.floor(boss.x) + 0.5) * CELL, y: (Math.floor(boss.y) + 0.5) * CELL };
    const monster = await w.spawnOnceAt(boss.mapId, at, boss.monsterId, boss.drops);
    if (!monster) throw new Error(`${boss.name}: there is no map ${boss.mapId} or no monster ${boss.monsterId}`);
    if (this.present) this.leave();
    this.present = { boss, monster, until };
    const map = w.loaded(boss.mapId)!.data.name;
    this.shout(`${boss.name} (level ${monster.level}) has appeared in ${map} at ${boss.x},${boss.y}! It leaves in ${STAY_MINUTES} minutes.`);
  }

  private slain(): void {
    const { boss, monster } = this.present!;
    this.present = undefined;
    const killer = [...this.ctx.online.values()].find((s) => s.charId === monster.killerId)?.char?.name;
    this.shout(killer ? `${boss.name} was slain by ${killer}!` : `${boss.name} was slain!`);
  }

  private leave(): void {
    const { boss, monster } = this.present!;
    this.present = undefined;
    worldOf(this.ctx).removeObject(monster);
    this.shout(`${boss.name} has left. Nobody could slay it.`);
  }

  private shout(text: string): void {
    console.log(`[world boss] ${text}`);
    const f = chatFrame({ objectId: 0, type: ChatType.shout, sender: SENDER, target: "", text }, this.ctx.enc);
    for (const s of this.ctx.online.values()) if (s.phase === "world") s.send(f);
  }
}

const services = new WeakMap<ServerContext, WorldBosses>();

export function worldBossesOf(ctx: ServerContext): WorldBosses {
  let b = services.get(ctx);
  if (!b) services.set(ctx, (b = new WorldBosses(ctx)));
  return b;
}
