import { Writer } from "./writer.js";
import { bagSlotsIn, decodeMyCharacter, decodeNpc, decodeQuickSlot, decodeStats, type QuickSlot, type Stats } from "./wire.js";
import type { Reader, Vec3 } from "./reader.js";
import type { Frame } from "./framing.js";

export const ItemMessage = {
  initCharacter: 31021,
  characterStats: 34022,
  hpMp: 34023,
  warp: 34003,
  inventory: 34006,
  storage: 34007,
  money: 34013,
  skillBook: 34015,
  processRequest: 34017,
  level: 34026,
  statPoint: 34027,
  quick: 34033,
  updateItem: 34034,
  useItem: 34035,
  mapItemOwner: 34043,
  moveMoney: 34045,
  error: 34050,
  selectTarget: 34065,
  npcAppears: 33503,
  npcStands: 33509,
  mapItemDrops: 33504,
  mapItemLies: 33506,
  objectGone: 33512,
  potionPause: 310010,
  dungeon: 48440,
} as const;

export const GOLD_ITEM_ID = 70000;

export const Container = { none: 0, bag: 1, equipment: 3, storage: 4, shop: 8, intensify: 9, ground: 10 } as const;

const ITEM_STRIDE = 64;

export interface Item {
  id: number;
  count: number;
  durability: number;
  intensify: number;
  quality: number;
  options: number[];
  text: string;
}

export interface ItemSlot {
  owner: number;
  container: number;
  slot: number;
  item: Item | null;
}

export const makeItem = (id: number, count = 1): Item => ({
  id,
  count,
  durability: 0,
  intensify: 0,
  quality: 0,
  options: [0, 0, 0, 0, 0],
  text: "",
});

function readItem(r: Reader, a: number): Item | null {
  const id = r.u32(a);
  return id === 0
    ? null
    : {
        id,
        count: r.u8(a + 5),
        durability: r.u16(a + 6),
        intensify: r.u8(a + 8),
        quality: r.u8(a + 9),
        options: r.list(a + 10, 5, 2, (t) => r.u16(t)),
        text: r.text(a + 44, 20),
      };
}

const readItemSlot = (r: Reader, a: number): ItemSlot => ({
  owner: r.u32(a),
  container: r.u32(a + 8),
  slot: r.u8(a + 12),
  item: readItem(r, a + 13),
});

export function writeItem(w: Writer, at: number, item: Item): void {
  w.u32(at, item.id).u8(at + 5, item.count).u16(at + 6, item.durability).u8(at + 8, item.intensify).u8(at + 9, item.quality);
  item.options.forEach((o, i) => w.u16(at + 10 + i * 2, o));
  if (item.text) w.text(at + 44, 20, item.text);
}

export function writeItemSlot(w: Writer, at: number, slot: ItemSlot): void {
  w.u32(at, slot.owner).u32(at + 8, slot.container).u8(at + 12, slot.slot);
  if (slot.item) writeItem(w, at + 13, slot.item);
}

export interface ItemCharacter {
  charId: number;
  serial: number;
  gender: number;
  stats: Stats & { tendency: number };
  skills: number[];
  quick: QuickSlot[];
  equipment: (Item | null)[];
}
export function decodeInitCharacter(r: Reader): ItemCharacter {
  const { charId, serial, appearance, stats, skills, quickBar } = decodeMyCharacter(r);
  return {
    charId,
    serial,
    gender: appearance.gender,
    stats: { ...stats, tendency: r.i32(151) },
    skills,
    quick: quickBar,
    equipment: r.list(493, 13, ITEM_STRIDE, (t) => readItem(r, t)),
  };
}

export const decodeCharacterStats = (r: Reader): Stats & { tendency: number } => ({
  ...decodeStats(r),
  tendency: r.i32(87),
});

export const decodeInventory = (r: Reader): { weight: number; items: (Item | null)[] } => ({
  weight: r.i32(20),
  items: r.list(24, bagSlotsIn(r), ITEM_STRIDE, (t) => readItem(r, t)),
});

export const decodeStorage = (r: Reader): { money: number; items: (Item | null)[] } => ({
  money: r.i64(16),
  items: r.list(24, 45, ITEM_STRIDE, (t) => readItem(r, t)),
});

export interface ItemUpdate {
  charId: number;
  op: number;
  error: number;
  from: ItemSlot;
  to: ItemSlot;
}
export const decodeItemUpdate = (r: Reader): ItemUpdate => ({
  charId: r.u32(8),
  op: r.u16(16),
  error: r.i16(18),
  from: readItemSlot(r, 20),
  to: readItemSlot(r, 97),
});

export function decodeMoney(r: Reader): { error: number; storage: boolean; total: number } {
  return { error: r.i32(16), storage: r.u32(24) === 4, total: r.i64(28) };
}

export interface MapItem {
  objectId: number;
  itemId: number;
  count: number;
  position: Vec3;
  ownerId: number;
  partyId: number;
}
export function decodeMapItem(r: Reader): MapItem {
  return {
    objectId: r.u32(16),
    itemId: r.u32(20),
    count: r.u32(24),
    position: r.position(44),
    ownerId: r.u32(60),
    partyId: r.u32(64),
  };
}

export const decodeUseItemResult = (r: Reader): { userId: number; code: number; error: number } => ({
  userId: r.u32(8),
  code: r.u32(16),
  error: r.i32(24),
});

