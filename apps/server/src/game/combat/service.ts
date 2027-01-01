import type { Frame } from "@laxelore/protocol/framing.js";
import { encodePromote, promotedClass } from "@laxelore/protocol/promotion.js";
import { rated } from "../../config.js";
import type { ServerContext } from "../../core/context.js";
import type { GameSession } from "../../core/session.js";
import { MAX_EXP } from "../../core/stats.js";
import { announce, changeMotion, hpMp } from "../../core/wire.js";
import { worldOf, type WorldService } from "../world/service.js";
import { spaceGatesOf } from "../world/space-gates.js";
import { CELL, HOLDS, MonsterObject, PlayerObject, type Buff, type MapObject } from "../world/objects.js";
import { baseMap, dieFrame, isCopy, type XY } from "../world/wire.js";
import { GOLD, type Effect } from "../items/data.js";
import { weightOf } from "../items/inventory.js";
import { guildOf } from "../guild/index.js";
import { BOSS_ATTACK, BOSS_TIMES, customMonsters, isBoss, levelDrops, type CustomMonster } from "../monsters/index.js";
import { EACH_PERCENT, partyOf } from "../party/index.js";
import { LOOK_EVERY, TOO_STRONG, TURN_AT, TURN_EVERY, aggroCells } from "./aggro.js";
import { CAPS, Percent, bonusOf, buffsOf, cappedPace, cappedPercent, isBuff, loadBonus, percentOf, raised, reduced } from "./stats.js";
import { BOSS_RESISTS, CURES, DRAIN_EVERY, FIRST_CHANCE, Status, amountNow, barrierBurn, barrierChill, clumsiness, drainOf, nextDrain } from "./status.js";
import { combatData, type CombatData, type SkillInfo } from "./data.js";
import {
  EffectOp,
  Outcome,
  charUiFrame,
  effectFrame,
  expFrame,
  gaugeFrame,
  injuryFrame,
  levelFrame,
  monsterAttack,
  resistedFrame,
  resurrectFrame,
  skillBookFrame,
  type TargetResult,
} from "./wire.js";

export const Effects = { arrival: 19990, restoreHp: 11000, hpOverTime: 11001, restoreMp: 11010, mpOverTime: 11011, teleport: 11100 } as const;
export const ARRIVAL_MS = 3000;
/** How long who is dead may think about being revived. */
export const RISE_OFFER_MS = 60_000;
export const GAUGE_STEP = 12;
export const GAUGE_MAX = 3000;
/** In cells, on top of a skill's range: the client's place of both is a little old. */
export const REACH_SLACK = 5;
export const RESTORES: ReadonlySet<number> = new Set<number>([Effects.restoreHp, Effects.hpOverTime, Effects.restoreMp, Effects.mpOverTime]);
/** A motion the client does not know: it only takes the speeds. */
const SPEED_ONLY = 0;
const DEAD = 9;
const REGEN_EVERY = 3000;
const REGEN_SHARE = 0.05;
const OVER_TIME_EVERY = 1000;
const QUEST_ITEM_RATE = 0.4;
/** What is left of a hit when the target is a player. */
const PLAYER_DAMAGE = 0.5;
const PASSIVE = new Set([10001, 10002]);
/** Stat n of the client's message is entry n - 1. */
const SPENDABLE = ["strength", "condition", "agility", "intelligence", "wisdom"] as const;

/** What a player did or suffered: an attack, a skill that helps, a hit by a monster or a duel opponent. */
export type CombatAct = "attack" | "help" | "hurt";

interface OverTime {
  effectId: number;
  hp: boolean;
  perTick: number;
  ticks: number;
  next: number;
}

export class Fighter {
  readonly s: GameSession;
  lastBasic = 0;
  readonly ready = new Map<number, number>();
  gauge = 0;
  nextRegen = 0;
  overTime: OverTime[] = [];
  readonly effects = new Map<number, { effect: Effect; until: number }>();
  /** Stat effects and statuses by effect id; they outlast the session. */
  readonly buffs: Map<number, Buff>;
  protectedUntil = 0;
  /** The map it is on, and until when it is new there: no monster attacks it first. */
  arrived = { mapId: 0, until: 0 };
  /** A skill that would revive it, until it accepts, dies anew or `until` is over. */
  riseOffer: { casterId: number; effects: Effect[]; until: number } | undefined;

  constructor(s: GameSession, buffs: Map<number, Buff>) {
    this.s = s;
    this.buffs = buffs;
  }

  get dead(): boolean {
    return (this.s.char?.hp ?? 0) <= 0;
  }
}

/** What fights and can be fought. */
type Body = PlayerObject | MonsterObject;

