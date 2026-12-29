import type { Frame } from "@laxelore/protocol/framing.js";
import { lootMode } from "../panels/social/loot-mode.js";
import type { LootHost } from "../hud/loot/panel.js";

const LOOT_FRAME = 48450;
const JSON_AT = 12;
const MAX_NAMES = 16;
const MAX_LOTS = 12;
const MAX_ROLLS = 200;

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v == "object" && !!v && !Array.isArray(v);
const obj = (v: unknown): Json => (isObject(v) ? v : {});
const num = (v: unknown, fallback = 0): number => (typeof v == "number" && Number.isFinite(v) ? v : fallback);
const str = (v: unknown): string => (typeof v == "string" ? v.slice(0, 60) : "");
const list = <T>(v: unknown, map: (o: Json) => T | null | false | undefined | ""): T[] =>
  Array.isArray(v) ? (v.filter(isObject).map(map).filter((x) => x !== null) as T[]) : [];

const PICKS = ["need", "greed", "pass"] as const;
const ENDS = ["dice", "leader", "nobody", "taken"] as const;

export type LootPick = (typeof PICKS)[number];
export type LootEndBy = (typeof ENDS)[number];
export type LootModeName = "leader" | "dice";

const pick = (v: unknown): LootPick | null => (PICKS.includes(v as LootPick) ? (v as LootPick) : null);
const modeOf = (v: unknown): LootModeName => (v === "leader" ? "leader" : "dice");
const origin = (o: Json): { monster: number; chest: string } => ({ monster: num(o.monster), chest: str(o.boss) });

export interface LootName {
  objectId: number;
  name: string;
  classId: number;
}

function nameOf(o: Json): LootName | null {
  const name = str(o.name);
  return name ? { objectId: num(o.objectId), name, classId: num(o.classId) } : null;
}

export interface LootItem {
  id: number;
  count: number;
  quality: number;
}

function itemOf(v: unknown): LootItem | null {
  const o = obj(v);
  const id = num(o.id);
  return id ? { id, count: Math.max(1, num(o.count, 1)), quality: num(o.quality) } : null;
}

export interface ChestMode {
  mode: LootModeName;
  by: string;
  locked: boolean;
}

const chestModeOf = (o: Json): ChestMode => ({ mode: modeOf(o.mode), by: str(o.by), locked: o.locked === true });

export interface LootLot {
  monster: number;
  chest: string;
  id: number;
  item: LootItem;
  mode: LootModeName;
  left: number;
  picked: LootPick | null;
  can: ("need" | "greed")[];
  names: (LootName & { fits: boolean; inside: boolean })[];
}

function lotOf(o: Json, now: number): LootLot | null {
  const id = num(o.id);
  const item = itemOf(o.item);
  return id && item
    ? {
        ...origin(o),
        id,
        item,
        mode: modeOf(o.mode),
        left: Math.max(0, num(o.endsAt) - now),
        picked: pick(o.picked),
        can: Array.isArray(o.can)
          ? o.can.map(pick).filter((p): p is "need" | "greed" => p === "need" || p === "greed")
          : [],
        names: list(o.names, (n) => {
          const name = nameOf(n);
          return name && { ...name, fits: n.fits === true, inside: n.inside !== false };
        }).slice(0, MAX_NAMES),
      }
    : null;
}

export interface LootRoll extends LootName {
  pick: LootPick;
  value: number;
}

export interface LootEnd {
  monster: number;
  chest: string;
  id: number;
  item: LootItem;
  by: LootEndBy;
  winner: LootName | null;
  full: boolean;
  rolls: LootRoll[];
}

export type LootMessage =
  | { t: "hello"; chestMode: ChestMode | null; lots: LootLot[] }
  | { t: "lot"; lot: LootLot }
  | { t: "chestMode"; chestMode: ChestMode }
  | { t: "refused"; op: string; why: string }
  | { t: "lotEnd"; end: LootEnd };

