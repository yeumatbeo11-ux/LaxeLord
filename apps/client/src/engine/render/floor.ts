import type { Ground } from "../types.js";

export class FloorProbe {
  ground: Ground;
  step: number;
  last = 0;
  gap = 0;

  constructor(ground: Ground, step: number) {
    this.ground = ground;
    this.step = step;
  }

  begin(ground: Ground, last: number, step: number): this {
    this.ground = ground;
    this.last = last;
    this.step = step;
    this.gap = 0;
    return this;
  }

  next(x: number, y: number): number | null {
    const height = this.ground(x, y);
    const jump = Math.abs(height - this.last);
    if (jump > 2.2 * Math.max(this.step, 10) + 9 + 0.4 * this.gap && !(jump <= 65 && this.ground.walkable?.(x, y))) {
      this.gap += this.step;
      return null;
    }
    this.last = height;
    this.gap = 0;
    return height;
  }
}