export class CombatService {
  readonly ctx: ServerContext;
  readonly w: WorldService;
  readonly fighters = new Map<GameSession, Fighter>();
  private readonly monsterNext = new Map<number, number>();
  private readonly gauges = new Map<number, number>();
  /** Those with a status. */
  private readonly afflicted = new Set<MonsterObject>();
  private nextLook = 0;
  rng: () => number = Math.random;
  /** Whether `s` may hurt that player now; only a running duel says yes. */
  mayHurt: (s: GameSession, target: GameSession) => boolean = () => false;
  /** Whether a skill of `s` may help that player now; a duel says no to everybody but the player itself. */
  mayHelp: (s: GameSession, target: GameSession) => boolean = () => true;
  /** Where one who rises without a skill does so with full HP; false when it may not now, undefined for the usual way. */
  riseAt: (s: GameSession) => XY | false | undefined = () => undefined;
  readonly onAct: ((s: GameSession, act: CombatAct) => void)[] = [];
  /** After a skill was cast and had its effect, not for one that was refused. */
  readonly onCast: ((s: GameSession, code: number) => void)[] = [];

  constructor(ctx: ServerContext) {
    this.ctx = ctx;
    this.w = worldOf(ctx);
  }

  data(): Promise<CombatData> {
    return combatData(this.ctx);
  }

  fighter(s: GameSession): Fighter | undefined {
    return this.fighters.get(s);
  }

  acted(s: GameSession, act: CombatAct): void {
    const p = this.w.playerOf(s);
    // NEW: a blow, given or taken, ends stealth.
    if (act !== "help" && p?.has(Status.stealth, this.w.now())) this.end(p, this.w.now(), (b) => b.effect.id === Status.stealth);
    for (const fn of this.onAct) fn(s, act);
  }

  derived(s: GameSession) {
    return this.ctx.rules.deriveStats(s.char!);
  }

  enter(s: GameSession): void {
    const c = s.char;
    if (!c) return;
    const f = new Fighter(s, buffsOf(this.ctx, c.id));
    f.gauge = this.gauges.get(c.id) ?? 0;
    this.fighters.set(s, f);
    const now = this.w.now();
    f.nextRegen = now + REGEN_EVERY;
    s.send(gaugeFrame(c.id, f.gauge));
    for (const [id, { effect, until }] of f.buffs) {
      if (now < until) s.send(effectFrame(c.id, EffectOp.added, effect, until - now));
      else f.buffs.delete(id);
    }
    const p = this.w.playerOf(s);
    if (p) p.buffs = f.buffs;
    this.arrival(s, now);
  }

  arrival(s: GameSession, now = this.w.now()): void {
    const f = this.fighters.get(s);
    if (!f) return;
    f.protectedUntil = now + ARRIVAL_MS;
    this.addEffect(s, { id: Effects.arrival, p0: 0, p1: 0, p2: 0, ms: ARRIVAL_MS }, now);
  }

  leave(s: GameSession): void {
    const f = this.fighters.get(s);
    if (f && s.char) this.gauges.set(s.char.id, f.gauge);
    this.fighters.delete(s);
  }

  setVitals(s: GameSession, hp: number, mp: number, send = true): void {
    const c = s.char;
    if (!c) return;
    const d = this.derived(s);
    c.hp = Math.max(0, Math.min(d.maxHp, Math.round(hp)));
    c.mp = Math.max(0, Math.min(d.maxMp, Math.round(mp)));
    const p = this.w.playerOf(s);
    if (p) Object.assign(p.look, { hp: c.hp, mp: c.mp, maxHp: d.maxHp, maxMp: d.maxMp });
    if (send) s.send(hpMp(c.id, c.hp, c.mp, d.maxHp, d.maxMp));
  }

  addEffect(s: GameSession, e: Effect, now = this.w.now(), by?: GameSession): void {
    const f = this.fighters.get(s);
    const c = s.char;
    if (!f || !c) return;
    const d = this.derived(s);
    const amount = (max: number): number => amountOf(e, max);
    if (e.id === Effects.restoreHp) return this.setVitals(s, c.hp + amount(d.maxHp), c.mp);
    if (e.id === Effects.restoreMp) return this.setVitals(s, c.hp, c.mp + amount(d.maxMp));
    if (isBuff(e)) {
      const op = f.buffs.has(e.id) ? EffectOp.refreshed : EffectOp.added;
      f.buffs.set(e.id, { effect: e, until: now + e.ms, next: nextDrain(f.buffs.get(e.id), now), by });
      this.statsChanged(s, [effectFrame(c.id, op, e, e.ms)], now);
      const p = this.w.playerOf(s);
      if (p?.rooted(now)) this.w.halt(p, now);
      if (p && e.id === Status.stealth) this.lostSight(p, now);
      return;
    }
    const had = f.effects.has(e.id);
    if (e.ms > 0) f.effects.set(e.id, { effect: e, until: now + e.ms });
    s.send(effectFrame(c.id, had ? EffectOp.refreshed : EffectOp.added, e, e.ms));
    if (e.id === Effects.hpOverTime || e.id === Effects.mpOverTime) {
      const hp = e.id === Effects.hpOverTime;
      const ticks = Math.max(1, Math.round(e.ms / OVER_TIME_EVERY));
      f.overTime = f.overTime.filter((o) => o.effectId !== e.id);
      f.overTime.push({ effectId: e.id, hp, perTick: amount(hp ? d.maxHp : d.maxMp) / ticks, ticks, next: now + OVER_TIME_EVERY });
    }
  }

