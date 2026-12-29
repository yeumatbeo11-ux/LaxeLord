import type { Terrain, Vec3 } from "../types.js";

const MS = 1000;

export function groundAt(terrain: Terrain, x: number, y: number, even: number): number {
  if (even >= 1 && terrain.evenAt) return terrain.evenAt(x, y);
  const real = terrain.heightAt(x, y);
  return even > 0 && terrain.evenAt ? real + (terrain.evenAt(x, y) - real) * even : real;
}

export class Feet {
  walks = 0;
  share = 0;
  x = NaN;
  y = NaN;
  z = 0;
  goal = 0;
  left = 0;
  then = NaN;
  walked = 0;

  place(pos: Vec3, moving: boolean, nowMs: number, terrain?: Terrain | null): void {
    const moved = Math.hypot(pos.x - this.x, pos.y - this.y);
    const dt = (nowMs - this.then) / MS;
    if (moved === 0 && dt === 0) {
      pos.z = this.z;
      return;
    }
    const steady = dt >= 0 && dt < 0.5;
    if (moving) this.walked = nowMs;
    if (steady) {
      if (moving) this.share = Math.min(1, this.share + dt / 0.15);
      else if (nowMs - this.walked > 0.05 * MS) this.share = Math.max(0, this.share - dt / 0.22);
    } else {
      this.share = +!!moving;
    }
    this.walks = this.share * this.share * (3 - 2 * this.share);
    const goal = this.walks > 0 && terrain?.evenAt ? pos.z + (terrain.evenAt(pos.x, pos.y) - pos.z) * this.walks : pos.z;
    const step = goal - this.goal;
    const over = Math.abs(step) - 0.8 * moved - 40 * dt;
    this.left = !steady || Math.abs(step) > 15 ? 0 : (this.left - (over > 0 ? Math.sign(step) * over : 0)) * Math.exp(-dt / 0.08);
    if (Math.abs(this.left) < 0.01) this.left = 0;
    this.x = pos.x;
    this.y = pos.y;
    this.goal = goal;
    this.then = nowMs;
    pos.z = this.z = goal + this.left;
  }

  rest(): void {
    this.then = NaN;
    this.walks = 0;
  }
}
