export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Ray {
  origin: Vec3;
  dir: Vec3;
}

export function rayCapsule(ray: Ray, base: Vec3, radius: number, height: number): number | null {
  const { origin, dir } = ray;
  const low = base.z + Math.min(radius, height / 2);
  const high = Math.max(low, base.z + height - radius);
  const ox = origin.x - base.x;
  const oy = origin.y - base.y;
  const a = dir.x * dir.x + dir.y * dir.y;
  const b = ox * dir.x + oy * dir.y;
  const c = ox * ox + oy * oy - radius * radius;
  let hit: number | null = null;
  if (a > 1e-9) {
    const disc = b * b - a * c;
    if (disc < 0) return null;
    const t = (-b - Math.sqrt(disc)) / a;
    const z = origin.z + dir.z * t;
    if (t >= 0 && z >= low && z <= high) hit = t;
  }
  for (const cz of [low, high]) {
    const oz = origin.z - cz;
    const bb = ox * dir.x + oy * dir.y + oz * dir.z;
    const disc = bb * bb - (ox * ox + oy * oy + oz * oz - radius * radius);
    if (disc < 0) continue;
    const t = -bb - Math.sqrt(disc);
    if (t >= 0 && (hit === null || t < hit)) hit = t;
  }
  return hit;
}

export function rayAxisDistance(ray: Ray, base: Vec3, height: number): number {
  const { origin, dir } = ray;
  const ox = origin.x - base.x;
  const oy = origin.y - base.y;
  const a = dir.x * dir.x + dir.y * dir.y;
  const t = a > 1e-9 ? Math.max(0, -(ox * dir.x + oy * dir.y) / a) : 0;
  const oz = origin.z - Math.min(base.z + height, Math.max(base.z, a > 1e-9 ? origin.z + dir.z * t : base.z));
  const s = Math.max(0, -(ox * dir.x + oy * dir.y + oz * dir.z));
  return Math.hypot(ox + dir.x * s, oy + dir.y * s, oz + dir.z * s);
}

export function rayGround(
  ray: Ray,
  terrain: { heightAt(x: number, y: number): number; sizeX: number; sizeY: number },
  maxDistance: number,
): { x: number; y: number; distance: number } | null {
  const { origin, dir } = ray;
  const above = (t: number): number => origin.z + dir.z * t - terrain.heightAt(origin.x + dir.x * t, origin.y + dir.y * t);
  if (above(0) < 0) return null;
  for (let t = 0; t < maxDistance; ) {
    const next = Math.min(maxDistance, t + 6 + t * 0.01);
    if (above(next) <= 0) {
      let lo = t;
      let hi = next;
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) / 2;
        if (above(mid) > 0) lo = mid;
        else hi = mid;
      }
      const x = origin.x + dir.x * hi;
      const y = origin.y + dir.y * hi;
      return x < 0 || y < 0 || x > terrain.sizeX || y > terrain.sizeY ? null : { x, y, distance: hi };
    }
    t = next;
  }
  return null;
}