  private endBuffs(f: Fighter, now: number, ends: (b: Buff) => boolean): void {
    const over = [...f.buffs.values()].filter(ends);
    if (!over.length) return;
    for (const { effect } of over) f.buffs.delete(effect.id);
    this.statsChanged(f.s, over.map(({ effect }) => effectFrame(f.s.charId, EffectOp.removed, effect, 0)), now);
  }

  /** The same for monsters and players. */
  private end(o: Body, now: number, ends: (b: Buff) => boolean): void {
    if (o instanceof PlayerObject) {
      const f = this.fighters.get(o.session);
      if (f) this.endBuffs(f, now, ends);
      return;
    }
    const over = [...o.buffs.values()].filter(ends);
    if (!over.length) return;
    for (const { effect } of over) o.buffs.delete(effect.id);
    this.w.emit(o, over.map(({ effect }) => effectFrame(o.id, EffectOp.removed, effect, 0)));
    this.paceOf(o, now);
  }

  private paceOf(m: MonsterObject, now: number): void {
    const speed = cappedPace(m.pace, raised(m.pace, amountNow(m, Status.moveSpeed, now)));
    if (speed === m.moveSpeed) return;
    m.setMoveSpeed(speed, now);
    this.w.emit(m, changeMotion(m.id, SPEED_ONLY, speed, m.attackSpeed));
  }

  /** Takes away what enemies did to the player: what the cure is good for, or everything. */
  cleanse(s: GameSession, cures?: ReadonlySet<number>, now = this.w.now()): void {
    const f = this.fighters.get(s);
    if (f) this.endBuffs(f, now, (b) => b.by !== undefined && (!cures || cures.has(b.effect.id)));
  }

  private canHurt(s: GameSession, o: Body): boolean {
    return o instanceof PlayerObject ? this.mayHurt(s, o.session) : !o.dead && o.hp > 0 && this.fighters.has(s);
  }

  private inflict(by: GameSession, o: Body, e: Effect, now: number): void {
    if (!isBuff(e) || !this.canHurt(by, o)) return;
    const immune = o.has(Status.invulnerable, now) || (o instanceof MonsterObject && isBoss(o.templateId) && BOSS_RESISTS.has(e.id));
    if (immune || (e.id >= FIRST_CHANCE && !this.chance(e.p1))) {
      return this.w.emit(o, resistedFrame(o.id, e.id, immune ? 0 : 100), { self: true });
    }
    if (o instanceof PlayerObject) return this.addEffect(o.session, e, now, by);
    const op = o.buffs.has(e.id) ? EffectOp.refreshed : EffectOp.added;
    o.buffs.set(e.id, { effect: e, until: now + e.ms, next: nextDrain(o.buffs.get(e.id), now), by });
    this.afflicted.add(o);
    this.w.emit(o, effectFrame(o.id, op, e, e.ms));
    if (HOLDS.includes(e.id)) this.w.halt(o, now);
    this.paceOf(o, now);
  }

  /** What comes with a player's blow. After its frame: the client keeps these until it shows the blow. */
  landed(s: GameSession, o: Body, value: number, effects: Effect[], now: number): void {
    const p = this.w.playerOf(s);
    if (!p || !this.canHurt(s, o)) return;
    this.struck(p, o, value, now);
    for (const e of effects) this.inflict(s, o, e, now);
  }

  private struck(from: Body, o: Body, value: number, now: number): void {
    if (value <= 0) return;
    this.end(o, now, (b) => b.effect.id === Status.sleep);
    if (!(o instanceof PlayerObject)) return;
    for (const { effect: e, until } of [...o.buffs.values()]) {
      if (now >= until) continue;
      if (e.id === Status.reflect) this.injure(from, o.session, Math.round((value * Math.min(CAPS.reflect, e.p1)) / 100), now);
      else if (e.id === Status.fireBarrier && this.chance(e.p1)) this.inflict(o.session, from, barrierBurn(e), now);
      else if (e.id === Status.iceBarrier) this.inflict(o.session, from, barrierChill(e), now);
    }
  }

