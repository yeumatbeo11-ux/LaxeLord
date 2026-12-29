const STORAGE_KEY = "laxelore.pickups";
const ENOUGH = 5;
const storage = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

let count: number | null = null;

function load(): number {
  try {
    const saved = Number(storage()?.getItem(STORAGE_KEY));
    return Number.isInteger(saved) && saved > 0 ? saved : 0;
  } catch {
    return 0;
  }
}

export const pickupHint = {
  get enough(): boolean {
    return (count ??= load()) >= ENOUGH;
  },
  done(): void {
    if (this.enough) return;
    count!++;
    try {
      storage()?.setItem(STORAGE_KEY, String(count));
    } catch {
    }
  },
  forget(): void {
    count = null;
  },
};
