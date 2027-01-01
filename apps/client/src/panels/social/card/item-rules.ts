import type { ItemTables } from "./item-tables.js";
import type { CharStats, Item, ItemInfo, NpcInfo } from "./types.js";

export const EquipSlot = {
  head: 0,
  offA: 1,
  mainA: 2,
  offB: 3,
  mainB: 4,
  armour: 5,
  sash: 6,
  gloves: 7,
  boots: 8,
  ringA: 9,
  ringB: 10,
  necklace: 11,
  stone: 12,
} as const;

export const SLOTS_OF_KIND: Record<number, number[]> = {
  9: [1, 3],
  10: [5],
  11: [7],
  12: [8],
  13: [0],
  14: [6],
  15: [9, 10],
  16: [11],
  17: [12],
};

export const isEquipment = (info: ItemInfo): boolean => info.type === 1;

/** What the item card calls a quest item: neither worn nor used. */
export const isQuestItem = (info: ItemInfo): boolean => info.type !== 1 && info.type !== 2 && !extraUsable.has(info.id);

const DUAL_KIND_MAX = 4;

export const isTwoHanded = (itemId: number): boolean => [112, 114, 116].includes(Math.floor(itemId / 10000));

export function canWearAt(info: ItemInfo, slot: number, equip: (Item | null)[], tables: ItemTables): boolean {
  return isEquipment(info)
    ? slot === 2 || slot === 4
      ? info.kind >= 1 && info.kind <= 8
      : (slot === 1 || slot === 3) && (isTwoHanded(info.id) || isTwoHanded(equip[slot + 1]?.id ?? 0))
        ? false
        : (slot === 1 || slot === 3) && info.kind <= DUAL_KIND_MAX
          ? tables.item(equip[slot + 1]?.id ?? 0)?.kind === info.kind
          : (SLOTS_OF_KIND[info.kind]?.includes(slot) ?? false)
    : false;
}

export function pickWearSlot(info: ItemInfo, equip: (Item | null)[], weaponSet: number, tables: ItemTables): number {
  const main = weaponSet === 0 ? 2 : 4;
  const fits = [main, main - 1, 0, 5, 6, 7, 8, 9, 10, 11, 12].filter((slot) => canWearAt(info, slot, equip, tables));
  return fits.find((slot) => !equip[slot]) ?? fits[0] ?? -1;
}

export const baseClass = (classId: number): number => ((classId - 1) % 8) + 1;

export const classBit = (classId: number): number => (classId >= 1 && classId <= 32 ? (1 << (classId - 1)) >>> 0 : 0);

export function jobMaskOf(classId: number): number {
  let mask = 0;
  for (let id = classId; id >= 1; id -= 8) mask |= classBit(id);
  return mask >>> 0;
}

export const statValues = (stats: CharStats): [number, number, number, number, number] => [
  stats.strength,
  stats.condition,
  stats.agility,
  stats.intelligence,
  stats.wisdom,
];

export function unmetNeeds(info: ItemInfo, stats: CharStats): ("class" | "level" | number)[] {
  const { classMask, level, stats: needs } = info.needs;
  const unmet: ("class" | "level" | number)[] = [];
  const have = statValues(stats);
  if (classMask !== 0 && (classMask & classBit(baseClass(stats.classId))) === 0) unmet.push("class");
  if (stats.level < level) unmet.push("level");
  needs.forEach((need, index) => {
    if ((have[index] ?? 0) < need) unmet.push(index);
  });
  return unmet;
}

export function wornInfo(
  item: Item,
  slot: number,
  weaponSet: number,
  stats: CharStats | null | undefined,
  tables: ItemTables,
): ItemInfo | undefined {
  const otherSet = weaponSet === 0 ? [EquipSlot.offB, EquipSlot.mainB] : [EquipSlot.offA, EquipSlot.mainA];
  const info = tables.item(item.id);
  return info &&
    !(otherSet as number[]).includes(slot) &&
    !(info.durability > 0 && item.durability === 0) &&
    !(stats && unmetNeeds(info, stats).length)
    ? info
    : undefined;
}

export const sameItem = (a: Item, b: Item): boolean =>
  a.id === b.id &&
  a.intensify === b.intensify &&
  a.quality === b.quality &&
  a.text === b.text &&
  a.options.every((option, index) => option === b.options[index]);

export const unitPrice = (info: ItemInfo, slot: number, npc?: NpcInfo): number =>
  slot >= 0
    ? info.price
    : npc?.tendency === 1
      ? info.price * 2
      : npc?.tendency === 2
        ? Math.floor(info.price / 2)
        : info.price;

export const buyPrice = (info: ItemInfo, count: number, slot = 0, npc?: NpcInfo): number =>
  unitPrice(info, slot, npc) * count;

/** A piece with a maker's name brings less, as sellPrice in the server's npc/data.ts has it. */
export const sellPrice = (info: ItemInfo, count: number, slot = 0, npc?: NpcInfo, maker = ""): number =>
  (maker ? Math.floor(info.price / 15) : Math.floor(unitPrice(info, slot, npc) / 5)) * count;

export function repairPrice(info: ItemInfo, durability: number, slot = 0, npc?: NpcInfo): number {
  if (!isEquipment(info) || info.durability <= 0) return 0;
  const percent = Math.floor((durability * 100) / info.durability);
  const price = unitPrice(info, slot, npc);
  return percent >= 100 ? 0 : Math.floor(price / (percent < 50 ? 20 : 10));
}

export const storageFee = (info: ItemInfo): number => (info.price >= 100 ? Math.floor(info.price / 100) : 0);

export const USE_EFFECTS = new Set([13000, 11000, 11001, 11010, 11011, 11100, 13200, 17000]);
const SUMMON_COUNT_EFFECT = 17001;
export const RESTORE_HP_EFFECT = 11000;
export const RESTORE_MP_EFFECT = 11010;
export const HP_OVER_TIME_EFFECT = 11001;
export const MP_OVER_TIME_EFFECT = 11011;

export const hasUseEffect = (info: ItemInfo, effectId: number): boolean =>
  info.type === 2 && info.effects.some((effect) => effect.id === effectId);

export const extraUsable = new Map<number, unknown>();

export const isUsable = (info: ItemInfo): boolean =>
  extraUsable.has(info.id) ||
  (info.type === 2 &&
    info.effects.some(
      (effect) =>
        USE_EFFECTS.has(effect.id) || (effect.id === SUMMON_COUNT_EFFECT && effect.p0 > 0) || effect.durationMs > 0,
    ));

const KIND_ETC = 18;
const KIND_OTHER = 99;

export const doesNothing = (info: ItemInfo): boolean =>
  info.type === 2 && (info.kind === KIND_ETC || info.kind === KIND_OTHER) && !isUsable(info);

export const MATERIAL_KINDS = new Set([23, 26, 27]);

export const isMaterial = (info: ItemInfo): boolean => MATERIAL_KINDS.has(info.kind);

export const SUMMON_EFFECT = 17000;
export const FIREWOOD_ITEM = 5318010;

export const firewoodNeeded = (info: ItemInfo): number =>
  info.effects.some((effect) => effect.id === SUMMON_EFFECT) ? Number(/\d+(?=\D*$)/.exec(info.desc)?.[0] ?? 0) : 0;
