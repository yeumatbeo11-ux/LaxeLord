import { MAX_AREA_TARGETS } from "@laxelore/protocol/combat-rules.js";
import type { Reader } from "@laxelore/protocol/reader.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { ClientMessage } from "@laxelore/protocol/ids.js";
import { ItemMessage } from "@laxelore/protocol/item-codec.js";
import { ProcessRequest } from "@laxelore/protocol/wire.js";
import type { ServerContext } from "../../core/context.js";
import type { GameSession } from "../../core/session.js";
import { errorCode } from "../../core/wire.js";
import type { Effect } from "../items/data.js";
import { CELL, MonsterObject, PlayerObject } from "../world/objects.js";
import { worldOf } from "../world/service.js";
import { baseMap } from "../world/wire.js";
import { amountOf, combatOf, untouched, Effects, GAUGE_MAX, GAUGE_STEP, REACH_SLACK, RESTORES, type CombatService, type Fighter } from "./service.js";
import { LEAP_SKILLS, type SkillInfo } from "./data.js";
import { installRules, isBuff, loadBonus } from "./stats.js";
import { CURES } from "./status.js";
import { MAX_TARGETS, Outcome, attackReply, gaugeFrame, resurrectFrame, type TargetResult } from "./wire.js";

export { combatOf, CombatService } from "./service.js";
export { loadBonus } from "./stats.js";
export { charUiFrame } from "./wire.js";

const Err = { gone: 54, notNow: 125, cannot: 213 } as const;
const BASIC_PACE = 0.7;
const COOLDOWN_SLACK_MS = 300;
const LEAP_MS = 2000;
/** Any, physical, melee, ranged and magic damage: the client's effect texts. */
const DAMAGE_EFFECTS = new Set([10070, 10071, 10072, 10073, 10074]);

/** Whether a skill does anything here. One for an enemy always does: it strikes with the weapon, whatever else it has. */
export function works({ target, effects }: SkillInfo): boolean {
  switch (target) {
    case "area":
      return effects.some((e) => DAMAGE_EFFECTS.has(e.id) || isBuff(e));
    case "self":
    case "party":
    case "ally":
      return effects.some((e) => CURES[e.id] !== undefined || RESTORES.has(e.id) || isBuff(e));
    default:
      return true;
  }
}

export const isAttackCode = (code: number): boolean => code === 0 || Math.floor(code / 1_000_000) === 1;

export function register(ctx: ServerContext): void {
  const combat = combatOf(ctx);
  const w = worldOf(ctx);
  installRules(ctx);

  ctx.on(
    ClientMessage.SelectCharacter,
    async (s) => {
      if (s.char) await loadBonus(ctx, s.char);
    },
    ["select"],
  );
  ctx.onEnterWorld((s) => combat.enter(s));
  ctx.onLeaveWorld((s) => combat.leave(s));
  ctx.onTick((_dt, now) => combat.tick(now));
  w.onReach.push((m, t, now) => combat.monsterReached(m, t, now));
  w.nextTarget = (m) => combat.worst(m);

  ctx.on(ClientMessage.SelectTarget, () => true);
  ctx.on(ClientMessage.ReleaseTarget, () => true);

  ctx.on(ClientMessage.UseItem, (s, r, f) => (isAttackCode(r.u32(16)) ? attack(combat, s, r, f, false) : false));
  ctx.on(ClientMessage.UseSkill, (s, r, f) => attack(combat, s, r, f, true));

  ctx.on(ClientMessage.ProcessRequest, (s, r) => {
    const req = r.u32(20);
    if (req !== ProcessRequest.reviveOnTheSpot && req !== ProcessRequest.reviveAtReturnPoint) return false;
    return revive(combat, s, req === ProcessRequest.reviveOnTheSpot);
  });

  ctx.on(ClientMessage.Resurrect, async (s, r) => {
    const f = combat.fighter(s);
    const offer = f?.riseOffer;
    if (!f || !offer || offer.casterId !== r.u32(25)) return true;
    f.riseOffer = undefined;
    if (w.now() > offer.until) return true;
    return revive(combat, s, true, offer.effects);
  });

  ctx.on(ItemMessage.statPoint, async (s, r) => {
    const c = s.char;
    if (!c) return false;
    let spent = false;
    try {
      spent = r.u32(8) === c.id && (await combat.spendStat(s, r.u16(28), r.u16(30)));
    } catch (e) {
      console.error("[combat] stat point:", e);
    }
    if (spent) await combat.refreshStats(s);
    else s.send(errorCode(c.id, ItemMessage.statPoint, Err.cannot));
    return true;
  });
}

