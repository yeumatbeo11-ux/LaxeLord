import type { Frame } from "@laxelore/protocol/framing.js";

export const GAUGE_MESSAGE = 34051;

export function decodeGauge({ id, body }: Frame): number | null {
  return id !== 34051 || body.byteLength < 16
    ? null
    : Math.min(3e3, new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(12, true));
}

let gauge = 0;

export const setGauge = (value: number): void => {
  gauge = value;
};

export const gaugeLevel = (): number => Math.floor(gauge / 600);

export const gaugeFraction = (): number => (gauge % 600) / 600;

const FIRST_GAUGE = 2001;
const LAST_GAUGE = 2005;

export const isGaugeSkill = (code: number): boolean => {
  const base = Math.floor(code / 10);
  return base >= FIRST_GAUGE && base <= LAST_GAUGE;
};

export interface QuickView {
  code: number;
  name: string;
  attack?: unknown;
  count?: number;
  usable?: boolean;
}

export function gaugeQuickSlots<T extends QuickView>(slots: (T | null)[], name: (n: string) => string): (T | null)[] {
  const level = gaugeLevel();
  return slots.map((slot) => {
    if (!slot || slot.attack || slot.count !== undefined || !isGaugeSkill(slot.code)) return slot;
    const code = Math.floor(slot.code / 10) * 10 + Math.max(0, level - 1);
    return level > 0 ? { ...slot, code, usable: true } : { ...slot, code, usable: false, name: name(slot.name) };
  });
}
