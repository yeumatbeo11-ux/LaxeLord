import { and, eq } from "drizzle-orm";
import type { ServerContext } from "../../core/context.js";
import type { GameSession } from "../../core/session.js";
import { announce } from "../../core/wire.js";
import { duelsOf } from "../duels/service.js";
import { TEXT as GUILD_TEXT, guildOf, today } from "../guild/index.js";
import type { Guild } from "../guild/service.js";
import { worldBosses } from "../monsters/index.js";
import { tradesOf } from "../trade/index.js";
import { loadMonsterLevels } from "../world/data.js";
import type { MapInstance } from "../world/maps.js";
import { CELL, MonsterObject, type PlayerObject } from "../world/objects.js";
import { worldOf, type WorldService } from "../world/service.js";
import { isCopy, type XY } from "../world/wire.js";
import { ARENA_MAP, BOSS_AT, EMPTY_MS, ENTRY, LIMIT_MS, LOOT_MS, LOWEST_CALLER, MAX_RUNS, TEXT } from "./data.js";
import { guildBossDays } from "./schema.js";

const COMMAND = /^\.gboss$/iu;
const TICK_MS = 1000;

const middle = ([x, y]: readonly [number, number]): XY => ({ x: x * CELL, y: y * CELL });

/** One guild's private copy of the arena. */
interface Run {
  guild: Guild;
  map: MapInstance;
  monster: MonsterObject;
  name: string;
  closesAt: number;
  emptyAt: number;
  won: boolean;
  /** Character ids of all who have been in. */
  entered: Set<number>;
}

export class GuildBosses {
  private readonly ctx: ServerContext;
  private readonly w: WorldService;
  /** By guild id; undefined while its copy is being made. */
  readonly runs = new Map<number, Run | undefined>();
  private nextTick = 0;

  constructor(ctx: ServerContext) {
    this.ctx = ctx;
    this.w = worldOf(ctx);
  }

  /** `.gboss` calls the boss, joins the fight, or leaves it. Returns the answer, "" for none; undefined for any other text. */
  async command(s: GameSession, text: string): Promise<string | undefined> {
    if (!COMMAND.test(text)) return undefined;
    const guild = guildOf(this.ctx).of(s.charId);
    if (!guild) return GUILD_TEXT.noGuild;
    const p = this.w.standing(s);
    if (!p || !s.char || s.char.hp <= 0) return GUILD_TEXT.notNow;
    if (this.hunted(p)) return TEXT.fight;
    if (this.runOf(s)) {
      await this.leave(s);
      return "";
    }
    if (isCopy(p.mapId) || tradesOf(this.ctx).of(s) || duelsOf(this.ctx).of(s)) return GUILD_TEXT.notNow;
    if (guild.bossDay === today()) return TEXT.slainToday;
    if (await this.foughtToday(s.charId)) return TEXT.onceADay;
    if (!this.runs.has(guild.id)) {
      if (guild.members.find((m) => m.key === s.charId)!.rank > LOWEST_CALLER) return TEXT.onlyLeaders;
      if (this.runs.size >= MAX_RUNS) return TEXT.full;
      await this.open(guild, s.char.name);
    }
    const run = this.runs.get(guild.id);
    // Being made for another member, or the character was removed from the guild meanwhile.
    if (!run || guildOf(this.ctx).of(s.charId) !== guild) return GUILD_TEXT.notNow;
    if (!(await this.w.teleport(s, run.map.id, middle(ENTRY)))) return GUILD_TEXT.notNow;
    run.entered.add(s.charId);
    return "";
  }

  riseAt(s: GameSession): XY | undefined {
    return this.runOf(s) && middle(ENTRY);
  }

  /** Before a character is deleted: a row for it could not be written any more. */
  forget(charId: number): void {
    for (const run of this.runs.values()) run?.entered.delete(charId);
  }

  tick(now: number): void {
    if (now < this.nextTick) return;
    this.nextTick = now + TICK_MS;
    for (const run of this.runs.values()) if (run) this.attend(run, now);
  }

