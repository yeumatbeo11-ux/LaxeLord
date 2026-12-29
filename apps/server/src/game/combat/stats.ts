import type { ServerContext } from "../../core/context.js";
import type { CharacterRow } from "../../core/session.js";
import { deriveStats as coreDerive, type StatsSource } from "../../core/stats.js";
import type { DerivedStats } from "../../core/wire.js";
import { Container, loadItems } from "../../core/characters.js";
import { itemData } from "../items/data.js";

export interface Bonus {
  stats: [number, number, number, number, number];
  melee: [number, number];
  ranged: [number, number];
  magic: [number, number];
  magicAttack: number;
  defense: number;
  damage: number;
  critical: number;
  maxHp: number;
  maxMp: number;
  range: number;
  weight: number;
  moveSpeed: number;
  attackMs: number;
}

const emptyBonus = (): Bonus => ({
  stats: [0, 0, 0, 0, 0],
  melee: [0, 0],
  ranged: [0, 0],
  magic: [0, 0],
  magicAttack: 0,
  defense: 0,
  damage: 0,
  critical: 0,
  maxHp: 0,
  maxMp: 0,
  range: 0,
  weight: 0,
  moveSpeed: 0,
  attackMs: 0,
});

const bonuses = new WeakMap<ServerContext, Map<number, Bonus>>();
const table = (ctx: ServerContext): Map<number, Bonus> => {
  let t = bonuses.get(ctx);
  if (!t) bonuses.set(ctx, (t = new Map()));
  return t;
};

export const bonusOf = (ctx: ServerContext, charId: number): Bonus | undefined => table(ctx).get(charId);

const MAIN_WEAPON = 2;
const OFF_SET = new Set([3, 4]);

export async function loadBonus(ctx: ServerContext, c: CharacterRow): Promise<void> {
  const data = await itemData(ctx);
  if (!data.ready) return void table(ctx).delete(c.id);
  const b = emptyBonus();
  for (const row of await loadItems(ctx.db, c.id, Container.equipment)) {
    const rule = data.rule(row.itemId);
    if (!rule || OFF_SET.has(row.slot) || (rule.durability > 0 && row.durability === 0) || data.unmet(row.itemId, c)) continue;
    if (row.slot === MAIN_WEAPON) b.attackMs = rule.attackMs;
    for (const e of data.effects(row.itemId)) {
      const v = e.p0 === 1 ? e.p1 : 0;
      switch (e.id) {
        case 13120: b.melee = [b.melee[0] + e.p1, b.melee[1] + e.p2]; break;
        case 13130: b.ranged = [b.ranged[0] + e.p1, b.ranged[1] + e.p2]; break;
        case 13140: b.magic = [b.magic[0] + e.p1, b.magic[1] + e.p2]; break;
        case 10000: case 10010: case 10020: case 10030: case 10040: {
          const i = { 10000: 0, 10020: 1, 10010: 2, 10030: 3, 10040: 4 }[e.id]!;
          b.stats[i] = b.stats[i]! + v;
          break;
        }
        case 10054: b.magicAttack += v; break;
        case 10060: b.defense += v; break;
        case 10070: b.damage += v; break;
        case 10100: b.critical += e.p1; break;
        case 10190: b.maxHp += v; break;
        case 10200: b.maxMp += v; break;
        case 10180: b.range += v; break;
        case 10330: b.weight += v; break;
        case 10170: b.moveSpeed += v; break;
      }
    }
  }
  table(ctx).set(c.id, b);
}

export function dropBonus(ctx: ServerContext, charId: number): void {
  table(ctx).delete(charId);
}

export function derive(c: StatsSource, b: Bonus): DerivedStats {
  const [str, con, agi, int, wis] = [c.strength, c.condition, c.agility, c.intelligence, c.wisdom].map((v, i) => v + b.stats[i]!) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const up = c.level - 1;
  return {
    maxWeight: str * 15 + con * 10 + 5 + up * 5 + b.weight,
    meleeAttack: [str + 1 + b.melee[0], str + 1 + b.melee[1]],
    rangedAttack: [agi + up + b.ranged[0], agi + up + b.ranged[1]],
    magicAttack: [int + 2 + up + b.magic[0] + b.magicAttack, int + 2 + up + b.magic[1] + b.magicAttack],
    defense: Math.floor(con / 4) + b.defense,
    magicDefense: Math.floor(wis * 0.4) + b.defense,
    moveSpeed: 65 + b.moveSpeed,
    attackSpeed: b.attackMs || 1450,
    maxHp: con * 10 + str * 3 + up * 16 + b.maxHp,
    maxMp: int * 2 + wis * 4 + up * 5 + b.maxMp,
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
