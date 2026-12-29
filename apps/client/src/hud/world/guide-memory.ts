export const CHOSEN_DEFAULT = 0;
export const CHOSEN_OFF = -1;

interface Saved {
  chosen: number;
  newest: number;
}

export class GuideMemory {
  store: Storage | null;
  saved: Saved = { chosen: CHOSEN_DEFAULT, newest: 0 };
  name = "";
  last = 0;

  constructor(store: Storage | null) {
    this.store = store;
  }

  begin(name: string): void {
    if (name === this.name) return;
    this.name = name;
    this.last = 0;
    this.saved = { chosen: CHOSEN_DEFAULT, newest: 0 };
    try {
      const { chosen, newest } = JSON.parse(this.store?.getItem(this.key) ?? "{}") as Partial<Saved>;
      this.saved = { chosen: Number.isInteger(chosen) ? chosen! : CHOSEN_DEFAULT, newest: Number.isInteger(newest) ? newest! : 0 };
    } catch {
    }
  }

  accepted(questId: number): void {
    this.save({ chosen: this.saved.chosen === CHOSEN_OFF ? CHOSEN_DEFAULT : this.saved.chosen, newest: questId });
  }

  choose(questId: number): void {
    this.save({ ...this.saved, chosen: questId });
  }

  off(): void {
    this.save({ ...this.saved, chosen: CHOSEN_OFF });
  }

  among(active: number[]): number {
    const { chosen, newest } = this.saved;
    const id = chosen === CHOSEN_OFF ? 0 : active.includes(chosen) ? chosen : active.includes(newest) ? newest : (active.at(-1) ?? 0);
    if (id) this.last = id;
    return id;
  }

  get key(): string {
    return `laxe.guide.${this.name}`;
  }

  save(saved: Saved): void {
    this.saved = saved;
    try {
      this.store?.setItem(this.key, JSON.stringify(saved));
    } catch {
    }
  }
}
