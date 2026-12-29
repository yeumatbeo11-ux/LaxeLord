let staff = new Set<string>();
let staffLower = new Set<string>();
let version = 0;
const listeners = new Set<() => void>();

export const GM_TAG = "[GM]";

export const isStaff = (name: string): boolean => staff.size > 0 && (staff.has(name) || staffLower.has(name.toLowerCase()));

export const staffVersion = (): number => version;

export function setStaff(names: string[]): void {
  if (names.length === staff.size && names.every((n) => staff.has(n))) return;
  staff = new Set(names);
  staffLower = new Set(names.map((n) => n.toLowerCase()));
  version++;
  for (const listener of [...listeners]) listener();
}

export function onStaff(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
