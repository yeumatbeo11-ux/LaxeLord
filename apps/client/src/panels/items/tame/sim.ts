export interface TameMove {
  kind: number;
  side: number;
  at: number;
  warn: number;
  length: number;
  force: number;
}

export interface TameCourse {
  topple: number;
  hold: number;
  full: number;
  grip: number;
  moves: TameMove[];
}

export const SWAY_MAX = 1e6;
export const SWAY_FAR = 68e4;
export const LEAN_STEP = 125;

export const int = (n: number): number => n | 0;

export const ramp = (into: number, length: number, rise: number, fall: number): number =>
  Math.min(1e3, int(((into + 1) * 1e3) / rise), int(((length - into) * 1e3) / fall));

export function movePush(move: TameMove, tick: number): number {
  const into = tick - move.at - move.warn;
  if (into < 0 || into >= move.length || move.kind === 4) return 0;
  const shape =
    move.kind === 0
      ? ramp(into, move.length, 4, 4)
      : move.kind === 1
        ? into >= move.length - 8
          ? -700
          : ramp(into, move.length - 8, 10, 1)
        : move.kind === 2
          ? ramp(into, move.length, 22, 10)
          : int(into / 6) % 2 == 0
            ? 1e3
            : -1e3;
  return move.side * int((move.force * shape) / 1e3);
}

export class TameRide {
  course: TameCourse;
  tick = 0;
  lean = 0;
  x = 0;
  speed = 0;
  calm = 0;
  grip: number;
  thrown = 0;
  tamed = false;

  constructor(course: TameCourse) {
    this.course = course;
    this.grip = course.grip;
  }

  get over(): boolean {
    return this.tamed || this.thrown !== 0;
  }

  step(side: number): void {
    if (this.over) return;
    const { course } = this;
    this.lean =
      side === 0
        ? this.lean > 0
          ? Math.max(0, this.lean - LEAN_STEP)
          : Math.min(0, this.lean + LEAN_STEP)
        : Math.min(1e3, Math.max(-1e3, this.lean + side * LEAN_STEP));
    let push = 0;
    for (const move of course.moves) {
      if (move.at > this.tick) break;
      push += movePush(move, this.tick);
    }
    const force = int((this.x * course.topple) / SWAY_MAX) + push + int((this.lean * course.hold) / 1e3);
    this.speed = int(((this.speed + force) * 985) / 1e3);
    this.x += this.speed;
    const far = Math.abs(this.x);
    if (far >= 1e6) {
      const sign = this.x > 0 ? 1 : -1;
      this.x = sign * SWAY_MAX;
      if (this.speed * sign > 0) this.speed = 0;
      if (--this.grip <= 0) this.thrown = sign;
    } else if (this.tick % 5 == 0 && this.grip < course.grip) this.grip++;
    this.calm += far <= 34e4 ? 10 : far <= 68e4 ? 7 : 5;
    this.tick++;
    if (!this.thrown && (this.calm >= course.full || this.tick >= 1e3)) this.tamed = true;
  }
}

export function autoLean(ride: TameRide): number {
  let push = 0;
  for (const move of ride.course.moves) {
    if (move.at > ride.tick + 9) break;
    push += movePush(move, ride.tick + 9);
  }
  const ahead = ride.x + ride.speed * 14 + push * 260;
  return Math.abs(ahead) < 13e4 ? 0 : ahead > 0 ? -1 : 1;
}
