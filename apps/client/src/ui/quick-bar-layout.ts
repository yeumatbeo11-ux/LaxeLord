const PAGES_WITHOUT_THIRD = 2;
const STORAGE_KEY = "laxelore.bar";
const storage = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

class QuickBarLayout {
  #page = 0;
  #standing = false;
  #rows = 1;
  #fits = 1;
  #third = false;
  #listeners = new Set<() => void>();

  constructor() {
    try {
      const [standing, rows] = (storage()?.getItem(STORAGE_KEY) ?? "").split(" ");
      this.#standing = standing === "standing";
      if (/^[123]$/.test(rows ?? "")) this.#rows = Number(rows);
    } catch {
    }
  }

  get standing(): boolean {
    return this.#standing;
  }
  get stands(): boolean {
    return this.#standing && this.#fits === 3;
  }
  get rows(): number {
    return this.#rows;
  }
  get visible(): number {
    return Math.min(this.#rows, this.#fits);
  }
  get page(): number {
    return this.visible > 1 ? 0 : this.#page;
  }
  get first(): number {
    return this.page * 10;
  }

  turn(by: number): void {
    const pages = this.#third || this.#page >= PAGES_WITHOUT_THIRD ? 3 : PAGES_WITHOUT_THIRD;
    this.show((this.#page + by + pages) % pages);
  }

  show(page: number): void {
    if (this.visible > 1 || page === this.#page || !Number.isInteger(page) || page < 0 || page >= 3) return;
    this.#page = page;
    this.#tell();
  }

  begin(): void {
    this.#page = 0;
    this.#tell();
  }

  rotate(): void {
    this.#standing = !this.#standing;
    this.#save();
  }

  setRows(n: number): void {
    if (n === this.#rows || !Number.isInteger(n) || n < 1 || n > 3) return;
    this.#rows = n;
    this.#page = 0;
    this.#save();
  }

  told(rows: number, third: boolean): void {
    this.#third = third;
    if (rows !== this.#fits) {
      this.#fits = rows;
      this.#tell();
    }
  }

  shown<T>(slots: T[]): T[] {
    return slots.slice(this.first, this.first + this.visible * 10);
  }

  onChange(listener: () => void): void {
    this.#listeners.add(listener);
  }

  #save(): void {
    try {
      storage()?.setItem(STORAGE_KEY, `${this.#standing ? "standing" : "lying"} ${this.#rows}`);
    } catch {
    }
    this.#tell();
  }

  #tell(): void {
    for (const listener of this.#listeners) listener();
  }
}

export type { QuickBarLayout };
export const quickBarLayout = new QuickBarLayout();
