import '../game/coords.js';

const TRIES: [number, number][] = [
  [0.4, 1],
  [-0.4, 1],
  [0, 1],
  [0.85, 1],
  [-0.85, 1],
  [0.4, 0.7],
  [-0.4, 0.7],
  [1.35, 0.8],
  [-1.35, 0.8],
  [0, 0.6],
  [0.85, 0.55],
  [-0.85, 0.55],
];
const SLOPE = 1.1;
const MAX_RISE = 60;
const STEPS = 24;

export interface Point {
  x: number;
  y: number;
}

export interface Point3 extends Point {
  z: number;
}

export interface PathPoint extends Point {
  yaw: number;
}

export interface RideGround {
  heightAt(x: number, y: number): number;
  walkable(x: number, y: number): boolean;
}

export const headingVector = (yaw: number): [number, number] => [Math.sin(yaw), -Math.cos(yaw)];

export class RidePath {
  points: PathPoint[];
  at = [0];

  constructor(points: PathPoint[]) {
    this.points = points;
    for (let i = 1; i < points.length; i++) {
      this.at.push(this.at[i - 1]! + Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y));
    }
  }

  get length(): number {
    return this.at[this.at.length - 1]!;
  }

  before(back: number, out: PathPoint): PathPoint {
    const { at, points } = this;
    const along = Math.min(this.length, Math.max(0, this.length - back));
    let i = 1;
    while (i < at.length - 1 && at[i]! < along) i++;
    const a = points[i - 1]!;
    const b = points[i]!;
    const k = (along - at[i - 1]!) / Math.max(1e-6, at[i]! - at[i - 1]!);
    out.x = a.x + (b.x - a.x) * k;
    out.y = a.y + (b.y - a.y) * k;
    out.yaw = a.yaw + Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw)) * k;
    return out;
  }

  static to(from: Point3, yaw: number, reach: number, ground: RideGround, side = 1): RidePath | null {
    if (Math.abs(ground.heightAt(from.x, from.y) - from.z) > 25) return null;
    for (const [aside, part] of TRIES) {
      const points = hermite(from, yaw, reach * part, aside * side);
      if (walkable(points, ground)) return new RidePath(points);
    }
    return null;
  }
}

function hermite(to: Point, yaw: number, reach: number, aside: number): PathPoint[] {
  const [bx, by] = headingVector(yaw + Math.PI + aside);
  const [ex, ey] = headingVector(yaw);
  const sx = to.x + bx * reach;
  const sy = to.y + by * reach;
  const points: PathPoint[] = [];
  const [tx, ty] = headingVector(yaw + aside * 1.35);
  const pull = reach * (0.9 + Math.abs(aside) * 0.25);
  for (let i = 0; i <= STEPS; i++) {
    const t = i / STEPS;
    const t2 = t * t;
    const t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1;
    const h10 = t3 - 2 * t2 + t;
    const h01 = 3 * t2 - 2 * t3;
    const h11 = t3 - t2;
    const x = h00 * sx + h10 * tx * pull + h01 * to.x + h11 * ex * pull;
    const y = h00 * sy + h10 * ty * pull + h01 * to.y + h11 * ey * pull;
    const d00 = 6 * t2 - 6 * t;
    const d10 = 3 * t2 - 4 * t + 1;
    const d11 = 3 * t2 - 2 * t;
    points.push({
      x,
      y,
      yaw: Math.atan2(d00 * sx + d10 * tx * pull - d00 * to.x + d11 * ex * pull, -(d00 * sy + d10 * ty * pull - d00 * to.y + d11 * ey * pull)),
    });
  }
  points[STEPS]!.yaw = yaw;
  return points;
}

function walkable(points: PathPoint[], ground: RideGround): boolean {
  const end = points[points.length - 1]!;
  const endHeight = ground.heightAt(end.x, end.y);
  let previous = endHeight;
  for (let i = points.length - 2; i >= 0; i--) {
    const p = points[i]!;
    const next = points[i + 1]!;
    const height = ground.heightAt(p.x, p.y);
    if (
      !ground.walkable(p.x, p.y) ||
      Math.abs(height - endHeight) > MAX_RISE ||
      Math.abs(height - previous) > Math.max(6, Math.hypot(p.x - next.x, p.y - next.y) * SLOPE)
    ) {
      return false;
    }
    previous = height;
  }
  return true;
}

export function clearHeading(from: Point, yaw: number, reach: number, ground: RideGround, turns: number[]): number | null {
  for (const turn of turns) {
    const [dx, dy] = headingVector(yaw + turn);
    const points: PathPoint[] = [];
    for (let k = 8; k >= 0; k--) points.push({ x: from.x + (dx * reach * k) / 8, y: from.y + (dy * reach * k) / 8, yaw });
    if (walkable(points, ground)) return yaw + turn;
  }
  return null;
}
