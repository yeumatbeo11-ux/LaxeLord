import type { Frame } from "@laxelore/protocol/framing.js";
import type { Item } from "@laxelore/protocol/item-codec.js";
import { jsonFrame } from "../../core/wire.js";
import type { GroundInfo, RULES } from "./data.js";

/** JSON both ways, as the client's app/market.ts reads and writes it. */
export const MARKET = 48101;

/** Places in world units. */
export interface Stall {
  /** The character id of its owner. */
  id: number;
  name: string;
  owner: string;
  x: number;
  y: number;
  facing: number;
  classId: number;
  /** Sex, face, hair and its colour. */
  look: number[];
  equip: number[];
  weaponSet: number;
}

export interface Good {
  id: number;
  item: Item;
  sale: boolean;
  price: number;
}

export interface Wanted {
  id: number;
  item: number;
  asked: number;
  left: number;
  price: number;
}

export interface Deal {
  who: string;
  item: number;
  intensify: number;
  count: number;
  price: number;
  sold: boolean;
  at: number;
}

export type ListingRow = [shop: number, wanted: number, line: number, item: number, count: number, price: number, intensify: number, quality: number];

export type MarketNews =
  | { t: "market"; first: boolean; rules: typeof RULES; map: number; npc: [number, number]; ground?: GroundInfo; shops: Stall[] }
  | { t: "open"; shop: Stall }
  | { t: "gone"; id: number }
  | { t: "shop"; id: number; name: string; owner: string; x: number; y: number; goods: Good[]; wanted: Wanted[] }
  | {
      t: "mine";
      open: boolean;
      name: string;
      x: number;
      y: number;
      seconds: number;
      goods: Good[];
      wanted: Wanted[];
      till: number;
      shelf: Item[];
      deals: Deal[];
      unseen: number;
    }
  | { t: "index"; first: boolean; last: boolean; rows: ListingRow[] }
  | { t: "answer"; op: string; why?: string; npc?: number; error?: string };

export const marketFrame = (news: MarketNews): Frame => jsonFrame(MARKET, 0, news);
