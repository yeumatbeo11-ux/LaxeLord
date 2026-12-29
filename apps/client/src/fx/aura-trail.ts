import type { FxBatch } from '../assets/fx-player/batch.js';

const POINT = 7;
const MIN_STEP = 1.8;
const MAX_STEP = 100;

const between = (a: number, b: number, c: number, d: number): number => (9 * (b + c) - a - d) / 16;

export class AuraTrail {
  picture: number;
  life: number;
  most: number;
  data: Float32Array;
  first = 0;
  count = 0;
  time = 0;

  constructor(picture: number, life: number, most: number) {
    this.picture = picture;
    this.life = life;
    this.most = most;
    this.data = new Float32Array(most * POINT);
  }

  clear(): void {
    this.count = this.first = 0;
  }

  tick(dt: number): void {
    for (this.time += dt; this.count && this.time - this.data[this.first * POINT + 6]! > this.life; ) {
      this.first = (this.first + 1) % this.most;
      this.count--;
    }
  }

  add(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void {
    const data = this.data;
    if (this.count) {
      const last = this.at(this.count - 1);
      const step = Math.hypot(x1 - data[last + 3]!, y1 - data[last + 4]!, z1 - data[last + 5]!);
      if (step < MIN_STEP) return;
      if (step > MAX_STEP) this.clear();
      else if (this.count > 1 && data[last + 6]! - data[this.at(this.count - 2) + 6]! < this.life / (this.most - 2)) {
        this.count--;
      }
    }
    if (this.count === this.most) {
      this.first = (this.first + 1) % this.most;
      this.count--;
    }
    let at = this.at(this.count++);
    data[at++] = x0;
    data[at++] = y0;
    data[at++] = z0;
    data[at++] = x1;
    data[at++] = y1;
    data[at++] = z1;
    data[at] = this.time;
  }

  draw(batch: FxBatch): void {
    const count = this.count;
    const rows = count * 2 - 1;
    if (count < 2 || !batch.room(rows * 2, (rows - 1) * 6)) return;
    const data = this.data;
    const first = batch.vertices;
    let total = 0;
    let along = 0;
    for (let i = 1; i < count; i++) total += this.far(i);
    for (let r = 0; r < rows; r++) {
      const i = r >> 1;
      const mid = r & 1;
      const a = this.at(i);
      const b = this.at(Math.min(count - 1, i + 1));
      const before = this.at(Math.max(0, i - 1));
      const after = this.at(Math.min(count - 1, i + 2));
      if (!mid && i) along += this.far(i);
      const v = 1 - (along + (mid ? this.far(i + 1) / 2 : 0)) / total;
      for (let k = 0; k < 6; k += 3) {
        const x = mid ? between(data[before + k]!, data[a + k]!, data[b + k]!, data[after + k]!) : data[a + k]!;
        const y = mid
          ? between(data[before + k + 1]!, data[a + k + 1]!, data[b + k + 1]!, data[after + k + 1]!)
          : data[a + k + 1]!;
        const z = mid
          ? between(data[before + k + 2]!, data[a + k + 2]!, data[b + k + 2]!, data[after + k + 2]!)
          : data[a + k + 2]!;
        batch.vertex(x, y, z, k / 3, v, 0, 0, 1, 1, 1, 1, this.picture, 0, 1);
      }
    }
    const index = batch.index;
    let n = batch.indices;
    for (let s = 0; s < rows - 1; s++) {
      const v = first + s * 2;
      index[n++] = v;
      index[n++] = v + 1;
      index[n++] = v + 2;
      index[n++] = v + 2;
      index[n++] = v + 1;
      index[n++] = v + 3;
    }
    batch.indices = n;
  }

  at(i: number): number {
    return ((this.first + i) % this.most) * POINT;
  }

  far(i: number): number {
    const data = this.data;
    const a = this.at(i - 1);
    const b = this.at(i);
    return Math.hypot(data[b + 3]! - data[a + 3]!, data[b + 4]! - data[a + 4]!, data[b + 5]! - data[a + 5]!);
  }
}
