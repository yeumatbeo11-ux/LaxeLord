const STORAGE_KEY = "laxelore.autoskill";
const storage = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

let memory: Record<string, unknown> = {};

function load(): Record<string, unknown> {
  try {
    const saved: unknown = JSON.parse(storage()?.getItem(STORAGE_KEY) ?? "null");
    if (typeof saved === "object" && saved && !Array.isArray(saved)) memory = saved as Record<string, unknown>;
  } catch {
  }
  return memory;
}

/** The quick bar slots, 0 to 29 over all three bars, whose skill this character lets auto attack cast. */
export function markedSlots(charId: number): number[] {
  const slots = load()[charId];
  return Array.isArray(slots) ? slots.filter((slot) => Number.isInteger(slot)) : [];
}

export function toggleMark(charId: number, slot: number): void {
  const slots = markedSlots(charId);
  memory = { ...memory, [charId]: slots.includes(slot) ? slots.filter((s) => s !== slot) : [...slots, slot] };
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify(memory));
  } catch {
  }
}
