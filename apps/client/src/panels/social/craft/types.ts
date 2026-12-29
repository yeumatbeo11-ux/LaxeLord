import type { Frame } from "@laxelore/protocol/framing.js";
import type { Vec3 } from "@laxelore/protocol/reader.js";
import type { ItemTables } from "../card/item-tables.js";
import type { CharStats, Item, ItemInfo, ItemView } from "../card/types.js";

export interface Material {
  itemId: number;
  count: number;
}

export interface Recipe {
  id: number;
  productId: number;
  materials: Material[];
  fee: number;
  learnItems: Material[];
  bit: number;
}

export interface CraftSkillInfo {
  id: number;
  name: string;
  desc: string;
  icon: number;
  fee: number;
  learnItems: Material[];
  bit: number;
}

export interface GatherNode {
  templateId: number;
  name: string;
  level: number;
  castMs: number;
  productId: number;
  model: number;
}

export interface EnhanceStone {
  level: number;
  attribute: number;
  stoneId: number;
  extra: Material[];
}

export interface CraftOdds {
  craftFail: number;
  craftLow: number;
  craftHigh: number;
  craftGrades: number[];
  worn?: boolean;
  apart: [number, number];
  enhance: number[];
  dropFrom: number;
  bonusStep: [number, number];
}

export interface OwnCraft {
  fees: Record<number, number>;
  pieces: Record<number, number>;
  materials: Record<number, Record<number, number>>;
  closed: number[];
  luck: number;
  stone: { item: number; grades?: number[]; high: number } | null;
}

export interface CraftJson {
  recipes: [number, number, [number, number][], number, [number, number][], number][];
  skills: [number, string, string, number, number, number][];
  nodes: [number, string, number, number, number, number][];
  stones: [number, number, number, [number, number][]][];
  npcs: Record<string, string>;
  odds: CraftOdds;
}

export type Spot = { place: string; slot: number };

export interface Teachers {
  near(what: string): boolean;
  line(what: string): string;
  who(what: string): number;
  tied(what: string): boolean;
  readonly state: unknown;
}

export interface CraftStats extends CharStats {
  money: number;
}

export interface CraftItems extends ItemView {
  readonly charId: number;
  readonly tables: ItemTables;
  readonly stats: CraftStats | null;
  readonly bag: (Item | null)[];
  readonly equip: (Item | null)[];
  readonly intensify: (Item | null)[];
  readonly sorted: number;
  readonly teachers: Teachers;
  say(kind: "log" | "toast", text: string): void;
  now(): number;
  position(): Vec3 | null;
  info(item: Item | null | undefined): ItemInfo | undefined;
  nameOf(item: Item): string;
  iconOf(info: ItemInfo): number;
  countOf(itemId: number): number;
  moveTo(from: Spot, place: string): void;
  move(from: Spot, to: Spot, count?: number): void;
  near(objectId: number, position: Vec3, distance: number, most?: number): boolean;
  request(message: Frame): boolean;
}

export interface CraftAsks {
  open(name: string): void;
  close(name: string): void;
  ask(title: string, body: Node[], label: string, run: () => void): void;
  amount(
    name: string,
    most: number,
    label: string,
    run: (n: number) => void,
    start: number,
    note: (n: number) => string,
  ): void;
}

export interface CraftWindowDef {
  name: string;
  title: string;
  key: string;
  keyLabel: string;
  pageOf: string;
  make(asks: CraftAsks): { el: HTMLElement };
}

export interface ItemAction {
  label: string;
  run(): void;
}

export interface ItemsExtension {
  receive(message: Frame): void;
  interact(objectId: number): boolean;
  windows: CraftWindowDef[];
  actions(slot: number): ItemAction[];
  wornActions(slot: number): ItemAction[];
  overlay: HTMLElement;
  update(): void;
  tick(): void;
  cancel(): boolean;
}

export interface ItemsPanel {
  store: CraftItems;
  ui: { update(): void; open(name: string): void };
  extend(extension: ItemsExtension): void;
}