  /** Damage that is no blow. It leaves a player 1 HP: only a duel opponent or a skill of its own can do it to one. */
  private injure(o: Body, by: GameSession | undefined, amount: number, now: number): void {
    if ((by && !this.canHurt(by, o)) || o.has(Status.invulnerable, now)) return;
    if (o instanceof PlayerObject) {
      const c = o.session.char;
      const value = Math.min(amount, (c?.hp ?? 0) - 1);
      if (!c || value < 1) return;
      this.setVitals(o.session, c.hp - value, c.mp, false);
      this.w.emit(o, injuryFrame(o.id, value, c.hp, c.mp), { self: true });
      if (by) this.acted(o.session, "hurt");
    } else {
      // Taken off the map without dying, as by a GM.
      if (!by || amount < 1 || this.w.loaded(o.mapId)?.objects.get(o.id) !== o) return;
      const value = this.wound(by, o, amount);
      this.w.emit(o, injuryFrame(o.id, value, o.hp, o.mp));
      if (o.hp === 0) this.killed(by, o, now).catch((e: unknown) => console.error("[combat] kill without a blow:", e));
    }
    this.end(o, now, (b) => b.effect.id === Status.sleep);
  }

  /** Takes the HP and remembers who did it; returns how much it was. */
  private wound(s: GameSession, m: MonsterObject, amount: number): number {
    const value = Math.min(amount, m.hp);
    m.hp -= value;
    const by = this.w.playerOf(s);
    if (by) m.hurt.set(by, (m.hurt.get(by) ?? 0) + value);
    return value;
  }

  private drain(o: Body, now: number): void {
    for (const b of [...o.buffs.values()]) {
      const each = drainOf(b.effect);
      if (!each) continue;
      const amount = b.by && o instanceof PlayerObject ? Math.max(1, Math.round(each * PLAYER_DAMAGE)) : each;
      // The 1 ms makes up for rounding, or the last one could be missed.
      for (; b.next <= Math.min(now, b.until) + 1; b.next += DRAIN_EVERY) this.injure(o, b.by, amount, now);
    }
  }

  /** Whoever is after the player gives up. */
  private lostSight(p: PlayerObject, now: number): void {
    for (const o of this.w.loaded(p.mapId)?.objects.values() ?? []) if (o instanceof MonsterObject && o.target === p) this.w.release(o, now);
  }

  /** Shows the frames to everybody who sees the player, and what the change makes of its stats. */
  statsChanged(s: GameSession, frames: Frame[], now: number): void {
    const c = s.char;
    const p = this.w.playerOf(s);
    if (!c || !p) return;
    this.setVitals(s, c.hp, c.mp, false);
    const d = this.derived(s);
    frames.push(hpMp(c.id, c.hp, c.mp, d.maxHp, d.maxMp));
    if (d.moveSpeed !== p.look.moveSpeed || d.attackSpeed !== p.look.attackSpeed) {
      p.setMoveSpeed(d.moveSpeed, now);
      p.look.attackSpeed = d.attackSpeed;
      frames.push(changeMotion(c.id, SPEED_ONLY, d.moveSpeed, d.attackSpeed));
    }
    this.w.emit(p, frames, { self: true });
    weightOf(this.ctx, c.id).then(
      (weight) => this.fighters.has(s) && s.send(charUiFrame(c, this.derived(s), weight)),
      (e: unknown) => console.error("[combat] stats after a buff:", e),
    );
  }

  /**
   * Whom a skill that helps players reaches; undefined for any other skill. `chosen` is all that is taken from the client,
   * and it has to be a living player, or a dead one for a skill that revives, on the same map within the skill's range.
   */
  helped(s: GameSession, info: SkillInfo, chosen: number | undefined, now: number): GameSession[] | undefined {
    const p = this.w.standing(s);
    if (!p) return undefined;
    const here = p.at(now);
    if (info.target === "self") return [s];
    if (info.target === "party") return partyOf(this.ctx).sharers(s, p.mapId, here, now, info.areaCells).filter((o) => this.mayHelp(s, o));
    const revives = info.target === "dead";
    if (info.target !== "ally" && !revives) return undefined;
    const o = chosen === undefined ? p : this.w.object(chosen);
    if (!(o instanceof PlayerObject) || o.mapId !== p.mapId || (o.session.char?.hp ?? 0) <= 0 !== revives || !this.mayHelp(s, o.session)) return [];
    const at = o.at(now);
    return Math.hypot(at.x - here.x, at.y - here.y) <= (info.rangeCells + REACH_SLACK) * CELL ? [o.session] : [];
  }

