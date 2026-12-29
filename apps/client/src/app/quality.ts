import type { Quality } from "../assets/asset-store.js";

export interface QualityProfile {
  maxDpr: number;
  antialias: boolean;
  far: number;
  animated: number;
  actorRange: number;
  labelRange: number;
  roles: number;
  atlas: number;
  drawCalls: number;
}

export const QUALITY_PROFILES: Record<Quality, QualityProfile> = {
  phone: { maxDpr: 1.5, antialias: false, far: 1800, animated: 25, actorRange: 1100, labelRange: 600, roles: 1, atlas: 512, drawCalls: 120 },
  tablet: { maxDpr: 2, antialias: true, far: 2500, animated: 40, actorRange: 1500, labelRange: 800, roles: 1.5, atlas: 1024, drawCalls: 200 },
  desktop: { maxDpr: 2, antialias: true, far: 7000, animated: 60, actorRange: 1700, labelRange: 1000, roles: 1.5, atlas: 1024, drawCalls: 400 },
};

const MIN_LIMIT = 10;
const RAISE_MARGIN = 6;
const RAISE_EVERY_MS = 400;

export class DrawCallGovernor {
  drawCalls: number;
  limit = Infinity;
  raisedAt = -Infinity;

  constructor(drawCalls: number) {
    this.drawCalls = drawCalls;
  }

  frame(calls: number, count: number, nowMs: number): void {
    if (calls > this.drawCalls) {
      this.limit = Math.max(MIN_LIMIT, Math.min(this.limit, count) - (calls - this.drawCalls));
      this.raisedAt = nowMs;
    } else if (calls + RAISE_MARGIN <= this.drawCalls && nowMs - this.raisedAt >= RAISE_EVERY_MS && count >= this.limit) {
      this.limit++;
      this.raisedAt = nowMs;
    }
  }
}

const WINDOW_MS = 3000;
const SLOW_MS = 40;
const GOOD_MS = 20;
const RAISE_AFTER_MS = 20000;

export class ResolutionGovernor {
  steps: number[];
  index = 0;
  sum = 0;
  count = 0;
  goodMs = 0;
  raised = false;

  constructor(max: number) {
    this.steps = [...new Set([max, Math.min(max, 1), Math.min(max, 0.75)])];
  }

  get ratio(): number {
    return this.steps[this.index]!;
  }

  frame(ms: number): boolean {
    if (ms > 500) {
      this.sum = this.count = 0;
      return false;
    }
    this.sum += ms;
    this.count++;
    if (this.sum < WINDOW_MS) return false;
    const average = this.sum / this.count;
    this.sum = this.count = 0;
    this.goodMs = average < GOOD_MS ? this.goodMs + WINDOW_MS : 0;
    if (average > SLOW_MS && this.index < this.steps.length - 1) {
      this.index++;
      return true;
    }
    if (this.goodMs >= RAISE_AFTER_MS && this.index > 0 && !this.raised) {
      this.raised = true;
      this.goodMs = 0;
      this.index--;
      return true;
    }
    return false;
  }
}
