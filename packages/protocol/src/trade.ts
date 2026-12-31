import { writeItem, type Item } from "./item-codec.js";
import type { Reader } from "./reader.js";
import type { TextCodec } from "./text-codec.js";
import { Writer } from "./writer.js";

/** These have no header: their fields begin at 4. Asking for a trade is a handshake (party.ts). */
export const TradeMessage = {
  error: 9201,
  start: 305004,
  cancel: 305006,
  closed: 305007,
  lock: 305008,
  locked: 305009,
  accept: 305010,
  accepted: 305011,
  change: 305012,
  changed: 305013,
  itemRemoved: 305014,
  moneyRemoved: 305015,
} as const;

/** The subtype of PartyMessage.request with which the one who asked begins after a yes. */
export const TRADE_START = 3100;
export const TRADE_SLOTS = 15;

export const TradeResult = {
  completed: 0,
  cancelled: 4,
  partnerSpace: 5,
  noItem: 6,
  notEnoughMoney: 7,
  notAccepting: 8,
  tooFar: 14,
  tooHeavy: 15,
  quantity: 19,
  slot: 20,
  moved: 21,
  invalid: 22,
  cancelledBy: 24,
  failed: 100,
} as const;

const Kind = { item: 1, money: 2 } as const;
const Lock = { on: 9, off: 10 } as const;
const Accept = { yes: 11, no: 12 } as const;

/** What a client puts in: a count of 0 takes the item in that trade slot back. */
export type TradeChange = { kind: "item"; bagSlot: number; slot: number; count: number } | { kind: "money"; amount: number };

export function decodeTradeChange(r: Reader): TradeChange | null {
  const kind = r.u32(4);
  if (kind === Kind.item) return { kind: "item", bagSlot: r.u16(8), slot: r.u8(10), count: r.u32(13) };
  return kind === Kind.money ? { kind: "money", amount: r.u32(13) } : null;
}

const oneOf = (value: number, yes: number, no: number): boolean | null => (value === yes ? true : value === no ? false : null);
export const decodeTradeLock = (r: Reader): boolean | null => oneOf(r.u8(4), Lock.on, Lock.off);
export const decodeTradeAccept = (r: Reader): boolean | null => oneOf(r.u8(4), Accept.yes, Accept.no);

export const encodeTradeStart = (partnerId: number): Uint8Array => new Writer(9).u8(4, 1).u32(5, partnerId).body;

const byWhom = (code: number, who: number): Uint8Array => new Writer(10).u16(4, code).u32(6, who).body;
export const encodeTradeClosed = byWhom;
export const encodeTradeLocked = (locked: boolean, who: number): Uint8Array => byWhom(locked ? Lock.on : Lock.off, who);
export const encodeTradeAccepted = (yes: boolean, who: number): Uint8Array => byWhom(yes ? Accept.yes : Accept.no, who);

export function encodeTradeItem(who: number, bagSlot: number, slot: number, item: Item, encoding?: TextCodec): Uint8Array {
  const w = new Writer(79, encoding).u16(4, bagSlot).u8(6, slot).u32(7, Kind.item).u32(11, who);
  writeItem(w, 15, item);
  return w.body;
}

export const encodeTradeMoney = (who: number, amount: number): Uint8Array => new Writer(79).u32(7, Kind.money).u32(11, who).u32(15, amount).body;

export const encodeTradeItemRemoved = (who: number, slot: number): Uint8Array => new Writer(11).u8(6, slot).u32(7, who).body;

export const encodeTradeError = (code: number): Uint8Array => new Writer(6).u16(4, code).body;
