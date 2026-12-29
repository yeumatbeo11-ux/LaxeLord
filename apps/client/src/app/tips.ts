import { ItemMessage, QuickOp, ShopRequest } from "@laxelore/protocol/item-codec.js";

export const TIP_WINDOWS = ["character", "skills", "bag", "log", "map", "shop"] as const;

export interface TipStep {
  id: number;
  done?: string;
  command?: string;
  now?: string;
  n?: number;
  mouse?: boolean;
}

export const TIP_STEPS: TipStep[] = [
  { id: 100, done: "menu" },
  { id: 120, done: "talk" },
  { id: 160, done: "accept" },
  { id: 180, command: "character", done: "character" },
  { id: 200, done: "stat", now: "character" },
  { id: 220, command: "skills", done: "learn", now: "skills" },
  { id: 260, done: "handIn" },
  { id: 280, done: "use" },
  { id: 300, done: "toBar" },
  { id: 320, done: "fromBar" },
  { id: 360, done: "handIn" },
  { id: 380, command: "log", done: "log" },
  { id: 400, done: "attack", now: "select" },
  { id: 420, done: "loot" },
  { id: 460, done: "menu" },
  { id: 500, command: "map", done: "map" },
  { id: 520, done: "shop" },
  { id: 560, done: "party" },
  { id: 580, done: "party" },
  { id: 600 },
  { id: 620 },
  { id: 660 },
  { id: 700, mouse: true },
  { id: 720, n: 1, done: "learn" },
  { id: 730, n: 5, done: "stat" },
  { id: 760, done: "stat" },
  { id: 780, command: "bag", done: "bag" },
  { id: 800 },
  { id: 820, n: 25 },
  { id: 830, done: "emote" },
  { id: 880, done: "secondBar" },
  { id: 900, done: "repair" },
  { id: 920, now: "select" },
  { id: 930, command: "party", done: "party" },
  { id: 960 },
  { id: 970 },
];

export const TIP_SOUND = 17058;
export const TIP_SHOW_MS = 1e4;
export const TIP_QUIET_MS = 6e3;
export const TIP_AFTER_MS = 4e3;
export const TIP_SOUND_PARTS: { ogg: Record<number, [number, number]>; m4a: Record<number, [number, number]> } = {
  ogg: { [TIP_SOUND]: [0, 12209] },
  m4a: { [TIP_SOUND]: [0, 21004] },
};

export function tipFor(level: number, fraction: number, touch: boolean): TipStep | null {
  const at = level * 100 + Math.min(99, Math.floor(fraction * 100 + 1e-6));
  return at < 980 ? (TIP_STEPS.findLast((s) => s.id <= at && !(touch && s.mouse)) ?? null) : null;
}

const ACTION_OF: Record<number, string> = {
  [ItemMessage.skillBook]: "learn",
  [ItemMessage.statPoint]: "stat",
  [ItemMessage.useItem]: "use",
};

export function tipActionOf({ id, body }: { id: number; body: Uint8Array }): string | undefined {
  const u32 = (end: number): number | undefined =>
    body.byteLength < end ? undefined : new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(end - 4, true);
  if (id === ItemMessage.quick) return u32(24) === QuickOp.assign ? "toBar" : undefined;
  if (id !== ItemMessage.processRequest) return ACTION_OF[id];
  const request = u32(20);
  return request === ShopRequest.repair || request === ShopRequest.repairAll ? "repair" : undefined;
}

const TIPS_KEY = "laxe.tips";
const SEEN_KEY = "laxe.tips.";

export class TipMemory {
  store: Storage | null;
  #on: boolean;
  #character = "";
  #seen = new Set<number>();
  #listeners = new Set<() => void>();

  constructor(store: Storage | null) {
    this.store = store;
    this.#on = this.#read(TIPS_KEY) !== "off";
  }

  get on(): boolean {
    return this.#on;
  }
  set on(on: boolean) {
    this.#on = on;
    try {
      if (on) this.store?.removeItem(TIPS_KEY);
      else this.store?.setItem(TIPS_KEY, "off");
    } catch {
    }
    for (const listener of this.#listeners) listener();
  }

  onChange(listener: () => void): void {
    this.#listeners.add(listener);
  }

  character(name: string): void {
    if (name === this.#character) return;
    this.#character = name;
    this.#seen = new Set((this.#read(SEEN_KEY + name) ?? "").split(",").map(Number));
  }

  seen(id: number): boolean {
    return this.#seen.has(id);
  }

  see(id: number): void {
    this.#seen.delete(0);
    this.#seen.add(id);
    try {
      this.store?.setItem(SEEN_KEY + this.#character, [...this.#seen].join());
    } catch {
    }
  }

  #read(key: string): string | null {
    try {
      return this.store?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }
}
