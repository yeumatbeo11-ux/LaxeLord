import { TradeResult } from "@laxelore/protocol/trade.js";
import { ItemType } from "../items/data.js";

/** How near both have to be to begin, and to go on, in cells. */
export const ASK_CELLS = 10;
export const STAY_CELLS = 15;

/** Not the quest items (3), nor vouchers and what the item table has no real type for. */
export const TRADABLE: ReadonlySet<number> = new Set([ItemType.equipment, ItemType.usable]);

/** The client translates these: they are in its server-text.ts. */
export const REASON: Record<number, string> = {
  [TradeResult.partnerSpace]: "Trade: not enough space in the bag.",
  [TradeResult.noItem]: "Trade: there is no such item.",
  [TradeResult.notEnoughMoney]: "Trade: not enough money.",
  [TradeResult.notAccepting]: "Trade: a locked offer cannot be changed, and you can only accept when both offers are locked.",
  [TradeResult.tooHeavy]: "Trade: too heavy to carry.",
  [TradeResult.quantity]: "Trade: not that many.",
  [TradeResult.slot]: "Trade: that slot cannot be used.",
  [TradeResult.moved]: "Trade: that item was moved or is offered already.",
  [TradeResult.invalid]: "Trade: that is not possible.",
};
export const NOT_NOW = "You cannot do that now.";