  /** Effects without a rule here are left out, so no icon shows for them. */
  help(s: GameSession, info: SkillInfo, now: number, casterId: number): void {
    if (info.target === "dead") {
      const f = this.fighters.get(s);
      if (!f || !s.char) return;
      // The client asks its player and answers with the same message.
      f.riseOffer = { casterId, effects: info.effects, until: now + RISE_OFFER_MS };
      return s.send(resurrectFrame(s.char.id, 3, 0, s.char.mp, s.char.exp, baseMap(this.w.playerOf(s)?.mapId ?? s.char.mapId), casterId));
    }
    for (const e of info.effects) {
      const cures = CURES[e.id];
      if (cures) this.cleanse(s, cures, now);
      else if (isBuff(e) || RESTORES.has(e.id)) this.addEffect(s, e, now);
    }
  }

  tick(now: number): void {
    if (now >= this.nextLook) {
      this.nextLook = now + LOOK_EVERY;
      for (const f of this.fighters.values()) this.lookAround(f, now);
    }
    for (const m of this.afflicted) {
      this.drain(m, now);
      if (!m.dead) this.end(m, now, (b) => now >= b.until);
      if (m.dead || !m.buffs.size) this.afflicted.delete(m);
    }
    for (const f of this.fighters.values()) {
      const c = f.s.char;
      if (!c || f.s.phase !== "world") continue;
      for (const [id, { effect, until }] of f.effects) {
        if (now < until) continue;
        f.effects.delete(id);
        f.s.send(effectFrame(c.id, EffectOp.removed, effect, 0));
      }
      const p = this.w.playerOf(f.s);
      if (p && !f.dead) this.drain(p, now);
      this.endBuffs(f, now, (b) => now >= b.until);
      if (f.dead) continue;
      let hp = c.hp;
      let mp = c.mp;
      for (const o of f.overTime) {
        while (o.ticks > 0 && now >= o.next) {
          if (o.hp) hp += o.perTick;
          else mp += o.perTick;
          o.ticks--;
          o.next += OVER_TIME_EVERY;
        }
      }
      f.overTime = f.overTime.filter((o) => o.ticks > 0);
      if (now >= f.nextRegen) {
        f.nextRegen = now + REGEN_EVERY;
        const d = this.derived(f.s);
        const b = bonusOf(this.ctx, c.id);
        const regen = (max: number, percent: number, flat = 0): number => Math.max(1, raised(max * REGEN_SHARE, percent) + flat);
        if (hp < d.maxHp) hp += regen(d.maxHp, percentOf(b, Percent.hpRegen), b?.hpRegen);
        if (mp < d.maxMp) mp += regen(d.maxMp, percentOf(b, Percent.mpRegen), b?.mpRegen);
      }
      if (Math.round(hp) !== c.hp || Math.round(mp) !== c.mp) this.setVitals(f.s, hp, mp);
    }
  }


  /** Of a bow or a spear the ranged attack, of anything else the melee one. */
  weaponAttack(s: GameSession): [number, number] {
    const d = this.derived(s);
    return bonusOf(this.ctx, s.char!.id)?.shoots ? d.rangedAttack : d.meleeAttack;
  }

  hit(s: GameSession, target: MapObject, extra: number, magic = false, basic = false): TargetResult {
    if (target instanceof PlayerObject && this.mayHurt(s, target.session)) return this.hitPlayer(s, target, extra, magic, basic);
    if (!(target instanceof MonsterObject) || target.dead) return untouched(target);
    const by = this.w.playerOf(s);
    if (by && this.chance(clumsiness(by, this.w.now()))) return { ...untouched(target), outcome: Outcome.miss };
    const swing = this.swing(s, target.stats?.def ?? target.level - 1, extra, magic, basic);
    const value = this.wound(s, target, swing.value);
    return { objectId: target.id, outcome: swing.outcome, value, hp: target.hp, mp: target.mp };
  }

  /** Armour and evasion count as against a monster. It leaves 1 HP: nobody dies in a duel. */
  private hitPlayer(s: GameSession, target: PlayerObject, extra: number, magic: boolean, basic: boolean): TargetResult {
    const { session } = target;
    const c = session.char!;
    const now = this.w.now();
    if (target.has(Status.invulnerable, now)) return { objectId: target.id, outcome: Outcome.block, value: 0, hp: c.hp, mp: c.mp };
    const b = bonusOf(this.ctx, c.id);
    const by = this.w.playerOf(s);
    const missed = this.chance(cappedPercent(b, "evasion") + (by ? clumsiness(by, now) : 0));
    const swing = missed ? { value: 0, outcome: Outcome.miss } : this.swing(s, Math.floor(this.derived(session).defense / 2), extra, magic, basic);
    let { value } = swing;
    if (!missed) {
      value = reduced(b, value * PLAYER_DAMAGE);
      value = Math.min(Math.max(1, value), Math.max(0, c.hp - 1));
      this.setVitals(session, c.hp - value, c.mp);
      this.acted(session, "hurt");
    }
    return { objectId: target.id, outcome: swing.outcome, value, hp: c.hp, mp: c.mp };
  }