const readJson = (r: Reader): unknown => {
  try {
    return JSON.parse(new TextDecoder().decode(r.frame.body.subarray(12)));
  } catch {
    return null;
  }
};

export interface PotionPause {
  t: "pause";
  hp: number;
  mp: number;
  hpLeft: number;
  mpLeft: number;
}
export function decodePotionPause(r: Reader): PotionPause | null {
  const json = readJson(r) as Partial<PotionPause> | null;
  return json?.t === "pause" && [json.hp, json.mp, json.hpLeft, json.mpLeft].every(Number.isFinite)
    ? (json as PotionPause)
    : null;
}

export function isPotionRefused(r: Reader): boolean {
  const json = (r.frame.body.byteLength < 200 ? readJson(r) : null) as { t?: unknown; op?: unknown } | null;
  return json?.t === "refused" && json.op === "potion";
}

export type QuickEntry = QuickSlot & { slot: number };
export function decodeQuick(r: Reader): { error: number; op: number; a: QuickEntry; b: QuickEntry } {
  const entry = (a: number): QuickEntry => ({ ...decodeQuickSlot(r.u32(a)), slot: (r.u32(a) >>> 24) & 63 });
  return { error: r.i32(20), op: r.u32(24), a: entry(28), b: entry(32) };
}

export const decodeSkillBook = (r: Reader): { error: number; skills: number[]; skillPoints: number } => ({
  error: r.u32(16),
  skills: r.list(24, 36, 2, (t) => r.u16(t)).filter((s) => s !== 0),
  skillPoints: r.u16(96),
});

export const decodeErrorCode = (r: Reader): { origin: number; code: number } => ({ origin: r.u32(16), code: r.i32(20) });

export const decodeObjectGone = (r: Reader): number => r.u32(16);

export const decodeNpcPlace = (r: Reader): { objectId: number; templateId: number; position: Vec3 } => {
  const { objectId, templateId, position } = decodeNpc(r, false);
  return { objectId, templateId, position };
};

export function encodeMoveItem(charId: number, from: ItemSlot, to: ItemSlot): Frame {
  const w = new Writer(174).header(charId).u16(16, 2);
  writeItemSlot(w, 20, from);
  writeItemSlot(w, 97, to);
  return { id: ItemMessage.updateItem, body: w.body };
}

export const encodeItemOp = (charId: number, op: number): Frame => ({
  id: ItemMessage.updateItem,
  body: new Writer(174).header(charId).u16(16, op).body,
});

export const MoneyMove = { drop: 1, storage: 4, pickUp: 10 } as const;

export const encodeMoveMoney = (charId: number, kind: number, amount: number): Frame => ({
  id: ItemMessage.moveMoney,
  body: new Writer(22).header(charId).u16(16, kind).u32(18, amount >>> 0).body,
});

export function encodeUseItem(charId: number, code: number, x: number, hp: number, mp: number, targetId = 0): Frame {
  const w = new Writer(705).header(charId).u32(16, code).u16(28, hp).u16(30, mp).f32(32, x);
  return {
    id: ItemMessage.useItem,
    body: w
      .u8(64, 1)
      .u32(65, targetId || charId)
      .u16(77, hp)
      .u16(79, mp).body,
  };
}

export const QuickOp = { swap: 0, assign: 1, remove: 2 } as const;

const packQuick = (e: QuickEntry): number =>
  (((e.type === "item" ? 1 : e.type === "skill" ? 2 : 0) << 30) | (e.slot << 24) | (e.id & 16777215)) >>> 0;

export function encodeQuick(charId: number, op: number, a: QuickEntry, b?: QuickEntry): Frame {
  return {
    id: ItemMessage.quick,
    body: new Writer(36)
      .header(charId)
      .u32(24, op)
      .u32(28, packQuick(a))
      .u32(32, b ? packQuick(b) : 0).body,
  };
}

export function encodeSkillBook(charId: number, skillId: number, level: number, extra = 0): Frame {
  return {
    id: ItemMessage.skillBook,
    body: new Writer(32).header(charId).u32(20, 1).u32(24, extra).u16(28, skillId).u16(30, level).body,
  };
}

export const encodeStatPoint = (charId: number, op: number, stat: number, count = 1): Frame => ({
  id: ItemMessage.statPoint,
  body: new Writer(34).header(charId).u32(16, op).u16(28, stat).u16(30, count).body,
});

export const ShopRequest = { repair: 3121, repairAll: 3122, buyBack: 3123 } as const;

function encodeShopRequest(charId: number, request: number, npcId: number, a = 0, b = 0): Frame {
  return {
    id: ItemMessage.processRequest,
    body: new Writer(96).header(charId).u32(20, request).u32(48, npcId).u32(88, a).u32(92, b).body,
  };
}

export const encodeRepair = (charId: number, npcId: number, a?: number, b?: number): Frame =>
  encodeShopRequest(charId, ShopRequest.repair, npcId, a, b);

export const encodeRepairAll = (charId: number, npcId: number): Frame =>
  encodeShopRequest(charId, ShopRequest.repairAll, npcId);

export const encodeBuyBack = (charId: number, npcId: number, a?: number, b?: number): Frame =>
  encodeShopRequest(charId, ShopRequest.buyBack, npcId, a, b);
