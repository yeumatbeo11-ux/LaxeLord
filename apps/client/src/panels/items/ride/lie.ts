import { Quaternion, Vector3 } from "three";
import { approach } from "../../../characters/animal-figure.js";
import { groundAt } from "../../../engine/render/feet.js";
import { headingVector } from "../../../fx/ride-path.js";

export interface Point3 {
  x: number;
  y: number;
  z: number;
}

export interface RideTerrain {
  heightAt(x: number, y: number): number;
  evenAt?(x: number, y: number): number;
  walkable(x: number, y: number): boolean;
}

const PROBE_FAR = 24;
const PITCH_MAX = 0.55;
const PROBE_SIDE = 10;
const LIE_TAU = 0.11;
const TURN_TAU = 0.07;
const TURN_MAX = 9;
const BANK_GAIN = 0.045;
const BANK_MAX = 0.2;

export const AXIS_X = new Vector3(1, 0, 0);
export const AXIS_Y = new Vector3(0, 1, 0);
export const AXIS_Z = new Vector3(0, 0, 1);
export const tmpQuat = new Quaternion();
export const tmpVec = new Vector3();
export const tmpTurn = new Quaternion();
export const tmpWay = { x: 0, y: 0, yaw: 0 };
export const ZERO = new Vector3();
export const IDENTITY = new Quaternion();

export const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

export class Lie {
  yaw = 0;
  pitch = 0;
  roll = 0;
  bank = 0;
  up = 0;
  fresh = true;

  from(yaw: number): void {
    this.yaw = yaw;
    this.pitch = this.roll = this.bank = this.up = 0;
    this.fresh = false;
  }

  follow(at: Point3, yaw: number, dt: number, terrain: RideTerrain | null, run: number, even = 0): void {
    if (this.fresh) this.yaw = yaw;
    const turn = Math.max(-9 * dt, Math.min(TURN_MAX * dt, wrapAngle(yaw - this.yaw) * (1 - Math.exp(-dt / TURN_TAU))));
    this.yaw += turn;
    this.bank = approach(this.bank, dt > 0 ? Math.max(-0.2, Math.min(BANK_MAX, (-turn / dt) * BANK_GAIN)) * run : 0, dt, 0.12);
    let pitch = 0;
    let roll = 0;
    let up = 0;
    if (terrain) {
      const { x, y, z } = at;
      const [hx, hy] = headingVector(this.yaw);
      const height = (px: number, py: number): number => groundAt(terrain, px, py, even);
      const front = height(x + hx * PROBE_FAR, y + hy * PROBE_FAR);
      const back = height(x - hx * PROBE_FAR, y - hy * PROBE_FAR);
      const mid = height(x, y);
      const right = height(x + hy * PROBE_SIDE, y - hx * PROBE_SIDE);
      const left = height(x - hy * PROBE_SIDE, y + hx * PROBE_SIDE);
      const slope = (front - back) / 48;
      const tilt = (left - right) / 20;
      if (Math.abs(front - mid) < PROBE_FAR && Math.abs(back - mid) < PROBE_FAR) {
        pitch = Math.max(-0.55, Math.min(PITCH_MAX, Math.atan(slope)));
        up = Math.max(-4, Math.min(8, (front + back) / 2 - mid));
      }
      if (Math.abs(tilt) < 0.6) roll = Math.atan(tilt) * 0.6;
      if (Math.abs(mid - z) > 30) pitch = roll = up = 0;
    }
    const step = this.fresh ? 1e9 : dt;
    const tau = LIE_TAU + -0.08 * even;
    this.fresh = false;
    this.pitch = approach(this.pitch, pitch, step, tau);
    this.roll = approach(this.roll, roll, step, tau);
    this.up = approach(this.up, up, step, tau);
  }

  turned(amount: number, out: Quaternion): Quaternion {
    return out
      .setFromAxisAngle(AXIS_Y, this.yaw)
      .multiply(tmpQuat.setFromAxisAngle(AXIS_X, -this.pitch * amount))
      .multiply(tmpQuat.setFromAxisAngle(AXIS_Z, (this.roll + this.bank) * amount));
  }

  get raised(): number {
    return (Math.max(0, this.up) * 0.5) / 25;
  }
}
