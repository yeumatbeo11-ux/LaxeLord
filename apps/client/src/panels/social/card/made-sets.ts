import { baseClass, wornInfo } from "./item-rules.js";
import type { ItemTables } from "./item-tables.js";
import type { CharStats, Effect, Item, ItemInfo, MadeSet, MadeSets } from "./types.js";

export const MADE_SETS_MESSAGE = 310011;

export function parseMadeSets(message: { frame: { body: Uint8Array } }): MadeSets | null {
  try {
    const { t, mp, sets } = JSON.parse(new TextDecoder().decode(message.frame.body.subarray(12))) as {
      t?: unknown;
      mp?: number[];
      sets?: MadeSet[];
    };
    return t === "sets" && mp && sets ? { mp, sets } : null;
  } catch {
    return null;
  }
}

export const plainKindId = ({ id, grade }: { id: number; grade: number }): number => (grade <= 3 ? id - 100 * grade : id);

export const madeSetOf = ({ made }: ItemTables, info: ItemInfo): MadeSet | undefined =>
  made?.sets.find((set) => set.rows.some((row) => row.includes(plainKindId(info))));

export const madeSetEffects = ({ attack, points, crit }: MadeSet, magic: boolean): { n: number; effect: Effect }[] =>
  (
    [
      [2, 10050, attack],
      [3, magic ? 10200 : 10190, points],
      [4, 10100, crit],
    ] as const
  ).map(([n, id, p1]) => ({ n, effect: { id, p0: 1, p1, p2: 0, durationMs: -1 } }));

export const wornSetPieces = (
  { rows }: MadeSet,
  equip: (Item | null)[],
  weaponSet: number,
  stats: CharStats | null,
  tables: ItemTables,
): (ItemInfo | undefined)[] => {
  const worn = equip.map((item, slot) => (item?.text ? wornInfo(item, slot, weaponSet, stats, tables) : undefined));
  return rows.map((row) => worn.find((info) => info && row.includes(plainKindId(info))));
};

export const setClass = ({ needs: { classMask } }: ItemInfo, stats: CharStats | null): number =>
  [stats ? baseClass(stats.classId) : 1, 1, 2, 3, 4, 5, 6, 7, 8].find(
    (classId) => classMask === 0 || !!(classMask & (1 << (classId - 1))),
  ) ?? 1;

export const pieceForClass = (row: number[], index: number, classId: number, tables: ItemTables): ItemInfo | null =>
  index === 0
    ? null
    : (row.map((id) => tables.item(id)).find((info) => info && !!(info.needs.classMask & (1 << (classId - 1)))) ?? null);
