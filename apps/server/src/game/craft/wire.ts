import type { Frame } from "@laxelore/protocol/framing.js";
import { Writer } from "@laxelore/protocol/writer.js";
import { Container, type ItemSlot } from "@laxelore/protocol/item-codec.js";
import { jsonFrame, patternBits } from "../../core/wire.js";
import { REACH } from "../npc/service.js";
import { CELL } from "../world/objects.js";
import { ODDS } from "./data.js";

/** All as in the client's panels/social/craft/protocol.ts. */
export const CraftMessage = { enhance: 34063, craft: 34067, learn: 34068, collect: 304307, collected: 304308, castCancel: 304309, odds: 310009 } as const;
export const CraftMode = { combine: 0, many: 1, one: 2, apart: 3, split: 4 } as const;
export const CraftError = {
  npc: 23,
  heavy: 135,
  data: 150,
  fee: 151,
  materials: 152,
  bagFull: 153,
  notEquipment: 154,
  skill: 155,
  notLearned: 156,
  crafted: 161,
  notPossible: 162,
} as const;
/** For enhancing, which is answered with item updates: the codes of the client's panels/social/card/errors.ts. */
export const EnhanceError = { notInBag: 101, cannot: 103, stone: 140, nothing: 141, highest: 143, broken: 144, fee: 145, materials: 146 } as const;
/** Item update operations: what the client's log calls them. */
export const CraftOp = { moved: 3, changed: 6, crafted: 12, collected: 14, made: 15, enhanced: 34 } as const;
/** What 34063 asks for: enhance what lies on the anvil. The client has 2 for worn pieces, which it sends only when the odds offer it. */
export const ENHANCE_LAID = 1;
/** The two places a piece and its stone are laid on. */
export const ANVIL = Container.intensify;
export const onAnvil = (owner: number, slot: number, item: ItemSlot["item"] = null): ItemSlot => ({ owner, container: ANVIL, slot, item });
/** What 304309 stops: gathering. The client has 5 for items in use. */
export const CANCEL_GATHER = 4;

export const learnReply = (charId: number, learnId: number, bits: number[], error = 0): Frame => ({
  id: CraftMessage.learn,
  body: new Writer(67).header(charId).u32(24, error).u32(28, learnId).bytes(32, patternBits(bits)).body,
});

/** `products` is read after taking apart only. `remaining` stays 0: making many in a row has no server part. */
export function craftReply(charId: number, mode: number, id: number, products: [number, number][] = [], error = 0): Frame {
  const w = new Writer(97).header(charId).u32(16, error).u32(20, mode).u32(28, id);
  products.forEach(([itemId, count], i) => w.u32(33 + i * 8, itemId).u32(37 + i * 8, count));
  return { id: CraftMessage.craft, body: w.body };
}

export const collectReply = (charId: number, objectId: number, error = 0): Frame => ({
  id: CraftMessage.collect,
  body: new Writer(28).header(charId).u32(16, error).u32(24, objectId).body,
});

export const collectedFrame = (charId: number, success: boolean): Frame => ({
  id: CraftMessage.collected,
  body: new Writer(17).header(charId).u8(16, success ? 1 : 0).body,
});

/** The chances to show, and what is done near an NPC only: learning, as the original server had it. */
export const oddsFrame = (): Frame =>
  jsonFrame(CraftMessage.odds, 0, {
    t: "odds",
    fail: 0,
    low: 0,
    high: ODDS.excellent,
    grades: ODDS.grades,
    at: { recipes: true, tiles: REACH / CELL },
  });
