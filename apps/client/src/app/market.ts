import { ItemMessage } from "@laxelore/protocol/item-codec.js";
import { MARKET_TEXTS, marketText } from "../i18n/texts/market.js";

type MarketKey = keyof typeof MARKET_TEXTS;

const errorKey = (error: string): MarketKey => (`e_${error}` in MARKET_TEXTS ? (`e_${error}` as MarketKey) : "e_failed");

const PLACE_TEXTS: Record<string, MarketKey> = {
  outside: "placeOutside",
  npc: "placeNpc",
  route: "placeRoute",
  arrival: "placeArrival",
  bridge: "placeBridge",
  object: "placeObject",
  steps: "placeSteps",
  narrow: "placeNarrow",
  shop: "placeShop",
};

export interface MarketRules {
  hours: number;
  goods: number;
  wanted: number;
  level: number;
  maxPrice: number;
  name: number;
  spacing: number;
  range: number;
  stacks: number;
}

export interface PlaceVerdict {
  why: string;
  npc: number;
}

const placeText = ({ why }: PlaceVerdict, npcName: string, rules: MarketRules): string =>
  why
    ? marketText(PLACE_TEXTS[why] ?? "placeObject", { name: npcName || marketText("somebody"), n: rules.spacing })
    : marketText("goodPlace", { hours: rules.hours });

export const countedName = (count: number, name: string): string => (count > 1 ? marketText("several", { n: count, item: name }) : name);

interface GroundInfo {
  x: number;
  y: number;
  size: number;
  why: [why: string, npc: number][];
  tiles: string;
}

class MarketGround {
  tiles: Uint8Array;
  x: number;
  y: number;
  size: number;
  #reasons: PlaceVerdict[];

  constructor(info: GroundInfo, tiles: Uint8Array) {
    this.tiles = tiles;
    [this.x, this.y, this.size] = [info.x, info.y, info.size];
    this.#reasons = info.why.map(([why, npc]) => ({ why, npc }));
    if (tiles.length !== info.size * info.size) throw Error(`market ground: ${tiles.length} tiles for ${info.size} x ${info.size}`);
  }

  at(x: number, y: number): PlaceVerdict {
    const tx = Math.floor(x) - this.x;
    const ty = Math.floor(y) - this.y;
    return this.#reasons[tx >= 0 && ty >= 0 && tx < this.size && ty < this.size ? this.tiles[ty * this.size + tx]! : 1] ?? { why: "outside", npc: 0 };
  }
}

export type { MarketGround };

async function loadGround(info: GroundInfo): Promise<MarketGround> {
  const packed = Uint8Array.from(atob(info.tiles), (c) => c.charCodeAt(0));
  return new MarketGround(
    info,
    new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()),
  );
}

const MARKET_ID = 48101;
const HEADER = 12;

export interface Frame {
  id: number;
  body: Uint8Array;
}

function decode(frame: Frame): MarketMessage | null {
  if (frame.id !== 48101) return null;
  try {
    return JSON.parse(new TextDecoder().decode(frame.body.subarray(HEADER)));
  } catch {
    return null;
  }
}

function encode(charId: number, request: object): Frame {
  const json = new TextEncoder().encode(JSON.stringify(request));
  const body = new Uint8Array(HEADER + json.length);
  const view = new DataView(body.buffer);
  view.setUint32(0, body.length + 4, true);
  view.setUint32(4, charId, true);
  body.set(json, HEADER);
  return { id: MARKET_ID, body };
}

export interface MarketShop {
  id: number;
  x: number;
  y: number;
  name: string;
  [key: string]: unknown;
}

export interface Deal {
  who: string;
  item: number;
  intensify: number;
  count: number;
  price: number;
  sold: boolean;
}

export interface MyShop {
  open: boolean;
  name: string;
  x: number;
  y: number;
  seconds: number;
  goods: unknown[];
  wanted: unknown[];
  till: number;
  shelf: unknown[];
  deals: Deal[];
  unseen: number;
}

