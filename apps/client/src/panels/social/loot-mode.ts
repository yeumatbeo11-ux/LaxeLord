import { lootModeNotice, lootText } from "../../hud/loot/words.js";

export type ChestModeName = "dice" | "leader";

export interface ChestMode {
  mode: ChestModeName;
  locked?: boolean;
  by?: unknown;
}

export interface LootModeOwner {
  line(text: string): void;
  changed(): void;
  toast(text: string): void;
  send(payload: object): void;
}

export const lootMode = new (class {
  now: ChestMode | null = null;
  #owner: LootModeOwner | null = null;

  begin(owner: LootModeOwner): void {
    this.#owner = owner;
    this.now = null;
  }

  told(mode: ChestMode | null): void {
    const notice = mode && lootModeNotice(mode, this.now as ChestMode | undefined);
    this.now = mode;
    if (notice) this.#owner?.line(notice);
    this.#owner?.changed();
  }

  refused(why: string): void {
    if (why === "fight") this.#owner?.toast(lootText("modeLocked"));
  }

  choose(mode: ChestModeName): void {
    if (this.now && this.now.mode !== mode && !this.now.locked) this.#owner?.send({ op: "chestMode", mode });
  }
})();
