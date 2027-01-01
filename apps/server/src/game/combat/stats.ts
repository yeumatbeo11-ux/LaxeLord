import type { ServerContext } from "../../core/context.js";
import type { CharacterRow } from "../../core/session.js";
import { deriveStats as coreDerive, type StatsSource } from "../../core/stats.js";
import type { DerivedStats } from "../../core/wire.js";
import { Container, loadItems } from "../../core/characters.js";
import { ENHANCED_EFFECTS, itemData, type Effect } from "../items/data.js";
import type { Buff } from "../world/objects.js";
import { worldOf } from "../world/service.js";
import { STATUSES } from "./status.js";

export interface Bonus {
  stats: [number, number, number, number, number];
  melee: [number, number];
  ranged: [number, number];
  magic: [number, number];
  magicAttack: number;
  defense: number;
  physicalDefense: number;
  damage: number;
  critical: number;
  maxHp: number;
  maxMp: number;
  range: number;
  weight: number;
  moveSpeed: number;
  attackMs: number;
  damageReduction: number;
  hpRegen: number;
  mpRegen: number;
  /** A bow or spear is in hand: a basic attack is a ranged one. */
  shoots: boolean;
  /** Percentages by effect id. */
  percent: Partial<Record<number, number>>;
}

/** Effects that count as a percentage without a 1 in p0; what each does is in the client's effect texts. */
export const Percent = {
  magicAttack: 10054,
  defense: 10060,
  physicalDefense: 10061,
  damage: 10070,
  evasion: 10120,
  damageReduction: 10150,
  combo: 10151,
  attackSpeed: 10160,
  moveSpeed: 10170,
  maxHp: 10190,
  maxMp: 10200,
  hpRegen: 10210,
  mpRegen: 10220,
} as const;
const PERCENTS = new Set<number>(Object.values(Percent));

/** NEW: the most, in percent, that gear and buffs give together. */
export const CAPS = {
  evasion: 50,
  combo: 50,
  damageReduction: 60,
  attackSpeed: 60,
  moveSpeed: 50,
  reflect: 50,
  /** The whole chance, with what everybody has without gear. */
  critical: 60,
  /** What slows leave of the base speed. */
  slowest: 30,
} as const;

export const percentOf = (b: Bonus | undefined, id: number): number => b?.percent[id] ?? 0;
export const raised = (v: number, percent: number): number => Math.round((v * (100 + percent)) / 100);
export const cappedPercent = (b: Bonus | undefined, key: "evasion" | "combo" | "damageReduction"): number => Math.min(CAPS[key], percentOf(b, Percent[key]));
/** Only the percentage has a cap: the flat part comes off afterwards, in full. */
export const reduced = (b: Bonus | undefined, damage: number): number => raised(damage, -cappedPercent(b, "damageReduction")) - (b?.damageReduction ?? 0);
export const cappedPace = (base: number, speed: number): number =>
  Math.min(raised(base, CAPS.moveSpeed), Math.max(raised(base, CAPS.slowest - 100), speed));

export const emptyBonus = (): Bonus => ({
  stats: [0, 0, 0, 0, 0],
  melee: [0, 0],
  ranged: [0, 0],
  magic: [0, 0],
  magicAttack: 0,
  defense: 0,
  physicalDefense: 0,
  damage: 0,
  critical: 0,
  maxHp: 0,
  maxMp: 0,
  range: 0,
  weight: 0,
  moveSpeed: 0,
  attackMs: 0,
  damageReduction: 0,
  hpRegen: 0,
  mpRegen: 0,
  shoots: false,
  percent: {},
});

const bonuses = new WeakMap<ServerContext, Map<number, Bonus>>();
const table = (ctx: ServerContext): Map<number, Bonus> => {
  let t = bonuses.get(ctx);
  if (!t) bonuses.set(ctx, (t = new Map()));
  return t;
};

const buffs = new WeakMap<ServerContext, Map<number, Map<number, Buff>>>();

/** The character's timed stat effects and statuses by effect id. Kept while it is offline, where nothing removes the ones that end. */
export function buffsOf(ctx: ServerContext, charId: number): Map<number, Buff> {
  let all = buffs.get(ctx);
  if (!all) buffs.set(ctx, (all = new Map()));
  let own = all.get(charId);
  if (!own) all.set(charId, (own = new Map()));
  return own;
}

/** What worn items and buffs give together. */
export function bonusOf(ctx: ServerContext, charId: number): Bonus | undefined {
  const worn = table(ctx).get(charId);
  const own = buffs.get(ctx)?.get(charId);
  if (!worn || !own?.size) return worn;
  const now = worldOf(ctx).now();
  const b = structuredClone(worn);
  for (const { effect, until } of own.values()) if (now < until) add(b, effect);
  return b;
}

/** Off hand and main weapon by weapon set. */
const WEAPON_SLOTS = [[1, 2], [3, 4]] as const;
/** Spear and bow: their only attack value is the ranged one. */
const RANGED_KINDS = new Set([6, 7]);

const EXCELLENT = 2;
/** An excellent piece is 20% stronger, as the client's item card shows it (scaleBy). */
const EXCELLENT_MAKE = 20;
const scaled = (e: Effect, percent: number): Effect =>
  percent ? { ...e, p1: Math.trunc((percent * 0.01 + 1) * e.p1), p2: Math.trunc((percent * 0.01 + 1) * e.p2) } : e;

