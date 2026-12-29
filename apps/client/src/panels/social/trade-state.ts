import type { SocialEvent, TradeItem } from "./decode.js";

export const TRADE_SLOTS = 15;

export interface TradeGood {
  item: TradeItem;
  bagSlot: number;
}

export interface TradeSide {
  goods: (TradeGood | null)[];
  money: number;
  locked: boolean;
  accepted: boolean;
}

export const emptySide = (): TradeSide => ({
  goods: Array.from({ length: 15 }, () => null),
  money: 0,
  locked: false,
  accepted: false,
});

export type TradeStep = "offer" | "waitLock" | "confirm" | "waitAccept";

type TradeEvent = Extract<
  SocialEvent,
  { t: "tradeError" | "tradeLock" | "tradeAccept" | "tradeItem" | "tradeItemRemoved" | "tradeMoney" }
>;

export class TradeState {
  partnerId: number;
  partnerName: string;
  myId: number;
  mine = emptySide();
  theirs = emptySide();
  changedAfterLock = false;
  #pending = new Map<number, number>();

  constructor(partnerId: number, partnerName: string, myId: number) {
    this.partnerId = partnerId;
    this.partnerName = partnerName;
    this.myId = myId;
  }

  get step(): TradeStep {
    return this.mine.locked
      ? this.theirs.locked
        ? this.mine.accepted
          ? "waitAccept"
          : "confirm"
        : "waitLock"
      : "offer";
  }

  offered(bagSlot: number): boolean {
    return this.mine.goods.some((good) => good?.bagSlot === bagSlot) || [...this.#pending.values()].includes(bagSlot);
  }

  place(bagSlot: number): number | null {
    if (this.mine.locked || this.offered(bagSlot)) return null;
    const slot = this.mine.goods.findIndex((good, index) => good === null && !this.#pending.has(index));
    if (slot < 0) return null;
    this.#pending.set(slot, bagSlot);
    return slot;
  }

  get full(): boolean {
    return this.mine.goods.every((good, index) => good !== null || this.#pending.has(index));
  }

  apply(event: TradeEvent): void {
    if (event.t === "tradeError") {
      this.#pending.clear();
      return;
    }
    const mine = event.who === this.myId;
    const side = mine ? this.mine : this.theirs;
    switch (event.t) {
      case "tradeLock":
        side.locked = event.locked;
        this.mine.accepted = this.theirs.accepted = false;
        if (mine && event.locked) this.changedAfterLock = false;
        return;
      case "tradeAccept":
        side.accepted = event.accepted;
        return;
      case "tradeItem":
        if (event.slot >= 15) return;
        side.goods[event.slot] = { item: event.item, bagSlot: event.bagSlot };
        if (mine) this.#pending.delete(event.slot);
        break;
      case "tradeItemRemoved":
        if (event.slot < 15) side.goods[event.slot] = null;
        break;
      case "tradeMoney":
        side.money = event.amount;
    }
    if (!mine && this.mine.locked) this.changedAfterLock = true;
    for (const each of [this.mine, this.theirs]) each.locked = each.accepted = false;
  }
}
