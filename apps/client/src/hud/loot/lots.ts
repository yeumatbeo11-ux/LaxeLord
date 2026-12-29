import type { LootMode, LootPick, LotEnd, LotItem, LotWinner } from "./words.js";

export interface LotName {
  objectId: number;
  name: string;
  classId: number;
  inside: boolean;
  fits: boolean;
}

export interface Lot {
  id: number;
  chest: number;
  monster: number;
  item: LotItem;
  left: number;
  mode: LootMode;
  picked: LootPick | null;
  can: LootPick[];
  names: LotName[];
}

export interface LotEntry {
  lot: Lot;
  endsAt: number;
  picked: LootPick | null;
  to: LotName | null;
  late: boolean;
  n: number;
  end: LotEnd | null;
  endedAt: number;
}

export interface RollRow {
  objectId: number;
  name: string;
  classId: number;
  pick: LootPick;
  values: number[];
  won: boolean;
}

export const LOT_LINGER_MS = 5e3;

export const lotGroup = (lot: { chest: number; monster: number }): string => `${lot.chest} ${lot.monster}`;

export class LootLots {
  all: LotEntry[] = [];
  #groups = new Map<string, { ids: number[]; at: number }>();

  get(id: number): LotEntry | undefined {
    return this.all.find((entry) => entry.lot.id === id);
  }

  open(lot: Lot, now: number): void {
    const index = this.all.findIndex((entry) => entry.lot.id === lot.id);
    const ids = this.#group(lot, now);
    const entry: LotEntry = {
      lot,
      endsAt: now + lot.left,
      picked: lot.picked,
      to: null,
      late: lot.mode === "dice" && (this.all[index]?.late === true || this.all[index]?.lot.mode === "leader"),
      n: ids.indexOf(lot.id) + 1,
      end: null,
      endedAt: 0,
    };
    const keep = lot.mode === "leader" || lot.can.length > 0;
    if (index >= 0) this.all.splice(index, 1, ...(keep ? [entry] : []));
    else if (keep) this.all.push(entry);
    if (entry.picked === "pass") this.drop(lot.id);
  }

  only(lots: Lot[], now: number): void {
    this.all = this.all.filter((entry) => entry.end !== null);
    for (const lot of lots) this.open(lot, now);
  }

  clear(): void {
    this.all = [];
    this.#groups.clear();
  }

  pick(id: number, pick: LootPick): boolean {
    const entry = this.get(id);
    if (!entry || entry.end || entry.picked || entry.lot.mode !== "dice" || (pick !== "pass" && !entry.lot.can.includes(pick))) return false;
    entry.picked = pick;
    if (pick === "pass") this.drop(id);
    return true;
  }

  give(id: number, objectId: number): boolean {
    const entry = this.get(id);
    const name = entry?.lot.names.find((n) => n.objectId === objectId);
    if (!entry || entry.end || entry.to || !name) return false;
    entry.to = name;
    return true;
  }

  close(end: LotEnd, now: number): void {
    const entry = this.get(end.id);
    if (entry && end.by !== "taken" && !entry.end) [entry.end, entry.endedAt] = [end, now];
  }

  tidy(now: number, hold: (id: number) => boolean = () => false): boolean {
    const before = this.all.length;
    this.all = this.all.filter((entry) =>
      entry.end ? now < entry.endedAt + 9e3 || hold(entry.lot.id) : now < entry.endsAt + LOT_LINGER_MS,
    );
    return this.all.length !== before;
  }

  hurry(now: number): boolean {
    return this.all.some((entry) => !entry.end && !entry.picked && !entry.to && entry.endsAt - now <= 2e4);
  }

  get asks(): boolean {
    return this.all.some(
      (entry) => !entry.end && !entry.picked && !entry.to && (entry.lot.mode === "dice" || entry.lot.names.length > 0),
    );
  }

  drop(id: number): void {
    this.all = this.all.filter((entry) => entry.lot.id !== id);
  }

  max(lot: { chest: number; monster: number }): number {
    return this.#groups.get(lotGroup(lot))?.ids.length ?? 1;
  }

  #group(lot: Lot, now: number): number[] {
    const key = lotGroup(lot);
    let group = this.#groups.get(key);
    if (!group || (!group.ids.includes(lot.id) && now > group.at + 1e4)) this.#groups.set(key, (group = { ids: [], at: now }));
    if (!group.ids.includes(lot.id)) group.ids.push(lot.id);
    return group.ids;
  }
}

export const PICK_ORDER: Record<LootPick, number> = { need: 0, greed: 1, pass: 2 };

export function rollRows(rolls: LotEnd["rolls"], winner: LotWinner | null | undefined): RollRow[] {
  const rows = new Map<string, RollRow>();
  for (const roll of rolls) {
    const key = `${roll.objectId} ${roll.name}`;
    const row = rows.get(key);
    if (row) {
      if (roll.value) row.values.push(roll.value);
    } else {
      rows.set(key, {
        objectId: roll.objectId,
        name: roll.name,
        classId: roll.classId,
        pick: roll.pick,
        values: roll.value ? [roll.value] : [],
        won: roll.objectId === winner?.objectId && roll.name === winner.name,
      });
    }
  }
  const score = (row: RollRow): number => row.values.length * 1e3 + (row.values.at(-1) ?? 0);
  return [...rows.values()].sort(
    (a, b) => Number(b.won) - Number(a.won) || PICK_ORDER[a.pick] - PICK_ORDER[b.pick] || score(b) - score(a),
  );
}
