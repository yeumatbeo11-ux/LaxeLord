import { eq, sql } from "drizzle-orm";
import { DuelEndReason, DuelFlag, decodeDuelFlags, type DuelEndReasonCode, type DuelSetup } from "@laxelore/protocol/duel.js";
import { HandshakeResult, HandshakeStage, HandshakeType } from "@laxelore/protocol/party.js";
import type { ServerContext } from "../../core/context.js";
import { withinLimit } from "../../core/rate.js";
import { characters } from "../../core/schema.js";
import type { GameSession } from "../../core/session.js";
import { clean } from "../../core/text.js";
import { announce, hpMp } from "../../core/wire.js";
import { combatOf } from "../combat/service.js";
import { gatherersOf } from "../craft/gather.js";
import { mountsOf } from "../mounts/service.js";
import { Invitations, type Terms } from "../party/index.js";
import { tradesOf } from "../trade/service.js";
import { CELL } from "../world/objects.js";
import { worldOf } from "../world/service.js";
import { spaceGatesOf } from "../world/space-gates.js";
import { baseMap, type XY } from "../world/wire.js";
import { AREA_CELLS, AWAY_MS, COUNTDOWN_MS, INFOS, LEVELS_APART, LIMIT_MS, MOST_ROUNDS, NO_DUELS, PAUSE_MS, TEXT } from "./data.js";
import { duelRecords } from "./schema.js";
import { endFrame, infoFrame, newsFrame, startFrame } from "./wire.js";

interface Side {
  s: GameSession;
  /** What it gets back at the end. */
  before: { hp: number; mp: number };
  wins: number;
  /** Outside the area: when that loses the duel. */
  awayUntil: number | undefined;
}

export interface Duel {
  sides: [Side, Side];
  setup: DuelSetup;
  mapId: number;
  middle: XY;
  round: number;
  /** Both can hurt each other from `fightAt` to `endAt`, until one is `beaten`. Both are Infinity in the pause before `nextAt`. */
  fightAt: number;
  endAt: number;
  nextAt: number;
  beaten: Side | undefined;
}

const seconds = (ms: number): number => (Number.isFinite(ms) ? ms / 1000 : 0);

export class DuelService {
  readonly invites: Invitations;
  private readonly ctx: ServerContext;
  private readonly duels = new Map<GameSession, Duel>();

  constructor(ctx: ServerContext) {
    this.ctx = ctx;
    this.invites = new Invitations(ctx, HandshakeType.duel, (s, to, h) => this.mayAsk(s, to, h));
  }

  of(s: GameSession): Duel | undefined {
    return this.duels.get(s);
  }

  /** The one place that lets a player hurt another. */
  mayHurt(s: GameSession, target: GameSession): boolean {
    const duel = this.of(s);
    const now = worldOf(this.ctx).now();
    return duel !== undefined && s !== target && this.of(target) === duel && !duel.beaten && now >= duel.fightAt && now < duel.endAt;
  }

  /** Who is in a duel has only its own skills to help it. */
  mayHelp(s: GameSession, target: GameSession): boolean {
    return s === target || !this.of(target);
  }

  private mayAsk(s: GameSession, to: GameSession, { stage, bet, flags }: Terms): number {
    if (this.of(s) || this.of(to)) return HandshakeResult.inDuel;
    const trades = tradesOf(this.ctx);
    if (trades.of(s) || trades.of(to)) return HandshakeResult.trading;
    const w = worldOf(this.ctx);
    const [p, q] = [w.standing(s), w.standing(to)];
    if (!p || !q || p.mapId !== q.mapId || s.char!.hp <= 0 || to.char!.hp <= 0) return HandshakeResult.notFound;
    const now = w.now();
    const [at, other] = [p.at(now), q.at(now)];
    if (Math.hypot(at.x - other.x, at.y - other.y) > AREA_CELLS * CELL) return HandshakeResult.notFound;
    // The client says nothing for this result: it expects the reason as an announcement.
    const refuse = (why: string): number => {
      s.send(announce(why, this.ctx.enc));
      return HandshakeResult.levelTooLow;
    };
    if (NO_DUELS.has(baseMap(p.mapId))) return refuse(TEXT.notHere);
    if (stage === HandshakeStage.duelQuery) return HandshakeResult.none;
    if (bet > 0 || flags & DuelFlag.bet) return refuse(TEXT.noBets);
    if (decodeDuelFlags(flags)?.kind !== "practice" && Math.abs(s.char!.level - to.char!.level) > LEVELS_APART) return refuse(TEXT.levels);
    return HandshakeResult.none;
  }

