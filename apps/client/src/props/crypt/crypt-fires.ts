export type FireKind = 'platform' | 'small' | 'big' | 'great';

const KINDS: [number, FireKind][] = [
  [143, 'small'],
  [142, 'big'],
  [18, 'small'],
  [10, 'big'],
  [9, 'great'],
  [1, 'platform'],
];
const kindOf = (id: number): FireKind => KINDS.find(([from]) => id >= from)![1];
const REACH: Record<FireKind, number> = { platform: 6.6, small: 6.6, big: 9, great: 28 };
const TILE = 25;
const FADE_S = 0.5;
const FLARE_S = 0.16;
const SETTLE_S = 0.38;
const GOLD_S = 0.9;
const SETTLED = 3;

export interface Fire {
  id: number;
  kind: FireKind;
  x: number;
  y: number;
  burning: boolean;
  level: number;
  gold: number;
  since: number;
  from: number;
  golden: number;
}

export class CryptFires {
  leaps: (fire: Fire) => void;
  all: Fire[] = [];
  by = new Map<number, Fire>();
  platform = 1;

  constructor(list: { id: number; x: number; y: number }[], leaps: (fire: Fire) => void = () => undefined) {
    this.leaps = leaps;
    for (const { id, x, y } of list) {
      if (this.by.has(id)) continue;
      const fire: Fire = { id, kind: kindOf(id), x, y, burning: true, level: 1, gold: 0, since: SETTLED, from: 1, golden: 0 };
      this.all.push(fire);
      this.by.set(id, fire);
    }
  }

  get list(): Fire[] {
    return this.all;
  }

  get(id: number): Fire | undefined {
    return this.by.get(id);
  }

  dark(): void {
    for (const fire of this.all) Object.assign(fire, { burning: false, level: 0, gold: 0, golden: 0, since: SETTLED, from: 0 });
  }

  light(id: number, { after = 0, gold }: { after?: number; gold?: boolean | number } = {}): void {
    const fire = this.by.get(id);
    if (!fire || (fire.burning && !(gold && fire.golden !== 1))) return;
    if (gold !== undefined) fire.golden = +!!gold;
    fire.burning = true;
    fire.since = -after;
    fire.from = fire.level;
  }

  level(id: number, level: number): void {
    const fire = this.by.get(id);
    if (fire) Object.assign(fire, { level: Math.max(0, Math.min(2, level)), burning: level > 0, since: SETTLED });
  }

  gold(id: number, gold: number): void {
    const fire = this.by.get(id);
    if (fire) fire.gold = fire.golden = Math.max(0, Math.min(1, gold));
  }

  lightAt(x: number, y: number): number {
    let light = 0;
    for (const fire of this.all) {
      const d = Math.hypot(fire.x - x, fire.y - y) / (REACH[fire.kind] * TILE);
      if (d < 1) light += fire.level * (fire.kind === 'platform' ? this.platform : 1) * (1 - d * d) ** 2;
    }
    return light;
  }

  out(id: number): void {
    const fire = this.by.get(id);
    if (fire?.burning) {
      fire.burning = false;
      fire.since = 0;
      fire.from = fire.level;
    }
  }

  lightAll({ gold, from, speed = 40 }: { gold?: boolean | number; from?: { x: number; y: number }; speed?: number } = {}): void {
    for (const fire of this.all) {
      this.light(fire.id, { gold, after: from ? Math.hypot(fire.x - from.x, fire.y - from.y) / TILE / speed : 0 });
    }
  }

  step(dt: number, switches: Float32Array, { calm = false, lightsOut = false, dim = 1 } = {}): void {
    this.platform = lightsOut ? Math.max(0, this.platform - dt / FADE_S) : Math.min(1, this.platform + dt / FADE_S);
    for (const fire of this.all) {
      if (fire.since < SETTLED) {
        const was = fire.since;
        const now = (fire.since = Math.min(SETTLED, fire.since + dt));
        if (was <= 0 && now > 0 && fire.burning) this.leaps(fire);
        if (now > 0) {
          fire.level =
            now === SETTLED
              ? +fire.burning
              : fire.burning
                ? flare(now, fire.from, calm)
                : Math.max(0, fire.from * (1 - now / FADE_S));
        }
      }
      if (fire.gold !== fire.golden && fire.since > 0) {
        fire.gold = fire.golden > fire.gold ? Math.min(1, fire.gold + dt / GOLD_S) : Math.max(0, fire.gold - dt / GOLD_S);
      }
      switches[fire.id * 2] = fire.level * (fire.kind === 'platform' ? this.platform * dim : 1);
      switches[fire.id * 2 + 1] = fire.gold;
    }
  }
}

function flare(t: number, from: number, calm: boolean): number {
  if (calm) return from + (1 - from) * Math.min(1, t / FADE_S);
  const peak = from > 0.5 ? 1.45 : 1.9;
  return t < FLARE_S ? from + (peak - from) * (t / FLARE_S) : 1 + (peak - 1) * Math.exp(-(t - FLARE_S) / SETTLE_S);
}

const SMALL_HEARD = 300;
const BIG_HEARD = 450;
const CRACKLE_VOLUMES = [0.42, 0.26, 0.16];
const HEARD_FAR = 900;

export function nearFires(
  fires: Fire[],
  at: { x: number; y: number },
  right: { x: number; y: number },
): { volume: number; distance: number; pan: number }[] {
  const near: { f: Fire; far: number; part: number }[] = [];
  for (const fire of fires) {
    const far = Math.hypot(fire.x - at.x, fire.y - at.y);
    const part = far / (fire.kind === 'big' || fire.kind === 'great' ? BIG_HEARD : SMALL_HEARD);
    if (part < 1) near.push({ f: fire, far, part });
  }
  return near
    .sort((a, b) => a.part - b.part)
    .slice(0, CRACKLE_VOLUMES.length)
    .map(({ f, far, part }, i) => ({
      volume: CRACKLE_VOLUMES[i]! * (f.kind === 'great' ? 1.6 : f.kind === 'big' ? 1.3 : 1),
      distance: part * HEARD_FAR,
      pan: panOf(f, far, at, right),
    }));
}

export function panOf(
  at: { x: number; y: number },
  distance: number,
  self: { x: number; y: number },
  right: { x: number; y: number },
): number {
  return Math.max(-0.7, Math.min(0.7, ((at.x - self.x) * right.x + (at.y - self.y) * right.y) / Math.max(distance, 200)));
}
