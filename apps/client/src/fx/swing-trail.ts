import type { FxBatch } from '../assets/fx-player/batch.js';

const POINTS = 24;
const POINT = 7;

export class SwingTrail {
  owner = 0;
  active = false;
  left = 0;
  life = 0.2;
  picture = 0;
  alpha = 1;
  hand = 0;
  reach = 0;
  delay = 0;
  data = new Float32Array(168);
  first = 0;
  count = 0;
  time = 0;

  start(owner: number, picture: number, left: number, life: number): void {
    this.owner = owner;
    this.picture = picture;
    this.left = left;
    this.life = life;
    this.active = true;
    this.count = 0;
    this.first = 0;
    this.time = 0;
    this.delay = 0;
    this.alpha = 1;
  }

  tick(dt: number): void {
    for (this.time += dt; this.count && this.time - this.data[this.first * POINT + 6]! > this.life; ) {
      this.first = (this.first + 1) % POINTS;
      this.count--;
    }
    if (this.left <= 0 && !this.count) this.active = false;
  }

  push(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void {
    if (this.count === POINTS) {
      this.first = (this.first + 1) % POINTS;
      this.count--;
    }
    const data = this.data;
    let at = ((this.first + this.count++) % POINTS) * POINT;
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
    if (count < 2 || !batch.room((count * 2 - 1) * 2, (count * 2 - 2) * 6)) return;
    const data = this.data;
    const first = batch.vertices;
    for (let r = 0; r < count * 2 - 1; r++) {
      const i = r >> 1;
      const mid = r & 1;
      const a = this.at(i);
      const b = this.at(Math.min(count - 1, i + 1));
      const before = this.at(Math.max(0, i - 1));
      const after = this.at(Math.min(count - 1, i + 2));
      const born = mid ? (data[a + 6]! + data[b + 6]!) / 2 : data[a + 6]!;
      const age = Math.min(1, (this.time - born) / this.life);
      for (let k = 0; k < 6; k += 3) {
        const x = mid ? (9 * (data[a + k]! + data[b + k]!) - data[before + k]! - data[after + k]!) / 16 : data[a + k]!;
        const y = mid
          ? (9 * (data[a + k + 1]! + data[b + k + 1]!) - data[before + k + 1]! - data[after + k + 1]!) / 16
          : data[a + k + 1]!;
        const z = mid
          ? (9 * (data[a + k + 2]! + data[b + k + 2]!) - data[before + k + 2]! - data[after + k + 2]!) / 16
          : data[a + k + 2]!;
        batch.vertex(x, y, z, k / 3, age, 0, 0, 1, 1, 1, this.alpha * (1 - age), this.picture, 0, 1);
      }
    }
    const index = batch.index;
    let n = batch.indices;
    for (let s = 0; s < count * 2 - 2; s++) {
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
    return ((this.first + i) % POINTS) * POINT;
  }
}
