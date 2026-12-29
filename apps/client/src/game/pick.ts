import type { Ray } from "./pickmath.js";

const BASE = 4294100009;

export const pickId = (index: number): number => BASE + index * 10;
export const pickIndex = (id: number): number => (id - BASE) / 10;
export const isPickId = (id: number): boolean => id >= BASE && id < 4294104009 && (id - BASE) % 10 == 0;

export interface PickHit {
  distance: number;
  [field: string]: unknown;
}

export interface Picker {
  pick(ray: Ray, extra: unknown): PickHit | null | undefined;
  part(id: number): unknown;
  tap(id: number): void;
}

const pickers = new Map<string, Picker>();

export function setPicker(picker: Picker | null, key = "crypt"): void {
  if (picker) pickers.set(key, picker);
  else pickers.delete(key);
}

export function pickNearest(ray: Ray, extra: unknown): PickHit | null {
  let best: PickHit | null = null;
  for (const p of pickers.values()) {
    const hit = p.pick(ray, extra);
    if (hit && (!best || hit.distance < best.distance)) best = hit;
  }
  return best;
}

export function pickPart(id: number): unknown | null {
  for (const p of pickers.values()) {
    const part = p.part(id);
    if (part) return part;
  }
  return null;
}

export const tapPickers = (id: number): void => {
  for (const p of pickers.values()) p.tap(id);
};
