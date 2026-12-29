const STORAGE_KEY = "laxelore.attack";
const storage = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

export type AttackChoice = number | null | "new";

let memory: Record<string, unknown> = {};

function load(): Record<string, unknown> {
  try {
    const saved: unknown = JSON.parse(storage()?.getItem(STORAGE_KEY) ?? "null");
    if (typeof saved === "object" && saved && !Array.isArray(saved)) memory = saved as Record<string, unknown>;
  } catch {
  }
  return memory;
}

export function attackMemory(charId: number): AttackChoice | undefined {
  const slot = load()[charId];
  return slot === null || slot === "new" || (typeof slot == "number" && Number.isInteger(slot) && slot >= 0 && slot < 30)
    ? (slot as AttackChoice)
    : undefined;
}

export function setAttackMemory(charId: number, slot: AttackChoice | undefined): void {
  const { [charId]: _old, ...rest } = load();
  memory = slot === undefined ? rest : { ...rest, [charId]: slot };
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify(memory));
  } catch {
  }
}

export const rememberNewAttack = (charId: number): void => setAttackMemory(charId, "new");
