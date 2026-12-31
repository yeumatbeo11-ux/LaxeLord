import { Writer } from "@laxelore/protocol/writer.js";
import { writeItem, writeItemSlot, type Item, type ItemSlot } from "@laxelore/protocol/item-codec.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { jsonFrame, type DerivedStats } from "../../core/wire.js";
import type { CharacterRow } from "../../core/session.js";

export const NpcMessage = {
  storage: 34007,
  money: 34013,
  skillBook: 34015,
  process: 34017,
  charUi: 34022,
  level: 34026,
  exp: 34028,
  questProgress: 34031,
  updateItem: 34034,
  moveMoney: 34045,
  selectTarget: 34065,
  /** Quests the client does not have in its own data, as JSON. */
  questList: 310001,
} as const;

export const Process = {
  complete: 800,
  accept: 801,
  abandon: 803,
  offer: 807,
  enterQuests: 1206,
  repair: 3121,
  repairAll: 3122,
  buyBack: 3123,
} as const;

export const ItemOp = { move: 2, stored: 3, boughtBack: 4, added: 6, sold: 17, repaired: 29 } as const;

export const HANDED_IN = 100;
export const NO_CHOICE = 0xffffffff;

const frame = (id: number, body: Uint8Array): Frame => ({ id, body });

const big = (w: Writer, a: number, v: number): Writer => w.u32(a, v >>> 0).u32(a + 4, Math.floor(v / 2 ** 32));

const empty = (): ItemSlot => ({ owner: 0, container: 0, slot: 0, item: null });

export function itemUpdate(charId: number, op: number, from: ItemSlot = empty(), to: ItemSlot = empty(), error = 0): Frame {
  const w = new Writer(174).header(charId).u16(16, op).u16(18, error & 0xffff);
  writeItemSlot(w, 20, from);
  writeItemSlot(w, 97, to);
  return frame(NpcMessage.updateItem, w.body);
}

export const money = (charId: number, total: number, container = 1, error = 0): Frame =>
  frame(NpcMessage.money, big(new Writer(84).header(charId).u32(16, error >>> 0).u32(24, container), 28, total).body);

export const exp = (charId: number, total: number): Frame =>
  frame(NpcMessage.exp, big(new Writer(36).header(charId), 16, total).u8(32, 1).body);

export const level = (objectId: number, lv: number, total = 0, statPoints = 0): Frame =>
  frame(NpcMessage.level, big(new Writer(35).header(objectId).u16(20, lv), 22, total).u16(30, statPoints).body);

export function skillBook(charId: number, skills: number[], points: number, error = 0): Frame {
  const w = new Writer(98).header(charId).u32(16, error >>> 0);
  skills.slice(0, 36).forEach((s, i) => w.u16(24 + i * 2, s));
  return frame(NpcMessage.skillBook, w.u16(96, points).body);
}

export function processEcho(charId: number, request: Uint8Array, result = 0): Frame {
  const out = new Uint8Array(92);
  out.set(request.subarray(0, 92));
  const view = new DataView(out.buffer);
  view.setUint32(0, 96, true);
  view.setUint32(4, charId, true);
  view.setInt32(12, result, true);
  return frame(NpcMessage.process, out);
}

export const handedIn = (charId: number, questId: number): Frame =>
  frame(NpcMessage.process, new Writer(96).header(charId).u32(20, Process.complete).u32(88, questId).u32(92, HANDED_IN).body);

export interface QuestBlock {
  what: number;
  targets: [number, number, number];
  remaining: [number, number, number];
  text: number;
  npc: number;
}

export function questBlock(b: QuestBlock): Uint8Array {
  const w = new Writer(40).u32(4, b.what);
  for (let i = 0; i < 3; i++) w.u32(8 + i * 8, b.targets[i]!).u32(12 + i * 8, b.remaining[i]! >>> 0);
  return w.u32(32, b.text).u32(36, b.npc).body;
}

export const questProgress = (charId: number, questId: number, block: QuestBlock): Frame =>
  frame(NpcMessage.questProgress, new Writer(56).header(charId).u32(16, questId).bytes(20, questBlock(block)).body);

/** As the client's `ClassQuestJson` has it. */
export interface ListedQuest {
  id: number;
  class: number;
  level: number;
  title: string;
  goal: string;
  start: number;
  end: number;
  exp: number;
  money: number;
  items: [number, number][];
  pick: number[];
  do: "kill" | "collect";
  need: [number, number][];
  give: [number, number][];
  offer: string;
  progress: string;
  notyet: string;
  complete: string;
}

export const questList = (charId: number, quests: ListedQuest[]): Frame => jsonFrame(NpcMessage.questList, charId, { quests });

export function storage(charId: number, total: number, items: (Item | null)[]): Frame {
  const w = big(new Writer(2904).header(charId), 16, total);
  items.slice(0, 45).forEach((item, i) => item && writeItem(w, 24 + i * 64, item));
  return frame(NpcMessage.storage, w.body);
}

export interface CharUiView {
  c: CharacterRow;
  derived: DerivedStats;
  weight: number;
  hp: number;
  mp: number;
}

export function charUi({ c, derived: x, weight, hp, mp }: CharUiView): Frame {
  const a = 16;
  const d = 95;
  const w = new Writer(197).header(c.id).u8(a + 1, c.classId).u16(a + 2, c.level);
  big(w, a + 4, c.exp);
  big(w, a + 12, c.money);
  [c.strength, c.condition, c.agility, c.intelligence, c.wisdom].forEach((s, i) => w.u16(a + 20 + i * 2, s));
  w.u16(a + 30, hp).u16(a + 32, mp).u16(a + 34, c.statPoints).u16(a + 37, c.skillPoints);
  w.u8(a + 39, c.gender).u8(a + 40, 1).u8(a + 41, c.face).u8(a + 42, c.faceVariant).u8(a + 43, c.hairStyle).u8(a + 44, c.hairColor);
  w.u32(a + 67, weight).u32(87, c.tendency >>> 0);
  c.bonus.slice(0, 5).forEach((s, i) => w.u16(179 + i * 2, s & 0xffff));
  w.u16(d, x.maxWeight).u16(d + 4, x.meleeAttack[0]).u16(d + 6, x.meleeAttack[1]);
  w.u16(d + 10, x.rangedAttack[0]).u16(d + 12, x.rangedAttack[1]);
  w.u16(d + 16, x.magicAttack[0]).u16(d + 18, x.magicAttack[1]);
  w.u16(d + 20, x.defense).u16(d + 30, x.magicDefense);
  w.u16(d + 32, x.moveSpeed).u16(d + 34, x.attackSpeed).u16(d + 36, x.maxHp).u16(d + 38, x.maxMp);
  w.u16(d + 75, x.weaponRange);
  return frame(NpcMessage.charUi, w.body);
}