  private swing(s: GameSession, defense: number, extra: number, magic: boolean, basic: boolean): { value: number; outcome: number } {
    const b = s.char ? bonusOf(this.ctx, s.char.id) : undefined;
    const [lo, hi] = magic ? this.derived(s).magicAttack : this.weaponAttack(s);
    const strike = (): number => {
      const roll = lo + Math.floor(this.rng() * (hi - lo + 1));
      return Math.max(1, raised(Math.round(roll * (0.83 + this.rng() * 0.23)) + extra + (b?.damage ?? 0) - defense, percentOf(b, Percent.damage)));
    };
    let value = strike();
    // Two strikes in one answer: the client swings twice for it, after a basic attack only.
    const combo = basic && this.chance(cappedPercent(b, "combo"));
    if (combo) value += strike();
    const critical = this.chance(Math.min(CAPS.critical, 10 + (b?.critical ?? 0)));
    if (critical) value = Math.round(value * 1.45);
    return { value, outcome: combo ? Outcome.combo : critical ? Outcome.critical : Outcome.hit };
  }

  private chance(percent: number): boolean {
    return percent > 0 && this.rng() < percent / 100;
  }

  provoke(m: MonsterObject, by: PlayerObject): void {
    if (!m.dead && !PASSIVE.has(m.templateId) && !m.target && this.w.now() >= m.calmUntil) this.w.chase(m, by, 1.5 * CELL);
  }

  /** The living player on its map who hurt it most and whom it sees. */
  worst(m: MonsterObject): PlayerObject | undefined {
    const here = this.w.loaded(m.mapId);
    const there = [...m.hurt].filter(([p]) => here?.objects.get(p.id) === p && (p.session.char?.hp ?? 0) > 0 && !p.has(Status.stealth, this.w.now()));
    return there.sort((a, b) => b[1] - a[1])[0]?.[0];
  }

  /** What the monsters near the player make of it: some attack first, and those in a fight may turn to who hurts them more. */
  private lookAround(f: Fighter, now: number): void {
    const p = this.w.standing(f.s);
    const here = p && this.w.loaded(p.mapId);
    if (!here || !f.s.char || f.dead) return;
    if (f.arrived.mapId !== here.id) f.arrived = { mapId: here.id, until: now + ARRIVAL_MS };
    const safe = now < Math.max(f.arrived.until, f.protectedUntil) || p.has(Status.stealth, now);
    const at = p.at(now);
    for (const m of here.near(at)) {
      if (!(m instanceof MonsterObject) || m.dead) continue;
      if (m.target) {
        if (!m.hurt.size || now < m.nextTurn) continue;
        m.nextTurn = now + TURN_EVERY;
        const worst = this.worst(m);
        const present = m.target instanceof PlayerObject ? (m.hurt.get(m.target) ?? 0) : 0;
        if (worst && worst !== m.target && m.hurt.get(worst)! >= TURN_AT * present) this.w.chase(m, worst);
        continue;
      }
      const cells = m.home.aggro ?? aggroCells(m.templateId);
      // One with an anchor is on its way back from a chase.
      if (!cells || safe || m.held || m.anchor || f.s.char.level - m.level >= TOO_STRONG) continue;
      const q = m.at(now);
      if (Math.hypot(q.x - at.x, q.y - at.y) <= cells * CELL) this.w.chase(m, p);
    }
  }

  async killed(s: GameSession, m: MonsterObject, now = this.w.now()): Promise<void> {
    const c = s.char;
    if (!c) return;
    const at = m.at(now);
    const parties = partyOf(this.ctx);
    const sharers = parties.sharers(s, m.mapId, at, now);
    this.w.killMonster(m, c.id, now);
    this.monsterNext.delete(m.id);
    const custom = m.stats;
    const { expRate, goldRate } = this.ctx.config;
    const guilds = guildOf(this.ctx);
    const share = (o: GameSession): Promise<void> => this.gainExp(o, rated(expShare(killExp(o.char!.level, m), sharers.length), expRate * guilds.blessing(o.charId)), true);
    // Not waited for: another member's slow or failed save must not hold up the killer's drops.
    for (const o of sharers) if (o !== s) share(o).catch((e: unknown) => console.error("[combat] party exp:", e));
    await share(s);
    const drop = (itemId: number, count: number): number => {
      const { ownerId, partyId } = parties.lootFor(s, sharers, itemId === GOLD);
      this.w.dropItem(m.mapId, at, itemId, count, ownerId, now, partyId);
      return ownerId;
    };
    const times = isBoss(m.templateId) ? BOSS_TIMES : 1;
    const [least, most] = custom?.gold ?? [m.level * 5 * times, m.level * 10 * times];
    const gold = rated(Math.round(least + this.rng() * (most - least)), goldRate * guilds.blessing(c.id));
    if (gold > 0) drop(GOLD, gold);
    // Private copies (crypt, guild boss) keep the rates of their data.
    const dropRate = isCopy(m.mapId) ? 1 : this.ctx.config.dropRate;
    const drops = custom?.drops.map((d) => ({ ...d, rate: d.rate * dropRate })) ?? ((await this.data()).drops.get(m.templateId) ?? []).map((itemId) => ({ itemId, rate: QUEST_ITEM_RATE }));
    for (const { itemId, rate } of drops) {
      if (this.rng() < rate) drop(itemId, 1);
    }
    const usual = custom ? [] : levelDrops(m.level).map((d) => ({ ...d, rate: d.rate * times }));
    for (const { itemId, rate, name, announce: rare } of [...usual, ...(m.home.loot ?? [])]) {
      if (this.rng() >= rate * dropRate) continue;
      const ownerId = drop(itemId, 1);
      if (rare) this.tellRareDrop(sharers.find((o) => o.charId === ownerId) ?? s, name);
    }
  }

