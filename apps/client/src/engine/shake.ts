export type ShakeKind = "light" | "hard" | "heavy" | "rumble";

type Key = [number, number, number];

const CURVES: Record<ShakeKind, Key[]> = {
  light: [[0.133, 0, 0], [0.167, 0, -5], [0.233, 0, 1], [0.267, 0, 0.7], [0.3, 0, 0.3], [0.333, 0, 0]],
  hard: [[0.1, 0, 0], [0.133, 0, -10], [0.167, 0, -6.4], [0.2, 0, 0.4], [0.233, 0, 4], [0.267, 0, 3.9], [0.3, 0, 3.6], [0.333, 0, 3.1], [0.367, 0, 2.5], [0.4, 0, 1.9], [0.433, 0, 1.2], [0.467, 0, 0.6], [0.5, 0, 0]],
  heavy: [[0.133, 0, 0], [0.167, 0, -20], [0.233, 0, 15], [0.267, 0, 9.3], [0.3, 0, -1.3], [0.333, 0, -7], [0.367, 0, -6.3], [0.4, 0, -4.5], [0.433, 0, -2.5], [0.467, 0, -0.7], [0.5, 0, 0]],
  rumble: [[0, 0, 0], [0.067, -4.8, 5], [0.1, -4.3, 4.2], [0.133, -3.2, 2.5], [0.167, -1.6, 0.8], [0.2, 0, 0], [0.233, 2.8, 2.4], [0.267, 4.8, 4.8], [0.333, 4.4, 4.4], [0.4, 3.5, 3.5], [0.5, 1.8, 1.8], [0.567, 0.7, 0.7], [0.667, 0, 0]],
};

export function shakeAt(kind: ShakeKind, t: number): { aside: number; up: number } | null {
  const keys = CURVES[kind];
  if (t < 0 || t >= keys[keys.length - 1]![0]) return null;
  const i = keys.findIndex(([at]) => at > t);
  if (i <= 0) return { aside: 0, up: 0 };
  const [t0, a0, u0] = keys[i - 1]!;
  const [t1, a1, u1] = keys[i]!;
  const f = (t - t0) / (t1 - t0);
  return { aside: a0 + (a1 - a0) * f, up: u0 + (u1 - u0) * f };
}

const SHAKE_REACH = 60;

export const shakeFalloff = (distance: number): number => Math.min(1, Math.max(0, (SHAKE_REACH - distance) / 34));