async function attack(combat: CombatService, s: GameSession, r: Reader, f: Frame, skill: boolean): Promise<boolean> {
  const c = s.char;
  const fighter = combat.fighter(s);
  const p = combat.w.standing(s);
  if (!c || !fighter || !p || f.body.length < 60) return true;
  const now = combat.w.now();
  const refuse = (error: number): true => {
    s.send(attackReply(f, error, c.hp, c.mp, []));
    return true;
  };
  if (fighter.dead) return refuse(Err.cannot);
  if (p.stunned(now)) return refuse(Err.notNow);
  const d = combat.derived(s);
  const code = r.u32(16);
  let extra = 0;
  let rangeCells = d.weaponRange;
  let magic = false;
  let harmless = false;
  let area = false;
  let effects: Effect[] = [];
  let ids = targetIds(r, 1);
  if (skill) {
    const info = (await combat.data()).skills.get(code);
    if (!info || info.passive || !c.skills.includes(code) || !works(info)) return refuse(Err.cannot);
    if (now < (fighter.ready.get(code) ?? 0) - COOLDOWN_SLACK_MS || c.mp < info.costMp || c.hp <= info.costHp) return refuse(Err.notNow);
    const helped = combat.helped(s, info, ids[0], now);
    area = info.target === "area";
    if (area) ids = targetIds(r, MAX_AREA_TARGETS);
    if (helped ? !helped.length : !ids.length && !area) return refuse(Err.gone);
    fighter.ready.set(code, now + info.cooldownMs);
    combat.setVitals(s, c.hp - info.costHp, c.mp - info.costMp, false);
    combat.acted(s, helped ? "help" : "attack");
    if (helped) {
      for (const o of helped) combat.help(o, info, now, c.id);
      await reply(combat, s, f, helped.map((o) => untouched(combat.w.playerOf(o)!)), fighter, false);
      for (const fn of combat.onCast) fn(s, code);
      return true;
    }
    // An area is around the caster, as the client picks its targets.
    if (area) rangeCells = info.areaCells;
    else if (info.rangeCells > 0) rangeCells = info.rangeCells;
    effects = info.effects;
    const [lo, hi] = combat.weaponAttack(s);
    for (const e of info.effects) if (DAMAGE_EFFECTS.has(e.id)) extra += e.p0 === 1 ? e.p1 : Math.round((((lo + hi) / 2) * e.p1) / 100);
    magic = c.classId % 8 === 7 || c.classId % 8 === 0;
    // Such as Flash, which only stuns and blinds.
    harmless = area && !info.effects.some((e) => DAMAGE_EFFECTS.has(e.id));
  } else {
    if (!ids.length) return refuse(Err.gone);
    if (now - fighter.lastBasic < d.attackSpeed * BASIC_PACE) return refuse(Err.notNow);
    fighter.lastBasic = now;
    combat.acted(s, "attack");
  }
  const here = p.at(now);
  const reach = (Math.max(rangeCells, 1) + REACH_SLACK) * CELL;
  const results: TargetResult[] = [];
  const hits: MonsterObject[] = [];
  const landed: [MonsterObject | PlayerObject, number][] = [];
  for (const id of ids) {
    const o = combat.w.object(id);
    if (!o || o.mapId !== p.mapId) continue;
    const at = o.at(now);
    if (Math.hypot(at.x - here.x, at.y - here.y) > reach) {
      results.push(untouched(o));
      continue;
    }
    const res = harmless ? untouched(o) : combat.hit(s, o, extra, magic, !skill);
    results.push(res);
    if (o instanceof MonsterObject && !o.dead && (harmless || res.outcome !== Outcome.none)) hits.push(o);
    if ((o instanceof MonsterObject || o instanceof PlayerObject) && (harmless || res.value > 0)) landed.push([o, res.value]);
  }
  if (!results.length && ids.length) return refuse(Err.gone);
  if (skill && results.length && LEAP_SKILLS.has(Math.floor(code / 10))) p.allowLeap(rangeCells * CELL, now + LEAP_MS);
  await reply(combat, s, f, results, fighter, hits.length > 0, hits, () => {
    for (const [o, value] of landed) combat.landed(s, o, value, effects, now);
  });
  // An area may be empty; one enemy has to be in reach.
  if (skill && (area || results.some((r) => r.outcome !== Outcome.none))) for (const fn of combat.onCast) fn(s, code);
  return true;
}