export async function loadBonus(ctx: ServerContext, c: CharacterRow): Promise<void> {
  const data = await itemData(ctx);
  if (!data.ready) return void table(ctx).delete(c.id);
  const b = emptyBonus();
  const [inHand, away] = c.weaponSet === 1 ? [WEAPON_SLOTS[1], WEAPON_SLOTS[0]] : WEAPON_SLOTS;
  for (const row of await loadItems(ctx.db, c.id, Container.equipment)) {
    const rule = data.rule(row.itemId);
    if (!rule || row.slot === away[0] || row.slot === away[1] || (rule.durability > 0 && row.durability === 0) || data.unmet(row.itemId, c)) continue;
    if (row.slot === inHand[1]) Object.assign(b, { attackMs: rule.attackMs, shoots: RANGED_KINDS.has(rule.kind) });
    const make = row.quality === EXCELLENT ? EXCELLENT_MAKE : 0;
    const enhanced = make + data.enhancedBy(row.options);
    for (const e of data.effects(row.itemId)) add(b, scaled(e, ENHANCED_EFFECTS.has(e.id) ? enhanced : make));
  }
  table(ctx).set(c.id, b);
}

const both = ([lo, hi]: [number, number], v: number): [number, number] => [lo + v, hi + v];

/** False, with nothing added, for an effect that changes no stat here. */
function add(b: Bonus, e: Effect): boolean {
  switch (e.id) {
    case 13120: b.melee = [b.melee[0] + e.p1, b.melee[1] + e.p2]; return true;
    case 13130: b.ranged = [b.ranged[0] + e.p1, b.ranged[1] + e.p2]; return true;
    case 13140: b.magic = [b.magic[0] + e.p1, b.magic[1] + e.p2]; return true;
    case 10100: b.critical += e.p1; return true;
  }
  const v = e.p1;
  if (e.p0 !== 1) {
    if (!PERCENTS.has(e.id)) return false;
    // Timed effects tell the change of the time between attacks (Grace: -30), gear that of the speed (rare claws: +2).
    b.percent[e.id] = percentOf(b, e.id) + (e.id === Percent.attackSpeed && e.ms > 0 ? -v : v);
    return true;
  }
  switch (e.id) {
    case 10000: case 10010: case 10020: case 10030: case 10040: {
      const i = { 10000: 0, 10020: 1, 10010: 2, 10030: 3, 10040: 4 }[e.id]!;
      b.stats[i] = b.stats[i]! + v;
      return true;
    }
    // Attack power is every attack, 10051 the physical ones: the client's effect texts.
    case 10050: case 10051: {
      b.melee = both(b.melee, v);
      b.ranged = both(b.ranged, v);
      if (e.id === 10050) b.magicAttack += v;
      return true;
    }
    case 10054: b.magicAttack += v; return true;
    case 10060: b.defense += v; return true;
    case 10061: b.physicalDefense += v; return true;
    case 10070: b.damage += v; return true;
    case 10150: b.damageReduction += v; return true;
    case 10210: b.hpRegen += v; return true;
    case 10220: b.mpRegen += v; return true;
    case 10190: b.maxHp += v; return true;
    case 10200: b.maxMp += v; return true;
    case 10180: b.range += v; return true;
    case 10330: b.weight += v; return true;
    case 10170: b.moveSpeed += v; return true;
    default: return false;
  }
}

export const isBuff = (e: Effect): boolean => e.ms > 0 && (STATUSES.has(e.id) || add(emptyBonus(), e));

export function dropBonus(ctx: ServerContext, charId: number): void {
  table(ctx).delete(charId);
}

const BASE_PACE = 65;
const BASE_ATTACK_MS = 1450;

export function derive(c: StatsSource, b: Bonus): DerivedStats {
  const [str, con, agi, int, wis] = [c.strength, c.condition, c.agility, c.intelligence, c.wisdom].map((v, i) => v + b.stats[i]!) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const up = c.level - 1;
  const more = (v: number, ...ids: number[]): number => raised(v, ids.reduce((n, id) => n + percentOf(b, id), 0));
  const magic = int + 2 + up + b.magicAttack;
  const attackMs = b.attackMs || BASE_ATTACK_MS;
  return {
    maxWeight: str * 15 + con * 10 + 5 + up * 5 + b.weight,
    meleeAttack: [str + 1 + b.melee[0], str + 1 + b.melee[1]],
    rangedAttack: [agi + up + b.ranged[0], agi + up + b.ranged[1]],
    magicAttack: [more(magic + b.magic[0], Percent.magicAttack), more(magic + b.magic[1], Percent.magicAttack)],
    defense: more(Math.floor(con / 4) + b.defense + b.physicalDefense, Percent.defense, Percent.physicalDefense),
    magicDefense: more(Math.floor(wis * 0.4) + b.defense, Percent.defense),
    moveSpeed: cappedPace(BASE_PACE, more(BASE_PACE + b.moveSpeed, Percent.moveSpeed)),
    // A time: at 30% of the speed it is 100/30 as long.
    attackSpeed: Math.min(Math.floor((attackMs * 100) / CAPS.slowest), raised(attackMs, -Math.min(CAPS.attackSpeed, percentOf(b, Percent.attackSpeed)))),
    maxHp: more(con * 10 + str * 3 + up * 16 + b.maxHp, Percent.maxHp),
    maxMp: more(int * 2 + wis * 4 + up * 5 + b.maxMp, Percent.maxMp),
    weaponRange: 3 + b.range,
  };
}

export function installRules(ctx: ServerContext): void {
  ctx.rules.deriveStats = (c) => {
    const id = (c as Partial<CharacterRow>).id;
    const b = id === undefined ? undefined : bonusOf(ctx, id);
    return b ? derive(c, b) : coreDerive(c);
  };
}
