import { Writer } from "@laxelore/protocol/writer.js";
import { ItemMessage, writeItemSlot, type ItemSlot } from "@laxelore/protocol/item-codec.js";
import type { Frame } from "@laxelore/protocol/framing.js";

export const ItemOp = { move: 2, moved: 3, count: 6, picked: 9 } as const;
/** The ops that put a weapon set in hand; the op is the set. Both ways, and the slots stay empty. */
export const WEAPON_SETS: readonly number[] = [0, 1];
export const MoneyKind = { drop: 1, pickUp: 10 } as const;
export const GROUND = 10;

export const EMPTY_SLOT: ItemSlot = { owner: 0, container: 0, slot: 0, item: null };

export function itemUpdate(charId: number, op: number, error: number, from: ItemSlot, to: ItemSlot): Frame {
  const w = new Writer(174).header(charId).u16(16, op).u16(18, error & 0xffff);
  writeItemSlot(w, 20, from);
  writeItemSlot(w, 97, to);
  return { id: ItemMessage.updateItem, body: w.body };
}
