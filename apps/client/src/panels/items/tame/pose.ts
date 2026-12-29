import type { Mount } from "../../../data/mounts.js";
import { SWAY_MAX, type TameCourse, type TameMove } from "./sim.js";

export interface TamePose {
  left: number;
  front: number;
  up: number;
  yaw: number;
  pitch: number;
  roll: number;
  head: number;
  clip: number;
  at: number;
  blend: number;
  fore: number;
}

export const smoothstep = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};
export const hump = (x: number): number => (x <= 0 || x >= 1 ? 0 : Math.sin(Math.PI * x));
export const fract = (x: number): number => x - Math.floor(x);

const DASH_SETTLE = 26;
const AFTER_TICKS = 34;
const LOOK_SETTLE = 14;
const LEAP_START = 0.02;
const LEAP_SPAN = 0.42;
const ROOM_FULL = 1.7;
const SPIN_TICKS = 62;

export function applyMove(pose: TamePose, move: TameMove, tick: number, free: number, still: boolean, mount: Mount): void {
  const since = tick - move.at;
  const end = move.warn + move.length;
  const into = since - move.warn;
  const done = Math.min(1, into / Math.max(1, move.length));
  const after = since - end;
  const side = move.side;
  const strength = Math.min(1.25, move.force / 950);
  if (move.kind === 4) {
    pose.head += 0.85 * side * smoothstep(since / 7) * (1 - smoothstep((since - move.warn) / 7));
    return;
  }
  const crouch = smoothstep(since / (move.warn * 0.55)) * (1 - smoothstep(into / 5));
  pose.pitch -= (move.kind === 3 ? 0.15 : 0.08) * crouch;
  if (move.kind === 3) {
    const shake = smoothstep(into / 4) * (1 - smoothstep((after + 4) / 8));
    const phase = (into / 12) * 2 * Math.PI;
    pose.roll += (still ? 0.06 : 0.3) * side * Math.sin(phase) * shake;
    pose.yaw += (still ? 0.03 : 0.17) * side * Math.cos(phase) * shake;
    pose.left += (still ? 0 : 0.1) * side * Math.sin(phase) * shake;
    pose.head += (still ? 0.25 : 0.55) * side * Math.sin(phase + 0.9) * shake;
    pose.pitch -= 0.06 * shake;
    return;
  }
  const look = smoothstep(since / (move.warn * 0.5)) * (1 - smoothstep((after + 5) / LOOK_SETTLE));
  pose.head += 0.9 * side * look;
  pose.yaw += 0.55 * side * look;
  pose.left -= 0.14 * side * crouch;
  if (into < 0) return;
  if (move.kind === 0) {
    pose.up += (still ? 0.12 : 0.85) * strength * 4 * done * (1 - done);
    pose.pitch +=
      (still ? 0.06 : 0.3) * (done < 1 ? Math.cos(Math.PI * done) * hump(0.12 + 0.76 * done) : -0.5 * hump(after / 9));
    pose.roll -= 0.16 * side * hump(done);
    pose.yaw += 0.28 * side * hump(done);
    pose.left += 0.7 * free * side * smoothstep(done) * (1 - smoothstep(after / DASH_SETTLE));
    pose.fore += done < 1 ? -0.35 * hump(done) : 0.7 * hump(after / 12);
    if (done < 1) {
      pose.clip = mount.run;
      pose.at = fract(LEAP_START + LEAP_SPAN * done);
      pose.blend = 0.08;
    }
    return;
  }
  const runAt = fract((into * 20) / 1e3 / mount.runLength + 0.9);
  if (move.kind === 1) {
    const dash = smoothstep(done / 0.9) * (1 - smoothstep(after / AFTER_TICKS));
    const stop = hump((into - move.length + 10) / 20);
    pose.left += 1.15 * free * side * dash;
    pose.front += 0.85 * free * dash;
    pose.yaw += 0.5 * side * hump(done * 0.92);
    pose.roll -= 0.12 * side * hump(done);
    pose.pitch -= (still ? 0.05 : 0.24) * stop;
    pose.fore += 0.9 * stop - 0.3 * hump(into / 18);
    if (after < 0) {
      pose.clip = mount.run;
      pose.at = runAt;
      pose.blend = 0.1;
    } else if (after < 28) {
      pose.clip = mount.walk;
      pose.at = fract((after * 20) / 1e3 / mount.walkLength);
      pose.blend = 0.14;
    }
  } else if (move.kind === 2 && done < 1) {
    const turns = Math.max(1, Math.round(move.length / SPIN_TICKS));
    const eased = done * done * (3 - 2 * done) * 0.5 + done * 0.5;
    const angle = 2 * Math.PI * turns * eased;
    if (still) pose.yaw += 0.45 * side * hump(done);
    else {
      pose.yaw += side * angle;
      pose.left += 0.4 * free * side * (1 - Math.cos(angle));
      pose.front += 0.4 * free * Math.sin(angle);
    }
    pose.roll -= 0.15 * side * hump(done);
    pose.clip = mount.run;
    pose.at = runAt;
    pose.blend = 0.1;
  }
}

export const freeRoom = (room: number): number => Math.min(1, room / 25 / ROOM_FULL);

export function poseAt(course: TameCourse, tick: number, free: number, still: boolean, mount: Mount): TamePose {
  const seconds = (tick * 20) / 1e3;
  const pose: TamePose = {
    left: 0,
    front: 0,
    up: 0,
    yaw: 0,
    pitch: 0,
    roll: 0,
    head: 0,
    clip: mount.idle,
    at: fract(seconds / 1.3333),
    blend: 0.16,
    fore: 0,
  };
  for (const move of course.moves) {
    if (move.at > tick) break;
    if (tick < move.at + move.warn + move.length + AFTER_TICKS) applyMove(pose, move, tick, free, still, mount);
  }
  pose.head = Math.min(1.15, Math.max(-1.15, pose.head));
  return pose;
}

export function lookSide(course: TameCourse, tick: number): number {
  let side = 0;
  for (const move of course.moves) {
    if (move.at > tick) break;
    if (move.kind !== 3 && tick < move.at + move.warn + (move.kind === 4 ? 0 : move.length))
      side = move.side === 1 ? -1 : 1;
  }
  return side;
}

export function tameSounds(course: TameCourse, mount: Mount, step: number): [number, number][] {
  const sounds: [number, number][] = [];
  const [first, second] = mount.voice.idle;
  const stride = (mount.runLength * 1e3) / 20;
  let roars = 0;
  for (const move of course.moves) {
    const start = move.at + move.warn;
    const end = start + move.length;
    if (move.kind === 4) continue;
    if (move.kind !== 0 || roars === 0 || move.force >= 1100) sounds.push([move.at + 3, roars++ % 2 ? second : first]);
    if (move.kind === 0) sounds.push([end, step], [end + 4, step]);
    else if (move.kind !== 3)
      for (let t = start; t < end; t += stride)
        for (const at of mount.runSteps.filter((_: number, i: number) => i % 2 == 0))
          if (t + at * stride < end) sounds.push([Math.round(t + at * stride), step]);
  }
  return sounds.sort((a, b) => a[0] - b[0]);
}

export const swayOf = (x: number): number => Math.min(1, Math.max(-1, x / SWAY_MAX));
