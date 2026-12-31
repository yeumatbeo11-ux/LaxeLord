import { number } from "../../../i18n/i18n.js";
import { BONUS_EFFECTS } from "../card/item-card.js";
import type { ItemTables } from "../card/item-tables.js";
import type { Item, ItemInfo } from "../card/types.js";
import { CraftError } from "./protocol.js";
import { CraftSkill, type CraftTables } from "./tables.js";
import { craftText, type CraftTextKey } from "./texts.js";
import type { CraftOdds, EnhanceStone, Material } from "./types.js";

export const countOf = (bag: (Item | null)[], itemId: number): number =>
  bag.reduce((sum, item) => sum + (item?.id === itemId ? item.count : 0), 0);

export const hasMaterials = (bag: (Item | null)[], materials: Material[]): boolean =>
  materials.every((material) => countOf(bag, material.itemId) >= material.count);

export const timesPossible = (bag: (Item | null)[], materials: Material[]): number =>
  materials.length === 0
    ? 0
    : Math.min(...materials.map((material) => Math.floor(countOf(bag, material.itemId) / material.count)));

export const keepValue = (item: Item): number => item.intensify * 2 + +(item.quality === 2);

export function precious(bag: (Item | null)[], materials: Material[], times = 1, sorted = true): Item[] {
  const items = bag.filter((item): item is Item => item !== null);
  if (sorted) items.sort((a, b) => keepValue(a) - keepValue(b));
  return materials.flatMap(({ itemId, count }) => {
    let left = count * times;
    return items.filter((item) =>
      item.id !== itemId || left <= 0 ? false : ((left -= item.count), item.intensify > 0 || item.quality === 2),
    );
  });
}

export function betterKinds(
  info: ItemInfo,
  tables: ItemTables,
  { craftGrades }: { craftGrades: number[] },
): { info: ItemInfo; chance: number }[] {
  return info.type !== 1 || info.grade !== 0
    ? []
    : craftGrades.flatMap((chance, index) => {
        const better = tables.item(info.id + 100 * (index + 1));
        const { needs } = info;
        return better?.grade === index + 1 &&
          better.kind === info.kind &&
          better.needs.level === needs.level &&
          (needs.classMask & ~better.needs.classMask) === 0 &&
          better.price >= info.price &&
          better.needs.stats.every((stat, i) => stat <= needs.stats[i]!) &&
          info.effects.every((effect) =>
            better.effects.some(
              (other) => other.id === effect.id && other.p0 === effect.p0 && other.p1 >= effect.p1 && other.p2 >= effect.p2,
            ),
          ) &&
          chance > 0
          ? [{ info: better, chance }]
          : [];
      });
}

export const canTakeApart = (item: Item, info: ItemInfo): boolean => info.type === 1 && item.text === "";

export const apartSkill = (info: ItemInfo): number =>
  info.needs.level <= 40 ? CraftSkill.apart1 : info.needs.level <= 80 ? CraftSkill.apart2 : CraftSkill.apart3;

export const powderFromApart = (info: ItemInfo, { apart: [base, perLevel] }: { apart: [number, number] }): number =>
  Math.max(1, Math.round(base + perLevel * info.needs.level));

/** Not where the bonus would raise nothing: sashes, and shields that only reduce damage. */
export const canEnhance = (info: ItemInfo): boolean =>
  info.type === 1 && (info.kind < 15 || info.kind > 17) && info.effects.some((effect) => BONUS_EFFECTS.has(effect.id));

export const stoneSuits = (info: ItemInfo, attribute: number): boolean =>
  info.kind === 8 ? attribute === 2 : info.kind <= 7 ? attribute === 1 : attribute > 2;

export const stonesFor = (item: Item, info: ItemInfo, tables: CraftTables): EnhanceStone[] =>
  canEnhance(info)
    ? tables.stones.filter((stone) => stone.level === item.intensify + 1 && stoneSuits(info, stone.attribute))
    : [];

export const enhanceFee = (info: ItemInfo): number => Math.floor(info.price / 2);

export const optionId = (attribute: number, step: number): number => attribute * 256 + step;

export const bonusStep = (item: Item): number => (item.options[0] ?? 0) & 255;

export const currentBonus = (item: Item, tables: ItemTables): { name: string; percent: number } | null => {
  const option = tables.options.get(item.options[0] ?? 0);
  return option ? { name: option.name, percent: option.value } : null;
};

export function enhanceOutlook(
  item: Item,
  stone: EnhanceStone,
  tables: ItemTables,
  odds: CraftOdds,
): {
  chance: number;
  name: string;
  from: number;
  to: number;
  failLevel: number;
  failBonus: { name: string; percent: number } | null;
} {
  let top = 0;
  while (tables.options.has(optionId(stone.attribute, top + 1))) top++;
  const option = (step: number) => tables.options.get(optionId(stone.attribute, Math.min(top, step)));
  const low = option(bonusStep(item) + odds.bonusStep[0]);
  const high = option(bonusStep(item) + odds.bonusStep[1]);
  const drops = item.intensify >= odds.dropFrom;
  const failStep = drops ? Math.floor((bonusStep(item) * (item.intensify - 1)) / item.intensify) : bonusStep(item);
  const failOption = tables.options.get(optionId((item.options[0] ?? 0) >> 8, failStep));
  return {
    chance: odds.enhance[Math.min(item.intensify, odds.enhance.length - 1)] ?? 0,
    name: low?.name ?? "",
    from: low?.value ?? 0,
    to: high?.value ?? 0,
    failLevel: drops ? item.intensify - 1 : item.intensify,
    failBonus: failOption ? { name: failOption.name, percent: failOption.value } : null,
  };
}

export const formatChance = (chance: number): string => `${number(Math.round(chance * 1000) / 10)}%`;

export const ERROR_TEXT: Record<number, CraftTextKey> = {
  [CraftError.npc]: "eNpc",
  [CraftError.heavy]: "eHeavy",
  [CraftError.fee]: "eFee",
  [CraftError.materials]: "eMaterials",
  [CraftError.bagFull]: "eBagFull",
  [CraftError.notEquipment]: "eNotEquipment",
  [CraftError.skill]: "eSkill",
  [CraftError.notLearned]: "eNotLearned",
  [CraftError.failed]: "eFailed",
  [CraftError.needsScroll]: "eNeedsScroll",
  [CraftError.crafted]: "eCrafted",
  [CraftError.notPossible]: "eNotPossible",
};

export const craftErrorText = (code: number): string => craftText(ERROR_TEXT[code] ?? "notPossible");
