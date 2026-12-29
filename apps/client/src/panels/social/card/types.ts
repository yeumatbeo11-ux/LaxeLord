import type { ItemTables } from "./item-tables.js";

export interface Item {
  id: number;
  count: number;
  durability: number;
  intensify: number;
  quality: number;
  options: number[];
  text: string;
}

export interface Effect {
  id: number;
  p0: number;
  p1: number;
  p2: number;
  durationMs: number;
}

export interface ItemNeeds {
  classMask: number;
  level: number;
  stats: number[];
}

export interface ItemInfo {
  id: number;
  name: string;
  readonly desc: string;
  iconMan: number;
  iconWoman: number;
  grade: number;
  type: number;
  kind: number;
  maxStack: number;
  durability: number;
  price: number;
  readonly cooldownMs: number;
  attackMs: number;
  weight: number;
  needs: ItemNeeds;
  effects: Effect[];
  setId: number;
  castMs: number;
  dropModel: number;
}

export interface SkillLevel {
  code: number;
  level: number;
  cooldownMs: number;
  hp: number;
  mp: number;
  points: number;
  charLevel: number;
  before: number[];
  jobMask: number;
  effects: Effect[];
}

export interface SkillInfo {
  baseId: number;
  name: string;
  desc: string;
  icon: number;
  passive: boolean;
  gauge: boolean;
  levels: SkillLevel[];
}

export interface NpcInfo {
  templateId: number;
  name: string;
  title: string;
  storage: boolean;
  shopId: number;
  tendency: number;
}

export interface ItemOption {
  name: string;
  value: number;
}

export interface ItemSet {
  name: string;
  pieces: number[];
  effects: Effect[];
}

export interface MadeSet {
  from: number;
  to: number;
  rows: number[][];
  attack: number;
  points: number;
  crit: number;
}

export interface MadeSets {
  mp: number[];
  sets: MadeSet[];
}

export interface Icon {
  url: string;
  x: number;
  y: number;
  size: number;
  sheetWidth: number;
  sheetHeight: number;
}

export interface CharStats {
  classId: number;
  level: number;
  strength: number;
  condition: number;
  agility: number;
  intelligence: number;
  wisdom: number;
  skillPoints: number;
}

export type SkillProblem = "maxLevel" | "class" | "level" | "before" | "points" | "bookFull";

export type EffectRow = [number, number?, number?, number?, number?];
export type ItemRow = [
  number,
  string,
  string,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number[],
  EffectRow[],
  number,
  number,
  unknown?,
  unknown?,
  number?,
];
export interface ItemsJson {
  effects: Record<number, string>;
  sheets: [string, number, number][];
  items: ItemRow[];
  options: [number, string, number][];
  sets: [number, string, number[], EffectRow[]][];
  shops: Record<string, unknown>;
  npcs: [number, string, string, number, number, number][];
}
export type SkillLevelRow = [number, number, number, number, number, number, number[], number, EffectRow[]];
export interface SkillsJson {
  layout: Record<number, Record<number, number[][]>>;
  skills: [number, string, string, number, number, SkillLevelRow[]][];
}

export interface ItemView {
  tables: ItemTables;
  stats: CharStats | null;
  equip: (Item | null)[];
  weaponSet: number;
  skills: number[];
  info(item: Item | null): ItemInfo | undefined;
  nameOf(item: Item): string;
  iconOf(info: ItemInfo): number;
  cooldownFraction(itemId: number): number;
  sharedPauseMs(info: ItemInfo): number;
}

export type Thing =
  | { t: "attack" }
  | { t: "about"; what: string }
  | { t: "spot"; spot: { place: string; slot: number } }
  | { t: "goods"; index: number }
  | { t: "sold"; index: number }
  | { t: "item"; id: number }
  | { t: "given"; item: unknown }
  | { t: "skill"; skill: SkillInfo };