  private attend(run: Run, now: number): void {
    if (run.monster.dead && !run.won) this.win(run, now);
    const inside = [...this.w.viewers.keys()].filter((s) => this.w.whereabouts(s) === run.map.id);
    if (inside.length) run.emptyAt = now;
    for (const s of inside) {
      if (now < run.closesAt && guildOf(this.ctx).of(s.charId) === run.guild) continue;
      // In line with its own messages, as through a gate. Tried again every second until it has gone.
      void s.conn.enqueue("guild boss", async () => {
        if (this.w.whereabouts(s) === run.map.id) await this.leave(s);
      });
    }
    if (inside.length || (now < run.closesAt && now < run.emptyAt + EMPTY_MS)) return;
    this.runs.delete(run.guild.id);
    this.w.closeCopy(run.map.id);
    if (!run.won) guildOf(this.ctx).tellAll(run.guild, TEXT.over);
  }

  private win(run: Run, now: number): void {
    run.won = true;
    run.closesAt = Math.min(run.closesAt, now + LOOT_MS);
    const f = announce(TEXT.slain(run.guild.name, run.name), this.ctx.enc);
    for (const s of this.ctx.online.values()) if (s.phase === "world") s.send(f);
    guildOf(this.ctx).tellAll(run.guild, TEXT.blessed);
    this.write(run).catch((e: unknown) => console.error("[guild boss] win:", e));
  }

  private async write({ guild, entered }: Run): Promise<void> {
    const day = today();
    await guildOf(this.ctx).bossSlain(guild);
    const rows = [...entered].map((characterId) => ({ characterId, day }));
    if (rows.length) await this.ctx.db.insert(guildBossDays).values(rows).onConflictDoUpdate({ target: guildBossDays.characterId, set: { day } });
  }

  private async open(guild: Guild, caller: string): Promise<void> {
    this.runs.set(guild.id, undefined);
    let map: MapInstance | undefined;
    try {
      const levels = await loadMonsterLevels(this.ctx.db);
      const strongest = Math.max(...guild.members.map((m) => m.level));
      const byLevel = [...worldBosses].sort((a, b) => levels.get(a.monsterId)! - levels.get(b.monsterId)!);
      // Its strongest member decides; a guild below all of them gets the weakest.
      const boss = byLevel.findLast((b) => levels.get(b.monsterId)! <= strongest) ?? byLevel[0]!;
      map = await this.w.openCopy(ARENA_MAP, false);
      const monster = map && (await this.w.spawnOnceAt(map.id, middle(BOSS_AT), boss.monsterId, boss.drops));
      if (!map || !monster) throw new Error(`there is no map ${ARENA_MAP} or no monster ${boss.monsterId}`);
      const now = this.w.now();
      this.runs.set(guild.id, { guild, map, monster, name: boss.name, closesAt: now + LIMIT_MS, emptyAt: now, won: false, entered: new Set() });
      guildOf(this.ctx).tellAll(guild, TEXT.called(caller, boss.name, monster.level));
    } catch (e) {
      console.error("[guild boss] open:", e);
      this.runs.delete(guild.id);
      if (map) this.w.closeCopy(map.id);
    }
  }

  private async foughtToday(charId: number): Promise<boolean> {
    const rows = await this.ctx.db.select().from(guildBossDays).where(and(eq(guildBossDays.characterId, charId), eq(guildBossDays.day, today())));
    return rows.length > 0;
  }

  private runOf(s: GameSession): Run | undefined {
    const mapId = this.w.whereabouts(s);
    return [...this.runs.values()].find((r) => r?.map.id === mapId);
  }

  /** Something is after it: the way in or out is no escape. */
  private hunted(p: PlayerObject): boolean {
    return [...(this.w.loaded(p.mapId)?.objects.values() ?? [])].some((o) => o instanceof MonsterObject && !o.dead && o.target === p);
  }

  /** In a copy the character keeps the place it came from. */
  private leave(s: GameSession): Promise<boolean> {
    const { mapId, x, y } = s.char!;
    return this.w.teleport(s, mapId, { x, y });
  }
}

const services = new WeakMap<ServerContext, GuildBosses>();

export function guildBossesOf(ctx: ServerContext): GuildBosses {
  let b = services.get(ctx);
  if (!b) services.set(ctx, (b = new GuildBosses(ctx)));
  return b;
}