  /** On the terms the other one said yes to, whatever the client writes now. False when there was no yes, or it cannot be any more. */
  start(s: GameSession): boolean {
    const invite = this.invites.take(s);
    const setup = invite && decodeDuelFlags(invite.flags);
    if (!invite || !setup || this.mayAsk(s, invite.to, { stage: HandshakeStage.ask, bet: invite.bet, flags: invite.flags })) return false;
    const w = worldOf(this.ctx);
    const now = w.now();
    const [p, q] = [w.standing(s)!, w.standing(invite.to)!];
    const [a, b] = [p.at(now), q.at(now)];
    const side = (o: GameSession): Side => ({ s: o, before: { hp: o.char!.hp, mp: o.char!.mp }, wins: 0, awayUntil: undefined });
    const duel: Duel = {
      ...{ sides: [side(s), side(invite.to)], setup, mapId: p.mapId, middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } },
      ...{ round: 0, fightAt: Infinity, endAt: Infinity, nextAt: Infinity, beaten: undefined },
    };
    for (const [me, other] of [[s, q], [invite.to, p]] as const) {
      this.duels.set(me, duel);
      mountsOf(this.ctx).end(me, "busy");
      spaceGatesOf(this.ctx).stop(me, "stopped");
      gatherersOf(this.ctx).stop(me);
      me.send(startFrame(me.charId, other.id));
    }
    this.beginRound(duel, now);
    return true;
  }

  giveUp(s: GameSession): void {
    this.lose(s, DuelEndReason.gaveUp);
  }

  leave(s: GameSession): void {
    this.invites.leave(s);
    this.lose(s, DuelEndReason.offline);
  }

  /** After a hit by the opponent or a monster. */
  hurt(s: GameSession): void {
    const duel = this.of(s);
    // The round ends with the next tick, after everybody has seen the hit.
    if (duel && s.char!.hp === 1 && duel.fightAt <= worldOf(this.ctx).now()) duel.beaten ??= duel.sides.find((x) => x.s === s);
  }

  tick(now: number): void {
    for (const duel of new Set(this.duels.values())) {
      // Only a monster can have done that.
      if (!duel.beaten && duel.sides.some(({ s }) => s.char!.hp <= 0)) this.finish(duel, undefined, DuelEndReason.normal);
      else if (this.insideArea(duel, now)) this.goOn(duel, now);
    }
  }

  /** False once the duel is over because somebody stayed away. */
  private insideArea(duel: Duel, now: number): boolean {
    const w = worldOf(this.ctx);
    for (const x of duel.sides) {
      const p = w.standing(x.s);
      const at = p?.mapId === duel.mapId ? p.at(now) : undefined;
      if (at && Math.hypot(at.x - duel.middle.x, at.y - duel.middle.y) <= AREA_CELLS * CELL) {
        x.awayUntil = undefined;
        continue;
      }
      if (!at || now >= (x.awayUntil ?? Infinity)) {
        this.lose(x.s, DuelEndReason.leftArea);
        return false;
      }
      if (x.awayUntil !== undefined) continue;
      x.awayUntil = now + AWAY_MS;
      x.s.send(newsFrame({ t: "away", left: seconds(AWAY_MS) }));
    }
    return true;
  }

  private goOn(duel: Duel, now: number): void {
    const [a, b] = duel.sides;
    if (now >= duel.nextAt) this.beginRound(duel, now);
    else if (duel.beaten) this.endRound(duel, duel.beaten === a ? b : a, now);
    else if (now >= duel.endAt) {
      const [x, y] = [this.health(a), this.health(b)];
      this.endRound(duel, x === y ? undefined : x > y ? a : b, now);
    }
  }

  private health({ s }: Side): number {
    return s.char!.hp / combatOf(this.ctx).derived(s).maxHp;
  }

  private beginRound(duel: Duel, now: number): void {
    const limit = duel.setup.time === "limit" ? LIMIT_MS : Infinity;
    duel.round++;
    duel.fightAt = now + COUNTDOWN_MS;
    duel.endAt = duel.fightAt + limit;
    duel.nextAt = Infinity;
    duel.beaten = undefined;
    for (const x of duel.sides) {
      this.setVitals(x.s, Infinity, Infinity);
      const rounds = duel.setup.wins === 2 ? MOST_ROUNDS : 1;
      x.s.send(newsFrame({ t: "round", ...this.score(duel, x), rounds, count: seconds(COUNTDOWN_MS), limit: seconds(limit), bet: 0 }));
    }
  }

  private endRound(duel: Duel, winner: Side | undefined, now: number): void {
    const { sides, setup } = duel;
    if (setup.wins === 1) return this.finish(duel, winner, DuelEndReason.normal);
    if (winner) winner.wins++;
    const over = winner?.wins === setup.wins || duel.round === MOST_ROUNDS;
    for (const x of sides) {
      const won = !winner ? 0 : winner === x ? 1 : -1;
      x.s.send(newsFrame({ t: "roundEnd", ...this.score(duel, x), won, next: over ? 0 : seconds(PAUSE_MS + COUNTDOWN_MS) }));
    }
    const [a, b] = sides;
    if (over) return this.finish(duel, a.wins === b.wins ? undefined : a.wins > b.wins ? a : b, DuelEndReason.normal);
    duel.fightAt = duel.endAt = Infinity;
    duel.beaten = undefined;
    duel.nextAt = now + PAUSE_MS;
  }

  private score({ round, sides: [a, b] }: Duel, me: Side): { round: number; wins: number; losses: number } {
    return { round, wins: me.wins, losses: (me === a ? b : a).wins };
  }

  private lose(s: GameSession, reason: DuelEndReasonCode): void {
    const duel = this.of(s);
    if (duel) this.finish(duel, duel.sides.find((x) => x.s !== s), reason);
  }

  private finish(duel: Duel, winner: Side | undefined, reason: DuelEndReasonCode): void {
    for (const { s } of duel.sides) this.duels.delete(s);
    for (const { s, before } of duel.sides) {
      // Whom a monster killed stays dead.
      if (s.char!.hp > 0) this.setVitals(s, before.hp, before.mp);
      s.send(endFrame(s.charId, reason, winner?.s.charId ?? 0));
    }
    const loser = duel.sides.find((x) => x !== winner);
    if (!winner || !loser || duel.setup.kind === "practice") return;
    this.record(winner.s.charId, loser.s.charId).catch((e: unknown) => console.error("[duels] record:", e));
  }

  private setVitals(s: GameSession, hp: number, mp: number): void {
    const combat = combatOf(this.ctx);
    combat.cleanse(s);
    combat.setVitals(s, hp, mp);
    const p = worldOf(this.ctx).playerOf(s);
    const c = s.char!;
    const { maxHp, maxMp } = combat.derived(s);
    if (p) worldOf(this.ctx).emit(p, hpMp(c.id, c.hp, c.mp, maxHp, maxMp));
  }

  private async record(winnerId: number, loserId: number): Promise<void> {
    await this.ctx.db
      .insert(duelRecords)
      .values([{ characterId: winnerId, wins: 1, losses: 0 }, { characterId: loserId, wins: 0, losses: 1 }])
      .onConflictDoUpdate({
        target: duelRecords.characterId,
        set: { wins: sql`${duelRecords.wins} + excluded.wins`, losses: sql`${duelRecords.losses} + excluded.losses` },
      });
  }

  /** False for an unknown name. */
  async info(s: GameSession, asked: string): Promise<boolean> {
    const name = clean(asked);
    if (!name || !withinLimit(s, "duels.info", INFOS)) return false;
    const [row] = await this.ctx.db
      .select({ key: characters.id, name: characters.name, wins: duelRecords.wins, losses: duelRecords.losses })
      .from(characters)
      .leftJoin(duelRecords, eq(duelRecords.characterId, characters.id))
      .where(sql`lower(${characters.name}) = lower(${name})`)
      .limit(1);
    if (!row) return false;
    const [wins, losses] = [row.wins ?? 0, row.losses ?? 0];
    const winRate = Math.round((100 * wins) / Math.max(1, wins + losses));
    s.send(infoFrame(s.charId, { key: row.key, name: row.name, wins, losses, winRate, points: 0 }, this.ctx.enc));
    return true;
  }
}

const services = new WeakMap<ServerContext, DuelService>();

export function duelsOf(ctx: ServerContext): DuelService {
  let d = services.get(ctx);
  if (!d) services.set(ctx, (d = new DuelService(ctx)));
  return d;
}