type MarketMessage =
  | { t: "market"; first?: boolean; rules: MarketRules; map: number; npc: [number, number]; ground?: GroundInfo; shops: MarketShop[] }
  | { t: "open"; shop: MarketShop }
  | { t: "gone"; id: number }
  | ({ t: "shop"; id: number } & Record<string, unknown>)
  | ({ t: "mine" } & MyShop)
  | { t: "index"; first?: boolean; last?: boolean; rows: unknown[] }
  | { t: "answer"; op: string; why?: string; npc?: number; error?: string };

const NO_SHOP: MyShop = { open: false, name: "", x: 0, y: 0, seconds: 0, goods: [], wanted: [], till: 0, shelf: [], deals: [], unseen: 0 };

export interface ItemInfo {
  id: number;
  type: number;
  durability: number;
  [key: string]: unknown;
}

export interface BagItem {
  id: number;
  count: number;
  durability: number;
  intensify: number;
  quality: number;
  options: unknown[];
  text: string;
}

export const isShopItem = (info: ItemInfo | undefined): boolean => info !== undefined && info.id >= 1e6 && (info.type === 1 || info.type === 2);

const ANSWER_WAIT_MS = 6e3;
const GOOD_PLACE: PlaceVerdict = { why: "", npc: 0 };
const DEFAULT_RULES: MarketRules = { hours: 48, goods: 20, wanted: 10, level: 5, maxPrice: 1e9, name: 30, spacing: 3, range: 6, stacks: 5 };
const KEEPER: [number, [number, number]] = [40006, [262, 253]];

export interface MarketItems {
  charId: number;
  bag: (BagItem | null)[];
  now(): number;
  position(): { x: number; y: number } | null;
  say(where: "toast" | "log", text: string): void;
  nameOf(item: BagItem): string;
  info(item: BagItem | null): ItemInfo | undefined;
  request(frame: Frame): void;
}

export type MarketEvent = { t: "shops" } | { t: "change" } | { t: "visit" } | { t: "leave" };

export class Market {
  items: MarketItems;
  ready = false;
  known = false;
  rules: MarketRules = DEFAULT_RULES;
  map = 0;
  ground: MarketGround | null = null;
  changes = 0;
  npcName: (npc: number) => string = () => "";
  mapId: () => number = () => this.map;
  npc: [number, number] = [0, 0];
  shops = new Map<number, MarketShop>();
  mine: MyShop = NO_SHOP;
  mineAt = 0;
  visited: ({ t: "shop"; id: number } & Record<string, unknown>) | null = null;
  rows: unknown[] = [];
  searchedAt: number | null = null;
  guide: { shop: MarketShop; x: number; y: number } | null = null;
  #rows: unknown[] = [];
  #charId = 0;
  #told = false;
  #here = false;
  #waiting: { op: string; until: number } | null = null;
  #viewing = 0;
  #listeners = new Set<(e: MarketEvent) => void>();

  constructor(items: MarketItems) {
    this.items = items;
  }

