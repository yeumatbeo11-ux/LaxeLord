export interface PartySigns {
  first: number;
  second: number;
}

export const NO_SIGNS: PartySigns = { first: 0, second: 0 };

export function toggleSign(signs: PartySigns, objectId: number, on: boolean): PartySigns {
  return objectId === 0
    ? signs
    : on
      ? objectId === signs.first || objectId === signs.second
        ? signs
        : signs.first === 0
          ? { ...signs, first: objectId }
          : { ...signs, second: objectId }
      : objectId === signs.first
        ? { first: signs.second, second: 0 }
        : objectId === signs.second
          ? { ...signs, second: 0 }
          : signs;
}

export function nextSign(signs: PartySigns, current: number | null, usable: (objectId: number) => boolean): number | null {
  return [signs.first, signs.second].find((id) => id !== 0 && id !== current && usable(id)) ?? null;
}