  private tellRareDrop(owner: GameSession, item: string): void {
    if (!owner.char) return;
    const f = announce(`Rare drop for ${owner.char.name}: ${item}`, this.ctx.enc);
    for (const o of new Set([owner, ...(partyOf(this.ctx).online(owner) ?? []), ...(guildOf(this.ctx).online(owner) ?? [])])) o.send(f);
  }

  async gainExp(s: GameSession, amount: number, fromKill: boolean): Promise<void> {
    const c = s.char;
    if (!c || amount <= 0) return;
    // In the save queue: a quest reward being committed would otherwise overwrite this exp.
    // Nothing is awaited before it, so the save of a player who leaves now comes later and has the exp.
    const wasClass = c.classId;
    const leveled = await this.ctx.saves.run(c.id, async () => {
      const data = await this.data();
      c.exp = Math.min(MAX_EXP, c.exp + amount);
      s.send(expFrame(c.id, c.exp, fromKill));
      const was = c.level;
      while (c.level < data.exp.length && c.exp >= data.expFor(c.level + 1)) {
        c.level++;
        c.statPoints += 5;
        c.skillPoints += 1;
      }
      c.classId = promotedClass(c.classId, c.level);
      // Who died meanwhile stays dead: with HP it could not revive.
      if (c.level !== was && c.hp > 0) {
        const { maxHp, maxMp } = this.ctx.rules.deriveStats(c);
        Object.assign(c, { hp: maxHp, mp: maxMp });
      }
      return c.level !== was;
    });
    if (!leveled) return;
    const d = this.ctx.rules.deriveStats(c);
    this.ctx.saves.saveSoon(c);
    const p = this.w.playerOf(s);
    if (p) Object.assign(p.look, { classId: c.classId, level: c.level, hp: c.hp, mp: c.mp, maxHp: d.maxHp, maxMp: d.maxMp });
    const frames: Frame[] = [
      levelFrame(c.id, c.level, { exp: c.exp, statPoints: c.statPoints }),
      charUiFrame(c, d, await weightOf(this.ctx, c.id)),
      hpMp(c.id, c.hp, c.mp, d.maxHp, d.maxMp),
      skillBookFrame(c.id, c.skills, c.skillPoints),
      ...(c.classId !== wasClass ? [encodePromote(c.id, c.classId)] : []),
    ];
    s.sendAll(frames);
    if (p) this.w.emit(p, [levelFrame(c.id, c.level), hpMp(c.id, c.hp, c.mp, d.maxHp, d.maxMp)], { except: s });
  }

  /** One point raises a stat by one; false when the request is not allowed, with nothing changed. */
  async spendStat(s: GameSession, stat: number, count: number): Promise<boolean> {
    const key = SPENDABLE[stat - 1];
    if (!s.char || !key || count < 1) return false;
    return this.ctx.saves.transact(s.char, async ({ c }) => {
      if (c.statPoints < count) return false;
      c[key] += count;
      c.statPoints -= count;
      return true;
    });
  }

  /** After the base stats changed: they decide the derived ones and whether worn items count. */
  async refreshStats(s: GameSession): Promise<void> {
    const c = s.char;
    if (!c) return;
    await loadBonus(this.ctx, c);
    s.send(charUiFrame(c, this.derived(s), await weightOf(this.ctx, c.id)));
    this.setVitals(s, c.hp, c.mp);
  }

