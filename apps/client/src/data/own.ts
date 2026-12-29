export interface OwnMonster {
  templateId: number;
  name?: string;
  level?: number;
  modelId?: number;
  scale?: number;
  height?: number;
  strong?: boolean;
  like?: number;
  voice?: number;
  [key: string]: unknown;
}

export type Voice = unknown;

const monsters = new Map<number, OwnMonster>();

export const ownMonster = (templateId: number): OwnMonster | undefined => monsters.get(templateId);

export const lookAlike = (templateId: number): number => monsters.get(templateId)?.like ?? templateId;

export const soundAlike = (templateId: number): number => monsters.get(templateId)?.voice ?? lookAlike(templateId);

export function setOwnMonsters(list: Iterable<OwnMonster>): void {
  monsters.clear();
  for (const m of list) monsters.set(m.templateId, m);
}

let voices: Record<number, Voice> | null = {};

export function setOwnVoices(next: Record<number, Voice> | null): void {
  voices = next;
}

export const ownVoice = (templateId: number): Voice | null | undefined =>
  monsters.has(templateId) && !voices ? null : (voices?.[templateId] ?? voices?.[monsters.get(templateId)?.voice ?? 0]);

export const cryptGloom: { lightsOut: boolean; warned: boolean; gloom: number; fires: unknown; swell: number } = {
  lightsOut: false,
  warned: false,
  gloom: 0,
  fires: null,
  swell: 0,
};

const CELL = 25;
const blocked = new Map<unknown, [number, number, number, number]>();

export function setBlockedArea(key: unknown, rect: { x1: number; y1: number; x2: number; y2: number } | null): void {
  if (rect) {
    blocked.set(key, [
      Math.floor(rect.x1 / CELL),
      Math.floor(rect.y1 / CELL),
      Math.ceil(rect.x2 / CELL) - 1,
      Math.ceil(rect.y2 / CELL) - 1,
    ]);
  } else blocked.delete(key);
}

export function clearBlockedAreas(): void {
  blocked.clear();
}

export function isBlockedCell(cellX: number, cellY: number): boolean {
  if (blocked.size) {
    for (const [x1, y1, x2, y2] of blocked.values()) {
      if (cellX >= x1 && cellX <= x2 && cellY >= y1 && cellY <= y2) return true;
    }
  }
  return false;
}
