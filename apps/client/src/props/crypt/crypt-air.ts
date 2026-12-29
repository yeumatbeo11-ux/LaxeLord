import { cryptGloom } from '../../data/own.js';
import type { FxSound } from '../../fx/types.js';
import { panOf } from './crypt-fires.js';

type Box = [number, number, number, number];

export function nearBox(x: number, y: number, [x0, y0, x1, y1]: Box, soft = 14): number {
  return Math.max(0, 1 - Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1)) / soft);
}

const HALL: Box = [180, 240, 416, 498];
const PRISON: Box = [118, 420, 214, 530];
const CELLS: Box = [120, 590, 255, 660];
const CELL_CORNER: Box = [194, 510, 208, 524];
const PLATFORM: Box = [262, 660, 334, 740];
const BRIDGE: Box = [256, 545, 340, 655];
const fold = (x: number): number => (x > 298 ? 596 - x : x);

export function airAt(x: number, y: number): { rumble: number; draught: number; howl: number; hum: number } {
  const folded = fold(x);
  const prison = nearBox(folded, y, PRISON);
  const cells = nearBox(folded, y, CELLS);
  const platform = nearBox(x, y, PLATFORM);
  return {
    rumble: 0.55 + 0.35 * prison,
    draught: Math.max(0.75 * nearBox(x, y, HALL) * (1 - prison), 0.35 * nearBox(x, y, BRIDGE)),
    howl: Math.max(0.8 * cells, 0.9 * nearBox(x, y, CELL_CORNER, 10), 0.35 * nearBox(x, y, BRIDGE)),
    hum: 0.9 * platform,
  };
}

const MIST = [28, 20, 20];
const PRISON_MIST = [15, 26, 19];
const PLATFORM_MIST = [13, 23, 36];
const PLATFORM_AREA: Box = [0, 560, 596, 800];

export function mistAt(x: number, y: number): number {
  const prison = nearBox(fold(x), y, PRISON, 20);
  const platform = nearBox(x, y, PLATFORM_AREA, 20);
  return MIST.reduce(
    (color, base, i) => color * 256 + Math.round((base + (PRISON_MIST[i]! - base) * prison) * (1 - platform) + PLATFORM_MIST[i]! * platform),
    0,
  );
}

interface Noise {
  every: [number, number];
  far: [number, number];
  loud: number;
  at: (x: number, y: number) => boolean;
}

const NOISES: Record<'iron' | 'rustle', Noise> = {
  iron: { every: [7, 19], far: [12, 26], loud: 0.5, at: (x, y) => nearBox(fold(x), y, PRISON) > 0.5 },
  rustle: {
    every: [16, 40],
    far: [5, 12],
    loud: 0.9,
    at: (x, y) => nearBox(fold(x), y, CELLS) > 0.5 || nearBox(x, y, CELL_CORNER) > 0.5,
  },
};
const TILE = 25;
const EVERY_MS = 400;
const HUM_SWELL = 1.6;

type AirTable = typeof import('./air-sounds.js').default;

export class CryptAir {
  sound: FxSound;
  random: () => number;
  #table: AirTable | null = null;
  #inside = false;
  #next = 0;
  #due = { iron: 0, rustle: 0 };
  #last = { iron: -1, rustle: -1 };

  constructor(sound: FxSound, random: () => number = Math.random) {
    this.sound = sound;
    this.random = random;
  }

  enter(inside: boolean): void {
    this.#inside = inside;
    this.#due.iron = this.#due.rustle = 0;
    if (!inside || this.#table) return;
    import('./air-sounds.js').then(
      ({ default: table }) => {
        if (this.#table) return;
        this.#table = table;
        this.sound.more?.('/assets/maps2/40004/sounds', this.#table.parts as never);
      },
      (error) => console.warn('no sounds of the crypt', error),
    );
  }

  frame(now: number, self: { x: number; y: number }, right: { x: number; y: number }): void {
    const table = this.#table;
    if (!this.#inside || !table || now < this.#next) return;
    this.#next = now + EVERY_MS;
    const x = self.x / TILE;
    const y = self.y / TILE;
    const levels = airAt(x, y);
    levels.hum *= 1 + HUM_SWELL * cryptGloom.swell;
    for (const name of Object.keys(levels) as (keyof typeof levels)[]) {
      const { id, round } = table.loops[name]!;
      this.sound.steady?.(id, levels[name], 0, 0, [round[0], round[1]]);
    }
    for (const name of Object.keys(NOISES) as (keyof typeof NOISES)[]) {
      this.#noise(name, now, x, y, self, right, table.once[name]!);
    }
  }

  #noise(
    name: keyof typeof NOISES,
    now: number,
    x: number,
    y: number,
    self: { x: number; y: number },
    right: { x: number; y: number },
    ids: number[],
  ): void {
    const noise = NOISES[name];
    const pick = ([from, to]: [number, number]): number => from + (to - from) * this.random();
    if (!noise.at(x, y)) {
      this.#due[name] = 0;
      return;
    }
    if (!this.#due[name]) {
      this.#due[name] = now + pick(noise.every) * 500;
      return;
    }
    if (now < this.#due[name]) return;
    this.#due[name] = now + pick(noise.every) * 1e3;
    let index = Math.floor(this.random() * ids.length);
    if (index === this.#last[name]) index = (index + 1) % ids.length;
    this.#last[name] = index;
    const angle = this.random() * 2 * Math.PI;
    const far = pick(noise.far) * TILE;
    const at = { x: self.x + Math.cos(angle) * far, y: self.y + Math.sin(angle) * far };
    this.sound.play(ids[index]!, noise.loud, far, panOf(at, far, self, right));
  }
}
