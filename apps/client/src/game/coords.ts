export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export function serverToScene<T extends Vec3>(p: Vec3, out: T): T {
  const { x, y, z } = p;
  out.x = x / 25;
  out.y = z / 25;
  out.z = -y / 25;
  return out;
}

export function sceneToServer<T extends Vec3>(p: Vec3, out: T): T {
  const { x, y, z } = p;
  out.x = x * 25;
  out.y = -z * 25;
  out.z = y * 25;
  return out;
}

export const facingToYaw = (facing: number): number => facing + Math.PI / 2;

export function wrapAngle(a: number): number {
  const full = 2 * Math.PI;
  const r = (a + Math.PI) % full;
  return (r < 0 ? r + full : r) - Math.PI;
}

export function turnToward(from: number, to: number, maxStep: number): number {
  const d = wrapAngle(to - from);
  return wrapAngle(Math.abs(d) <= maxStep ? to : from + Math.sign(d) * maxStep);
}

export function jumpHeight(ms: number): number {
  const t = ms / 1e3;
  return ms > 0 && ms < 612 ? 60 * (3 * t - 4.9 * t * t) : 0;
}

export function lerpPosition<T extends Vec3>(a: Vec3, b: Vec3, t: number, out: T, snap = 200): T {
  const k = Math.abs(b.x - a.x) + Math.abs(b.y - a.y) > snap ? 1 : t;
  out.x = a.x + (b.x - a.x) * k;
  out.y = a.y + (b.y - a.y) * k;
  out.z = a.z + (b.z - a.z) * k;
  return out;
}