  on(listener: (e: MarketEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  receive(frame: Frame): void {
    if (frame.id === ItemMessage.initCharacter) {
      this.#newCharacter();
      return;
    }
    const message = decode(frame);
    if (!message) return;
    switch (message.t) {
      case "market":
        if (message.first) this.shops.clear();
        [this.ready, this.known, this.#here, this.rules, this.map, this.npc] = [true, true, true, message.rules, message.map, message.npc];
        if (message.ground) this.#loadGround(message.ground);
        for (const shop of message.shops) this.shops.set(shop.id, shop);
        this.#tell({ t: "shops" });
        break;
      case "open":
        this.shops.set(message.shop.id, message.shop);
        this.#tell({ t: "shops" });
        break;
      case "gone":
        this.shops.delete(message.id);
        if (this.guide?.shop.id === message.id) {
          this.guide = null;
          this.items.say("toast", marketText("soughtClosed"));
        }
        if (this.visited?.id === message.id) {
          this.items.say("toast", marketText("justClosed"));
          this.leave();
        }
        this.#tell({ t: "shops" });
        break;
      case "shop":
        if (this.visited?.id !== message.id && this.#viewing !== message.id) return;
        this.visited = message;
        if (this.#viewing === message.id) {
          this.#viewing = 0;
          this.#tell({ t: "visit" });
        }
        break;
      case "mine":
        this.known = true;
        this.#mine(message);
        break;
      case "index":
        this.#rows = message.first ? message.rows : [...this.#rows, ...message.rows];
        if (!message.last) return;
        [this.rows, this.#rows, this.searchedAt] = [this.#rows, [], this.items.now()];
        this.#answered("index");
        break;
      case "answer":
        this.#answered(message.op);
        if (message.op === "view") this.#viewing = 0;
        if (message.why) this.items.say("toast", this.placeText({ why: message.why, npc: message.npc ?? 0 }));
        else if (message.error) this.items.say("toast", marketText(errorKey(message.error), { ...this.rules }));
    }
    this.#tell({ t: "change" });
  }

  #loadGround(info: GroundInfo): void {
    loadGround(info).then(
      (ground) => {
        if (!this.#here) return;
        this.ground = ground;
        this.changes++;
        this.#tell({ t: "change" });
      },
      (error: unknown) => console.warn("market: no ground", error),
    );
  }

  #mine(mine: MyShop): void {
    const before = this.mine;
    const fresh = mine.deals.slice(mine.deals.length - mine.unseen);
    [this.mine, this.mineAt] = [mine, this.items.now()];
    if (!this.#told) {
      this.#told = true;
      if (fresh.length > 0) this.items.say("toast", marketText("dealsAway", { n: fresh.length }));
    } else if (mine.unseen > before.unseen) {
      for (const deal of fresh.slice(before.unseen)) this.items.say("toast", this.told(deal));
    }
    if (before.open && !mine.open) {
      this.items.say("log", mine.goods.length + mine.wanted.length > 0 ? marketText("closedSafe") : marketText("closedEmpty"));
    }
  }

  placeText(verdict: PlaceVerdict): string {
    return placeText(verdict, this.npcName(verdict.npc), this.rules);
  }

  told(deal: Deal): string {
    const who = deal.who || marketText("somebody");
    const name = this.items.nameOf({ id: deal.item, count: 1, durability: 0, intensify: deal.intensify, quality: 0, options: [], text: "" });
    return marketText(deal.sold ? "soldTo" : "boughtFrom", { name: who, item: countedName(deal.count, name), gold: deal.price * deal.count });
  }

  #newCharacter(): void {
    const { charId } = this.items;
    if (this.#charId !== charId) {
      this.#charId = charId;
      [this.mine, this.#told, this.ready, this.known, this.guide] = [NO_SHOP, false, false, false, null];
    }
    this.#forgetPlace();
  }

  #forgetPlace(): void {
    this.shops.clear();
    [this.#here, this.#waiting, this.#viewing, this.rows, this.searchedAt, this.ground] = [false, null, 0, [], null, null];
    if (this.visited) this.leave();
    this.#tell({ t: "shops" });
    this.#tell({ t: "change" });
  }

  reset(): void {
    this.#charId = 0;
    [this.mine, this.#told, this.ready, this.known, this.guide] = [NO_SHOP, false, false, false, null];
    this.#forgetPlace();
  }

  get keeper(): { mapId: number; x: number; y: number } | null {
    if (!this.known) return null;
    const [mapId, [x, y]] = this.ready ? [this.map, this.npc] : KEEPER;
    return { mapId, x: x + 0.5, y: y + 0.5 };
  }

  /** No message says that the character left the market's map. */
  get here(): boolean {
    return this.#here && this.mapId() === this.map;
  }

  get busy(): boolean {
    return this.#waiting !== null && this.items.now() < this.#waiting.until;
  }

  get secondsLeft(): number {
    return this.mine.open ? Math.max(0, this.mine.seconds - (this.items.now() - this.mineAt) / 1e3) : 0;
  }

  distance(at: { x: number; y: number }): number {
    const me = this.items.position();
    return me ? Math.hypot(at.x - me.x, at.y - me.y) : Infinity;
  }

  inReach(at: { x: number; y: number }): boolean {
    return this.distance(at) <= this.rules.range * 25;
  }

  verdict(at: { x: number; y: number }): PlaceVerdict | null {
    if (!this.here || !this.ground) return null;
    const tile = this.ground.at(at.x / 25, at.y / 25);
    if (tile.why) return tile;
    const spacing = this.rules.spacing * 25;
    for (const shop of this.shops.values()) if (Math.hypot(shop.x - at.x, shop.y - at.y) < spacing) return { why: "shop", npc: 0 };
    return GOOD_PLACE;
  }

  place(): PlaceVerdict | null {
    const at = this.items.position();
    return at && this.verdict(at);
  }

  offersFor(order: { item: number }): { slot: number; item: BagItem }[] {
    return this.items.bag.flatMap((item, slot) => {
      const info = this.items.info(item);
      return item && info && item.id === order.item && (info.type !== 1 || (item.quality !== 1 && item.durability >= info.durability))
        ? [{ slot, item }]
        : [];
    });
  }

  ask(request: { op: string } & Record<string, unknown>): boolean {
    if (this.busy) {
      this.items.say("toast", marketText("oneMoment"));
      return false;
    }
    this.#waiting = { op: request.op, until: this.items.now() + ANSWER_WAIT_MS };
    this.#send(request);
    this.#tell({ t: "change" });
    return true;
  }

  put(slot: number, count: number, price: number | null): boolean {
    const item = this.items.bag[slot];
    return !!item && this.ask({ op: "put", slot, item: item.id, count, price: price ?? 0, sale: price !== null });
  }

  buy(offer: { id: number; item: { id: number }; price: number }, count: number): boolean {
    return !!this.visited && this.ask({ op: "buy", shop: this.visited.id, id: offer.id, item: offer.item.id, count, price: offer.price });
  }

  sell(order: { id: number; item: number; price: number }, slot: number, count: number): boolean {
    return !!this.visited && this.ask({ op: "sell", shop: this.visited.id, id: order.id, slot, item: order.item, count, price: order.price });
  }

  visit(id: number): void {
    this.#viewing = id;
    this.#send({ op: "view", shop: id });
  }

  leave(): void {
    if (!this.visited) return;
    this.visited = null;
    if (this.#here) this.#send({ op: "unview" });
    this.#tell({ t: "leave" });
  }

  search(): void {
    if (!this.busy) this.ask({ op: "index" });
  }

  seen(): void {
    if (this.mine.unseen <= 0) return;
    this.mine = { ...this.mine, unseen: 0 };
    this.#send({ op: "seen" });
  }

  show(shop: MarketShop | null): void {
    this.guide = shop && { shop, x: shop.x, y: shop.y };
    if (shop) this.items.say("toast", marketText("followLight", { shop: shop.name }));
    this.#tell({ t: "shops" });
  }

  tick(): void {
    if (this.visited) {
      const shop = this.shops.get(this.visited.id);
      if (!shop || this.distance(shop) > this.rules.range * 25 * 1.3) this.leave();
    }
    if (this.guide && this.here && this.inReach(this.guide)) {
      this.guide = null;
      this.#tell({ t: "shops" });
    }
    if (this.#waiting && this.items.now() >= this.#waiting.until) {
      this.#waiting = null;
      this.#tell({ t: "change" });
    }
  }

  #answered(op: string): void {
    if (this.#waiting?.op === op || op === "") this.#waiting = null;
  }

  #send(request: object): void {
    this.items.request(encode(this.items.charId, request));
  }

  #tell(event: MarketEvent): void {
    if (event.t === "shops") this.changes++;
    for (const listener of [...this.#listeners]) listener(event);
  }
}
