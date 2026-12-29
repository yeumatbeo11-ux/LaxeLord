export interface PkEntry {
  key: number;
  [field: string]: unknown;
}

export const pkState: {
  zone: boolean | null;
  list: PkEntry[];
  seen: Map<number, number>;
  fightable: (id: number) => boolean;
} = { zone: null, list: [], seen: new Map(), fightable: (_id) => false };

export function isPkTarget(objectId: number): boolean {
  if (pkState.zone !== true || pkState.list.length === 0) return false;
  const key = pkState.seen.get(objectId);
  return key !== undefined && pkState.list.some((e) => e.key === key) && pkState.fightable(objectId);
}
