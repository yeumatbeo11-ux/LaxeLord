export const TAME_MESSAGE = 310100;

export const tameInbox: { waiting: unknown[]; receive: ((message: unknown) => void) | null } = {
  waiting: [],
  receive: null,
};

const listeners = new Set<() => void>();
let active = false;

export const taming = {
  get active(): boolean {
    return active;
  },
  on(listener: () => void): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};

export function setTaming(next: boolean): void {
  if (active === next) return;
  active = next;
  for (const listener of listeners) listener();
}