async function reply(
  combat: CombatService,
  s: GameSession,
  f: Frame,
  results: TargetResult[],
  fighter: Fighter,
  landed: boolean,
  hits: MonsterObject[] = [],
  told: () => void = () => {},
): Promise<true> {
  const c = s.char!;
  const p = combat.w.playerOf(s)!;
  combat.w.emit(p, attackReply(f, 0, c.hp, c.mp, results), { self: true });
  const killed = hits.filter((m) => m.hp <= 0);
  told();
  for (const m of hits) if (m.hp > 0) combat.provoke(m, p);
  // All at once: one that waited for the others' exp and drops could be killed, and paid for, again.
  await Promise.all(killed.map((m) => combat.killed(s, m)));
  if (landed && fighter.gauge < GAUGE_MAX) {
    fighter.gauge = Math.min(GAUGE_MAX, fighter.gauge + GAUGE_STEP);
    s.send(gaugeFrame(c.id, fighter.gauge));
  }
  return true;
}

/**
 * Each one once: a target named again would be hit again. Those beyond `most` are left out and not refused:
 * a client from before the limit names up to 32, the nearest first.
 */
const targetIds = (r: Reader, most: number): number[] =>
  [...new Set(Array.from({ length: Math.min(r.u8(64), MAX_TARGETS) }, (_, i) => r.u32(65 + i * 20)))].filter((id) => id !== 0).slice(0, most);

/** With `given`, the effects of the skill that revives: they decide the HP and MP. */
async function revive(combat: CombatService, s: GameSession, here: boolean, given?: Effect[]): Promise<true> {
  const c = s.char;
  const p = combat.w.playerOf(s);
  if (!c || !p || c.hp > 0) return true;
  const spot = given ? undefined : combat.riseAt(s);
  if (spot === false) return true;
  const d = combat.derived(s);
  c.state = 0;
  const share = here && !spot ? 0.3 : 1;
  const sum = (id: number, max: number): number => given!.reduce((n, e) => (e.id === id ? n + amountOf(e, max) : n), 0);
  const [hp, mp] = given ? [sum(Effects.restoreHp, d.maxHp), c.mp + sum(Effects.restoreMp, d.maxMp)] : [d.maxHp * share, d.maxMp * share];
  combat.setVitals(s, Math.max(1, hp), mp, false);
  combat.w.emit(p, resurrectFrame(c.id, here ? 1 : 2, c.hp, c.mp, c.exp, baseMap(p.mapId)), { self: true });
  const point = c.points[c.defaultPoint];
  if (spot) await combat.w.teleport(s, p.mapId, spot);
  else if (!here && point?.unlocked && point.mapId) {
    await combat.w.teleport(s, point.mapId, { x: (point.tileX + 0.5) * CELL, y: (point.tileY + 0.5) * CELL });
  }
  combat.arrival(s);
  return true;
}
