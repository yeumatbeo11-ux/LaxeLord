export interface ClassBase {
  stats: number[];
  startEquip: number[];
}

export const START_POINTS: Record<number, number[]> = {
  1: [3, 2, 0, 0, 0],
  2: [3, 2, 0, 0, 0],
  3: [3, 0, 2, 0, 0],
  4: [0, 1, 4, 0, 0],
  5: [3, 2, 0, 0, 0],
  6: [2, 1, 2, 0, 0],
  7: [0, 0, 0, 4, 1],
  8: [0, 0, 0, 3, 2],
};

export const startEquip = (weapon: number, armour = 0, boots = 0): number[] => [0, 0, weapon, 0, 0, armour, 0, 0, boots, 0, 0, 0, 0];

export const CLASS_BASE: Record<number, ClassBase> = {
  1: { stats: [13, 12, 10, 7, 8], startEquip: startEquip(1112e3, 2111001, 2113001) },
  2: { stats: [10, 14, 9, 8, 9], startEquip: startEquip(1111e3) },
  3: { stats: [12, 10, 13, 8, 7], startEquip: startEquip(1114e3, 2121001, 2123001) },
  4: { stats: [9, 10, 14, 8, 9], startEquip: startEquip(1142e3, 2121001, 2123001) },
  5: { stats: [11, 12, 9, 9, 9], startEquip: startEquip(1111e3) },
  6: { stats: [11, 11, 12, 8, 8], startEquip: startEquip(1131e3) },
  7: { stats: [7, 9, 7, 14, 13], startEquip: startEquip(1161e3, 2131001, 2133001) },
  8: { stats: [8, 11, 7, 12, 12], startEquip: startEquip(1161e3, 2131001, 2133001) },
};

export function classBase(classId: number, info?: (classId: number) => ClassBase | undefined): ClassBase {
  const fixed = CLASS_BASE[classId]!;
  const loaded = info?.(classId);
  return loaded ? { stats: loaded.stats, startEquip: fixed.startEquip.map((id, i) => loaded.startEquip[i] || id) } : fixed;
}
