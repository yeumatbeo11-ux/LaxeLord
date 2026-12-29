import type { Frame } from "@laxelore/protocol/framing.js";
import type { Reader, Vec3 } from "@laxelore/protocol/reader.js";
import { Writer } from "@laxelore/protocol/writer.js";
import type { Material } from "./types.js";

export const CraftMessage = {
  initCharacter: 31021,
  warp: 34003,
  updateItem: 34034,
  enhance: 34063,
  craft: 34067,
  learn: 34068,
  nodeAppears: 33505,
  nodeStands: 33510,
  npcAppears: 33503,
  npcStands: 33509,
  objectGone: 33512,
  collect: 304307,
  collected: 304308,
  castCancel: 304309,
  craftOdds: 310009,
} as const;

export const CraftMode = { combine: 0, many: 1, one: 2, apart: 3, split: 4 } as const;

export const CraftError = {
  none: 0,
  npc: 23,
  heavy: 135,
  data: 150,
  fee: 151,
  materials: 152,
  bagFull: 153,
  notEquipment: 154,
  skill: 155,
  notLearned: 156,
  failed: 158,
  needsScroll: 160,
  crafted: 161,
  notPossible: 162,
} as const;

export const ItemUpdateOp = { crafted: 12, enhanced: 34 } as const;

export const BITS_BYTES = 35;
export const CRAFT_BODY = 174;

export function bitsOf(bytes: Uint8Array): Set<number> {
  const bits = new Set<number>();
  bytes.forEach((byte, index) => {
    for (let bit = 0; bit < 8; bit++) if (byte & (1 << bit)) bits.add(index * 8 + bit);
  });
  return bits;
}

export const readInitBits = (r: Reader): Set<number> => bitsOf(r.bytes(1349, BITS_BYTES));

export const readLearn = (r: Reader): { charId: number; error: number; learnId: number; bits: Set<number> } => ({
  charId: r.u32(8),
  error: r.u32(24),
  learnId: r.u32(28),
  bits: bitsOf(r.bytes(32, BITS_BYTES)),
});

export interface CraftReply {
  charId: number;
  error: number;
  mode: number;
  remaining: number;
  id: number;
  products: Material[];
}

export const readCraft = (r: Reader): CraftReply => ({
  charId: r.u32(8),
  error: r.u32(16),
  mode: r.u32(20),
  remaining: r.u32(24),
  id: r.u32(28),
  products: r
    .list(33, 8, 8, (a) => ({ itemId: r.u32(a), count: r.u32(a + 4) }))
    .filter((product) => product.itemId !== 0),
});

export interface NodeSeen {
  objectId: number;
  templateId: number;
  position: Vec3;
}

export const readNode = (r: Reader): NodeSeen => ({
  objectId: r.u32(16),
  templateId: r.u32(20),
  position: r.position(28),
});

export const readCollect = (r: Reader): { charId: number; error: number; objectId: number } => ({
  charId: r.u32(8),
  error: r.u32(16),
  objectId: r.u32(24),
});

export const readCollected = (r: Reader): { charId: number; success: boolean } => ({
  charId: r.u32(8),
  success: r.u8(16) !== 0,
});

export interface CraftOddsUpdate {
  craftFail: number;
  craftLow: number;
  craftHigh: number;
  craftGrades: number[];
  worn: boolean;
}

export function parseOdds(reader: { frame: { body: Uint8Array } }): CraftOddsUpdate | null {
  try {
    const { t, fail, low, high, grades, at } = JSON.parse(new TextDecoder().decode(reader.frame.body.subarray(12)));
    return t === "odds" && [fail, low, high, ...grades].every(Number.isFinite)
      ? { craftFail: fail, craftLow: low, craftHigh: high, craftGrades: grades, worn: at?.worn === true }
      : null;
  } catch {
    return null;
  }
}

export const craftRequest = (charId: number, mode: number, id: number, count = 1, extra = 0): Frame => ({
  id: CraftMessage.craft,
  body: new Writer(CRAFT_BODY).header(charId).u32(4, 97).u32(20, mode).u32(24, count).u32(28, id).u8(32, extra).body,
});

export const learnRequest = (charId: number, learnId: number, teacher = 0): Frame => ({
  id: CraftMessage.learn,
  body: new Writer(CRAFT_BODY).header(charId).u32(4, 67).u32(20, teacher).u32(28, learnId).body,
});

export const collectRequest = (charId: number, objectId: number): Frame => ({
  id: CraftMessage.collect,
  body: new Writer(36).header(charId).u32(20, 2).u32(24, objectId).body,
});

export const cancelCastRequest = (charId: number): Frame => ({
  id: CraftMessage.castCancel,
  body: new Writer(24).header(charId).u32(16, 4).body,
});

export const enhanceOpenRequest = (charId: number): Frame => ({
  id: CraftMessage.enhance,
  body: new Writer(20).header(charId).u32(16, 1).body,
});

export const enhanceRequest = (charId: number, slot: number, itemId: number, stoneSlot: number, stoneId: number): Frame => ({
  id: CraftMessage.enhance,
  body: new Writer(36).header(charId).u32(16, 2).u32(20, slot).u32(24, itemId).u32(28, stoneSlot).u32(32, stoneId).body,
});
