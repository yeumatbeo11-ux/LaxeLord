export class FrameLimiter {
  fps = 0;
  next = 0;

  due(nowMs: number): boolean {
    if (!this.fps) return true;
    const gap = 1000 / this.fps;
    if (nowMs < this.next - 1.5) return false;
    this.next = nowMs - this.next > gap ? nowMs + gap : this.next + gap;
    return true;
  }
}

const MAX_STEPS = 12;
const STEP_MS = 20;

export class FixedStep {
  rest = 0;
  last = -1;

  advance(nowMs: number, max = MAX_STEPS): number {
    if (this.last >= 0) this.rest += Math.max(0, nowMs - this.last);
    this.last = nowMs;
    const steps = Math.floor(this.rest / STEP_MS);
    if (steps > max) {
      this.rest = 0;
      return max;
    }
    this.rest -= steps * STEP_MS;
    return steps;
  }

  get alpha(): number {
    return this.rest / STEP_MS;
  }

  restart(): void {
    this.last = -1;
    this.rest = 0;
  }
}

const DAY_SPEED = 24;

export class DayClock {
  second = 43200;
  atMs = 0;

  set(second: number, atMs = performance.now()): void {
    this.second = second;
    this.atMs = atMs;
  }

  hour(nowMs = performance.now()): number {
    return ((this.second + ((nowMs - this.atMs) / 1000) * DAY_SPEED) / 3600) % 24;
  }
}

const PACE_SLACK_MS = 45;

export class SimPacer {
  sim: { timeMs: number } | null = null;
  ahead = 0;
  simMs = 0;

  advance(dt: number, sim: { timeMs: number }): number {
    if (sim !== this.sim) {
      this.sim = sim;
      this.ahead = 0;
      this.simMs = sim.timeMs;
    }
    this.ahead += dt * 1000 - (sim.timeMs - this.simMs);
    this.simMs = sim.timeMs;
    if (Math.abs(this.ahead) <= PACE_SLACK_MS) return dt;
    const take = this.ahead > 0 ? Math.min(this.ahead - PACE_SLACK_MS, dt * 500) : this.ahead;
    this.ahead -= take;
    return dt - take / 1000;
  }
}
