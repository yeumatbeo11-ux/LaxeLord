import type { Floor, Morph, Pull } from "./effects.js";
import { sampleKeys } from "./keys.js";

const sample = new Float32Array(4);
const pullState = new Float64Array(5);
let morphed = new Float32Array();

export function preparePull(pull: Pull | null, floor: Floor | null, time: number, nodePos: Float32Array, nodeRot: Float32Array, frameNode: number): void {
  if (floor) pullState[4] = nodePos[floor.node * 3 + 2]!;
  if (!pull) return;
  if (pull.keys) {
    sampleKeys(pull.keys, time, sample);
    pullState[0] = pull.strength * sample[0]!;
  } else pullState[0] = pull.strength;
  if (pull.along) return;
  const target = pull.node * 3;
  if (frameNode < 0) {
    pullState[1] = nodePos[target]!;
    pullState[2] = nodePos[target + 1]!;
    pullState[3] = nodePos[target + 2]!;
    return;
  }
  const r = frameNode * 9;
  const o = frameNode * 3;
  const dx = nodePos[target]! - nodePos[o]!;
  const dy = nodePos[target + 1]! - nodePos[o + 1]!;
  const dz = nodePos[target + 2]! - nodePos[o + 2]!;
  const scale2 = nodeRot[r]! ** 2 + nodeRot[r + 3]! ** 2 + nodeRot[r + 6]! ** 2 || 1;
  pullState[1] = (nodeRot[r]! * dx + nodeRot[r + 3]! * dy + nodeRot[r + 6]! * dz) / scale2;
  pullState[2] = (nodeRot[r + 1]! * dx + nodeRot[r + 4]! * dy + nodeRot[r + 7]! * dz) / scale2;
  pullState[3] = (nodeRot[r + 2]! * dx + nodeRot[r + 5]! * dy + nodeRot[r + 8]! * dz) / scale2;
}

export function applyPull(pull: Pull, pos: Float32Array, vel: Float32Array, at: number, dt: number): void {
  let force = pullState[0]! * dt;
  if (pull.along) {
    vel[at] = vel[at]! + pull.along[0] * force;
    vel[at + 1] = vel[at + 1]! + pull.along[1] * force;
    vel[at + 2] = vel[at + 2]! + pull.along[2] * force;
    return;
  }
  const dx = pullState[1]! - pos[at]!;
  const dy = pullState[2]! - pos[at + 1]!;
  const dz = pullState[3]! - pos[at + 2]!;
  const distance = Math.hypot(dx, dy, dz);
  if (distance < 1e-3) return;
  force *= (pull.decay ? Math.exp(-pull.decay * distance) : 1) / distance;
  vel[at] = vel[at]! + dx * force;
  vel[at + 1] = vel[at + 1]! + dy * force;
  vel[at + 2] = vel[at + 2]! + dz * force;
}

export function bounceOnFloor(floor: Floor, pos: Float32Array, vel: Float32Array, at: number, dt: number): void {
  const fall = vel[at + 2]!;
  const ground = pullState[4]!;
  if (fall >= 0 || pos[at + 2]! >= ground || pos[at + 2]! - fall * dt < ground - 0.5) return;
  pos[at + 2] = ground;
  vel[at] = vel[at]! * floor.bounce;
  vel[at + 1] = vel[at + 1]! * floor.bounce;
  vel[at + 2] = -fall * floor.bounce;
}

export function morphPositions(base: Float32Array, morphs: Morph[], time: number): Float32Array {
  if (morphed.length < base.length) morphed = new Float32Array(base.length);
  for (let i = 0; i < base.length; i++) morphed[i] = base[i]!;
  for (const { delta, keys, weight } of morphs) {
    let amount = weight;
    if (keys) {
      sampleKeys(keys, time, sample);
      amount = sample[0]!;
    }
    if (amount) for (let i = 0; i < base.length; i++) morphed[i] = morphed[i]! + delta[i]! * amount;
  }
  return morphed;
}

export function uvTransform(out: Float32Array, offsetU: number, offsetV: number, scaleU: number, scaleV: number, angle: number, pivotU: number, pivotV: number): void {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const u = -pivotU - offsetU;
  const v = offsetV - pivotV;
  out[0] = scaleU * cos;
  out[1] = scaleU * sin;
  out[2] = -scaleV * sin;
  out[3] = scaleV * cos;
  out[4] = scaleU * (cos * u + sin * v) + pivotU;
  out[5] = scaleV * (cos * v - sin * u) + pivotV;
}
