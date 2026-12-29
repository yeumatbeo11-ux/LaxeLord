import type { Vec3 } from "./types.js";

export const PORTAL_MAP = 40002;
export const PORTAL_ID = 4294000009;

const MOUTH = { x: 413.1, y: 849.5, z: 30.6, radius: 9.4 };
const AREA = { x1: 403, x2: 423, y1: 847, y2: 858 };
const WIDE = 1.5;
const CALM_MS = 5000;

export const PORTAL_SPOT = { x: MOUTH.x * 25, y: MOUTH.y * 25 };

export const inPortalArea = ({ x, y }: { x: number; y: number }, wide = false): boolean => {
  const pad = wide ? WIDE : 0;
  const tx = x / 25;
  const ty = y / 25;
  return tx >= AREA.x1 - pad && tx <= AREA.x2 + pad && ty >= AREA.y1 - pad && ty <= AREA.y2;
};

export const portalApproach = ({ x }: { x: number }): { x: number; y: number } => ({
  x: Math.min(419, Math.max(407, x / 25)) * 25,
  y: (AREA.y1 + 0.8) * 25,
});

let self: { x: number; y: number } | null = null;

export function setPortalSelf(pos: { x: number; y: number } | null): void {
  self = pos;
}

export function pickPortal(ray: { origin: Vec3; dir: Vec3 }): { id: number; distance: number; radius: number } | null {
  if (!self || Math.hypot(self.x - PORTAL_SPOT.x, self.y - PORTAL_SPOT.y) > 1500) return null;
  const { origin, dir } = ray;
  const t = Math.abs(dir.y) < 1e-4 ? -1 : (PORTAL_SPOT.y - origin.y) / dir.y;
  return t <= 0 || Math.hypot(origin.x + dir.x * t - PORTAL_SPOT.x, origin.z + dir.z * t - MOUTH.z * 25) > MOUTH.radius * 25
    ? null
    : { id: PORTAL_ID, distance: t, radius: 25 };
}

export class PortalTrigger {
  #inside: boolean | null = null;
  #armed = false;
  #hp = 0;
  #fought = -Infinity;

  step(
    nowMs: number,
    pos: { x: number; y: number } | null,
    self: { hp?: number; anim?: string; dead?: boolean } | null | undefined,
    allowed: () => boolean = () => true,
  ): "in" | "out" | null {
    if ((self?.hp ?? 0) < this.#hp || self?.anim === `attack` || self?.anim === `skill`) this.#fought = nowMs;
    this.#hp = self?.hp ?? 0;
    if (!pos) {
      this.#inside = null;
      this.#armed = false;
      return null;
    }
    const was = this.#inside;
    const now = (this.#inside = inPortalArea(pos, was === true));
    if (was !== null && was !== now) this.#armed = now;
    if (was && !now) return `out`;
    if (!this.#armed || self?.dead || nowMs - this.#fought < CALM_MS || !allowed()) return null;
    this.#armed = false;
    return `in`;
  }

  get inside(): boolean {
    return this.#inside === true;
  }

  forget(): void {
    this.#inside = null;
    this.#armed = false;
    this.#hp = 0;
  }
}