  monsterReached(m: MonsterObject, target: MapObject, now: number): void {
    if (!(target instanceof PlayerObject) || m.dead) return;
    const f = this.fighters.get(target.session);
    const c = target.session.char;
    if (!f || !c || f.dead) return this.w.release(m, now);
    if (now < (this.monsterNext.get(m.id) ?? 0) || now < f.protectedUntil) return;
    this.monsterNext.set(m.id, now + m.attackSpeed);
    const b = bonusOf(this.ctx, c.id);
    const blocked = target.has(Status.invulnerable, now);
    if (blocked || this.chance(cappedPercent(b, "evasion") + clumsiness(m, now))) {
      const missed = { objectId: target.id, outcome: blocked ? Outcome.block : Outcome.miss, value: 0, hp: c.hp, mp: c.mp };
      return this.w.emit(m, monsterAttack(m.id, m.hp, m.mp, m.at(now), missed));
    }
    const d = this.derived(target.session);
    const atk = m.stats?.atk ?? (4 + 3 * m.level) * (isBoss(m.templateId) ? BOSS_ATTACK : 1);
    let value = Math.max(1, Math.round(atk * (0.85 + this.rng() * 0.2)) - Math.floor(d.defense / 2));
    const critical = this.chance(Math.min(CAPS.critical, 5 + amountNow(m, Status.critical, now)));
    if (critical) value = Math.round(value * 1.45);
    value = Math.max(1, reduced(b, value));
    value = Math.min(value, c.hp);
    this.setVitals(target.session, c.hp - value, c.mp, false);
    const result = { objectId: target.id, outcome: critical ? Outcome.critical : Outcome.hit, value, hp: c.hp, mp: c.mp };
    this.w.emit(m, monsterAttack(m.id, m.hp, m.mp, m.at(now), result));
    target.session.send(hpMp(c.id, c.hp, c.mp, d.maxHp, d.maxMp));
    this.acted(target.session, "hurt");
    if (c.hp === 0) this.die(target.session, m.id, now);
    else {
      spaceGatesOf(this.ctx).stop(target.session, "hit");
      this.struck(m, target, value, now);
    }
  }

  /** A blow that no dice decide, such as the signs of a crypt boss; it cannot be evaded, only taken less of. */
  strike(s: GameSession, from: MonsterObject, amount: number, now: number): void {
    const c = s.char;
    const p = this.w.standing(s);
    if (!c || !p || c.hp <= 0 || p.has(Status.invulnerable, now)) return;
    const b = bonusOf(this.ctx, c.id);
    const value = Math.min(c.hp, Math.max(1, reduced(b, amount)));
    this.setVitals(s, c.hp - value, c.mp, false);
    this.w.emit(p, injuryFrame(p.id, value, c.hp, c.mp), { self: true });
    this.acted(s, "hurt");
    if (c.hp === 0) this.die(s, from.id, now);
    else this.end(p, now, (b) => b.effect.id === Status.sleep);
  }

  die(s: GameSession, killerId: number, now = this.w.now()): void {
    const c = s.char;
    const p = this.w.playerOf(s);
    if (!c || !p) return;
    c.state = DEAD;
    spaceGatesOf(this.ctx).stop(s, "dead");
    const f = this.fighters.get(s);
    if (f) Object.assign(f, { overTime: [], riseOffer: undefined });
    this.w.emit(p, dieFrame(p.id, killerId), { self: true });
    if (f) this.endBuffs(f, now, () => true);
    const here = this.w.loaded(p.mapId);
    for (const o of here?.objects.values() ?? []) if (o instanceof MonsterObject && o.target === p) this.w.release(o, now);
  }
}

/** What a player of that level gets alone: less for each level more than five above the monster. */
export function killExp(level: number, m: Pick<MonsterObject, "level" | "templateId"> & { stats?: Pick<CustomMonster, "exp"> }): number {
  const gap = level - m.level;
  const base = (m.stats ?? customMonsters.get(m.templateId))?.exp ?? (10 + 5 * m.level + m.level ** 2) * (isBoss(m.templateId) ? BOSS_TIMES : 1);
  return Math.max(1, Math.round(base * (gap > 5 ? Math.max(0.1, 1 - 0.1 * (gap - 5)) : 1)));
}

export const expShare = (solo: number, sharing: number): number => Math.max(1, Math.floor((solo * EACH_PERCENT[sharing - 1]!) / 100));

/** An effect's flat amount, or its percentage of the maximum. */
export const amountOf = (e: Effect, max: number): number => (e.p0 === 1 ? e.p1 : Math.round((max * e.p1) / 100));

export function untouched(o: MapObject): TargetResult {
  const v = o instanceof MonsterObject ? { hp: o.hp, mp: o.mp } : o instanceof PlayerObject ? { hp: o.look.hp, mp: o.look.mp } : { hp: 0, mp: 0 };
  return { objectId: o.id, outcome: Outcome.none, value: 0, ...v };
}

const services = new WeakMap<ServerContext, CombatService>();

export function combatOf(ctx: ServerContext): CombatService {
  let c = services.get(ctx);
  if (!c) services.set(ctx, (c = new CombatService(ctx)));
  return c;
}