function decodeLoot({ id, body }: Frame): LootMessage | null {
  if (id !== 48450 || body.byteLength <= JSON_AT) return null;
  let o: Json;
  try {
    o = obj(JSON.parse(new TextDecoder().decode(body.subarray(JSON_AT))));
  } catch {
    return null;
  }
  const now = num(o.now);
  switch (o.t) {
    case "hello":
      return {
        t: "hello",
        chestMode: isObject(o.chestMode) ? chestModeOf(o.chestMode) : null,
        lots: list(o.lots, (l) => lotOf(l, now)).slice(0, MAX_LOTS),
      };
    case "lot": {
      const lot = lotOf(o, now);
      return lot && { t: "lot", lot };
    }
    case "chestMode":
      return { t: "chestMode", chestMode: chestModeOf(o) };
    case "refused":
      return { t: "refused", op: str(o.op), why: str(o.why) };
    case "lotEnd": {
      const item = itemOf(o.item);
      return !item || !ENDS.includes(o.by as LootEndBy)
        ? null
        : {
            t: "lotEnd",
            end: {
              ...origin(o),
              id: num(o.id),
              item,
              by: o.by as LootEndBy,
              winner: nameOf(obj(o.winner)),
              full: o.full === true,
              rolls: list(o.rolls, (r) => {
                const name = nameOf(r);
                const p = pick(r.pick);
                return name && p && { ...name, pick: p, value: p === "pass" ? 0 : num(r.value) };
              }).slice(0, MAX_ROLLS),
            },
          };
    }
    default:
      return null;
  }
}

export type LootSend = Record<string, unknown>;

function encodeLoot(message: LootSend): Frame {
  const json = new TextEncoder().encode(JSON.stringify(message));
  const body = new Uint8Array(JSON_AT + json.length);
  new DataView(body.buffer).setUint32(0, body.byteLength + 4, true);
  body.set(json, JSON_AT);
  return { id: LOOT_FRAME, body };
}

export interface LootOwner extends Omit<LootHost, "line"> {
  send(frame: Frame): void;
  line(text: string, links?: Parameters<LootHost["line"]>[1]): void;
  changed(): void;
}

interface LootPanel {
  readonly lots: { readonly asks: boolean };
  show(on: boolean): void;
  clear(): void;
  receive(message: LootMessage, now: number): void;
  frame(now: number, hp: number): void;
}

export class Loot {
  o: LootOwner;
  #root: HTMLElement | null = null;
  #panel: LootPanel | null = null;
  #loading = false;
  #shown = false;
  #waiting: [LootMessage, number][] = [];

  constructor(o: LootOwner) {
    this.o = o;
  }

  mount(root: HTMLElement): void {
    this.#root = root;
  }

  get asks(): boolean {
    return this.#panel?.lots.asks ?? false;
  }

  begin(): void {
    this.#waiting = [];
    this.#shown = false;
    this.#panel?.clear();
    lootMode.begin({
      send: (m: LootSend) => {
        this.#send(m);
      },
      line: (text: string) => {
        this.o.line(text);
      },
      toast: (text: string) => {
        this.o.toast(text);
      },
      changed: () => {
        this.o.changed();
      },
    });
  }

  receive(frame: Frame): void {
    const m = decodeLoot(frame);
    const now = performance.now();
    if (!m) return;
    if (m.t === "hello" || m.t === "chestMode") lootMode.told(m.chestMode);
    if (m.t === "refused") {
      if (m.op === "chestMode") lootMode.refused(m.why);
    } else if (m.t !== "chestMode" && (m.t !== "hello" || m.lots.length || this.#panel)) {
      if (this.#panel) this.#panel.receive(m, now);
      else {
        this.#waiting.push([m, now]);
        this.#load();
      }
    }
  }

  show(on: boolean): void {
    if (on && !this.#shown) this.#send({ op: "hello", v: 1 });
    this.#shown = on;
    this.#panel?.show(on);
  }

  frame(now: number, hp = 0): void {
    this.#panel?.frame(now, hp);
  }

  #send(message: LootSend): void {
    this.o.send(encodeLoot(message));
  }

  #load(): void {
    if (this.#loading || !this.#root) return;
    this.#loading = true;
    const root = this.#root;
    import("../hud/loot/panel.js")
      .then(({ Panel }) => {
        this.#panel = new Panel(root, this.o, (m: LootSend) => {
          this.#send(m);
        }) as unknown as LootPanel;
        this.#panel.show(this.#shown);
        for (const [m, at] of this.#waiting.splice(0)) this.#panel.receive(m, at);
      })
      .catch((error: unknown) => {
        this.#loading = false;
        console.warn("no window for the pieces of a boss", error);
      });
  }
}
