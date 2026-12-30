import type { Entity } from "./entity.js";

interface XY {
  x: number;
  y: number;
}

export interface Sight {
  yaw: number;
  walled(pos: XY): boolean;
  shows(pos: XY): boolean;
}

export interface PickOptions {
  sight?: Sight;
  ours?: (id: number) => boolean;
  back?: boolean;
  passOver?: (id: number) => boolean;
  /** Look no farther than this. */
  within?: number;
}

interface Candidate {
  id: number;
  far: number;
  shown: boolean;
  fights: boolean;
}

const MAX_RANGE = 750;
const ROW_KEEP_MS = 3e3;
const ROW_KEEP_TURN = 0.5;
export const FIGHT_MEMORY_MS = 1e4;

export class NearestPicker {
  row: number[] = [];
  at = 0;
  lastMs = -Infinity;
  yaw = 0;
  around = false;

  press(now: number, current: number | null, list: Entity[], me: Entity, options: PickOptions = {}): number | null {
    const found = candidates(now, list, me, options);
    const yaw = options.sight?.yaw ?? 0;
    if (
      !(
        current !== null &&
        this.row[this.at] === current &&
        now - this.lastMs <= ROW_KEEP_MS &&
        Math.abs(Math.sin((yaw - this.yaw) / 2)) < Math.sin(ROW_KEEP_TURN / 2)
      )
    ) {
      this.yaw = yaw;
      this.around = !found.some((c) => c.shown && c.id !== current);
      const first = this.of(found)[0]?.id;
      this.row = first === undefined ? [] : [first];
      this.at = 0;
      if (first !== undefined && first !== current) return this.took(now);
    }
    const dir = options.back ? -1 : 1;
    return !this.step(found, dir) && (this.around || ((this.around = true), !this.step(found, dir))) ? null : this.took(now);
  }

  of(found: Candidate[]): Candidate[] {
    return this.around ? found : found.filter((c) => c.shown);
  }

  took(now: number): number {
    this.lastMs = now;
    return this.row[this.at]!;
  }

  step(found: Candidate[], dir: number): boolean {
    const { row } = this;
    const list = this.of(found);
    const present = (i: number): boolean => list.some((c) => c.id === row[i]);
    for (let i = this.at + dir; i >= 0 && i < row.length; i += dir) {
      if (present(i)) {
        this.at = i;
        return true;
      }
    }
    const fresh = list.filter((c) => !row.includes(c.id));
    const next = dir > 0 ? fresh[0] : fresh.at(-1);
    if (next) {
      if (dir > 0) this.at = row.push(next.id) - 1;
      else {
        row.unshift(next.id);
        this.at = 0;
      }
      return true;
    }
    for (let i = dir > 0 ? 0 : row.length - 1; i >= 0 && i !== this.at; i += dir) {
      if (present(i)) {
        this.at = i;
        return true;
      }
    }
    return false;
  }
}

function candidates(now: number, list: Entity[], me: Entity, { sight, ours, within = MAX_RANGE }: PickOptions): Candidate[] {
  const found: Candidate[] = [];
  for (const e of list) {
    const far = e.distanceTo(me.pos.x, me.pos.y);
    const fights = now - e.foughtMs < FIGHT_MEMORY_MS ? e.fights : 0;
    if (far >= Math.min(MAX_RANGE, within) || (fights !== me.id && sight?.walled(e.pos))) continue;
    found.push({
      id: e.id,
      far,
      shown: sight?.shows(e.pos) ?? true,
      fights: fights !== 0 && (fights === me.id || ours?.(fights) === true),
    });
  }
  return found.sort(
    (a, b) =>
      Number(b.shown) - Number(a.shown) || (a.shown ? Number(b.fights) - Number(a.fights) : 0) || a.far - b.far,
  );
}
