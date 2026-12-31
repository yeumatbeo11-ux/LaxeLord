import type { Frame } from "@laxelore/protocol/framing.js";
import type { Item } from "@laxelore/protocol/item-codec.js";
import {
  TradeMessage,
  encodeTradeAccepted,
  encodeTradeClosed,
  encodeTradeError,
  encodeTradeItem,
  encodeTradeItemRemoved,
  encodeTradeLocked,
  encodeTradeMoney,
  encodeTradeStart,
} from "@laxelore/protocol/trade.js";
import type { TextCodec } from "@laxelore/protocol/text-codec.js";

export const startFrame = (partnerId: number): Frame => ({ id: TradeMessage.start, body: encodeTradeStart(partnerId) });
export const closedFrame = (code: number, who: number): Frame => ({ id: TradeMessage.closed, body: encodeTradeClosed(code, who) });
export const lockedFrame = (locked: boolean, who: number): Frame => ({ id: TradeMessage.locked, body: encodeTradeLocked(locked, who) });
export const acceptedFrame = (yes: boolean, who: number): Frame => ({ id: TradeMessage.accepted, body: encodeTradeAccepted(yes, who) });
export const itemFrame = (who: number, bagSlot: number, slot: number, item: Item, enc: TextCodec): Frame => ({
  id: TradeMessage.changed,
  body: encodeTradeItem(who, bagSlot, slot, item, enc),
});
export const goldFrame = (who: number, amount: number): Frame => ({ id: TradeMessage.changed, body: encodeTradeMoney(who, amount) });
export const itemRemovedFrame = (who: number, slot: number): Frame => ({ id: TradeMessage.itemRemoved, body: encodeTradeItemRemoved(who, slot) });
export const errorFrame = (code: number): Frame => ({ id: TradeMessage.error, body: encodeTradeError(code) });
