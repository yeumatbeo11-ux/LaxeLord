import { eq, gt } from "drizzle-orm";
import type { Frame } from "@laxelore/protocol/framing.js";
import { loadItems } from "../../core/characters.js";
import type { ServerContext } from "../../core/context.js";
import { withinLimit } from "../../core/rate.js";
import { characters } from "../../core/schema.js";
import type { CharacterRow, GameSession } from "../../core/session.js";
import { EQUIPMENT_SLOTS, type Json } from "../../core/wire.js";
import { duelsOf } from "../duels/service.js";
import { friendsOf } from "../friends/index.js";
import { Box } from "../npc/bag.js";
import { npcOf, type NpcService } from "../npc/service.js";
import { tradesOf } from "../trade/service.js";
import { CELL } from "../world/objects.js";
import { worldOf, type WorldService } from "../world/service.js";
import type { XY } from "../world/wire.js";
import { Ground, KEEPER, MARKET_MAP, MAX_SHOPS, RANGE_SLACK, REQUESTS, RULES, SEARCHES, type Verdict } from "./data.js";
import { Desk, Refusal, fail, holdsAnything, isOpen, listings, markSeen, onOffer, ownShop, whole } from "./desk.js";
import { marketShops } from "./schema.js";
import { marketFrame, type MarketNews, type Stall } from "./wire.js";

/** No answer of its own: the client does not wait for one. */
const QUIET = new Set(["view", "unview", "seen", "index"]);
/** A message has room for 60 000 bytes. */
const STALLS_A_FRAME = 50;
const ROWS_A_FRAME = 500;
const HOUR_MS = 3_600_000;

/** Result of deleting a character, next to the login codes the client knows (LoginError). */
export const SHOP_NOT_EMPTY = 6;

interface OpenShop extends Stall {
  accountId: number;
  closesAt: number;
}

class BadPlace extends Error {
  readonly verdict: Verdict;
  constructor(verdict: Verdict) {
    super(`no shop here: ${verdict.why}`);
    this.verdict = verdict;
  }
}

const stallOf = ({ accountId: _a, closesAt: _c, ...stall }: OpenShop): Stall => stall;
const apart = (a: XY, b: XY): number => Math.hypot(a.x - b.x, a.y - b.y);
const priceOf = (v: unknown): number => whole(v, "price", RULES.maxPrice);

function* chunks<T>(list: T[], size: number): Generator<{ part: T[]; first: boolean; last: boolean }> {
  for (let i = 0; i === 0 || i < list.length; i += size) yield { part: list.slice(i, i + size), first: i === 0, last: i + size >= list.length };
}

/** The shops stand in the DB; here is only who is open, for all who are in Mioden to see. */
export class MarketService {
  private readonly ctx: ServerContext;
  private readonly w: WorldService;
  private readonly n: NpcService;
  /** By the owner's character id. One that is about to open keeps its place already. */
  private readonly shops = new Map<number, OpenShop>();
  private readonly present = new Set<GameSession>();
  private readonly viewing = new Map<GameSession, number>();
  private readonly ready: Promise<void>;
  private ground: Promise<Ground> | undefined;
  clock: () => number = Date.now;

  constructor(ctx: ServerContext) {
    this.ctx = ctx;
    this.w = worldOf(ctx);
    this.n = npcOf(ctx);
    this.ready = this.load().catch((e: unknown) => console.error("[market] the open shops are not shown:", e));
  }

  private async load(): Promise<void> {
    const rows = await this.ctx.db
      .select({ shop: marketShops, c: characters })
      .from(marketShops)
      .innerJoin(characters, eq(characters.id, marketShops.characterId))
      .where(gt(marketShops.closesAt, new Date(this.clock())));
    for (const { shop, c } of rows) this.shops.set(c.id, await this.dress(c, shop, shop.name, shop.facing, shop.closesAt!.getTime()));
  }

  /** The figure at the stall looks like its owner did when it opened, or when the server started. */
  private async dress(c: CharacterRow, { x, y }: XY, name: string, facing: number, closesAt: number): Promise<OpenShop> {
    const equip = Array<number>(EQUIPMENT_SLOTS).fill(0);
    for (const i of await loadItems(this.ctx.db, c.id, Box.equipment)) equip[i.slot] = i.itemId;
    const look = [c.gender, c.face, c.hairStyle, c.hairColor];
    return { id: c.id, accountId: c.accountId, name, owner: c.name, x, y, facing, classId: c.classId, look, equip, weaponSet: c.weaponSet, closesAt };
  }

  private places(): Promise<Ground> {
    return (this.ground ??= this.w.map(MARKET_MAP).then((m) => new Ground(m?.data ?? { npcs: [], observed: undefined })));
  }

  async enter(s: GameSession): Promise<void> {
    if (s.char) s.send(marketFrame(await ownShop(this.ctx.db, s.charId, this.clock())));
  }

  leave(s: GameSession): void {
    this.present.delete(s);
    this.viewing.delete(s);
  }

  /**
   * Before its character is deleted: an empty shop goes, one with anything in it stays and keeps the character, as no
   * bag or storage outlives it. Without its row no deal can start, so nothing comes in before the character is gone.
   */
  async forget(charId: number): Promise<number> {
    const gone = await this.ctx.db.transaction(async (db) => {
      const [shop] = await db.select().from(marketShops).where(eq(marketShops.characterId, charId)).for("update");
      if (shop && (await holdsAnything(db, shop))) return false;
      await db.delete(marketShops).where(eq(marketShops.characterId, charId));
      return true;
    });
    if (!gone) {
      console.log(`[market] character ${charId} is not deleted: its shop still holds goods or gold`);
      return SHOP_NOT_EMPTY;
    }
    this.hide(charId);
    return 0;
  }

  tick(): void {
    const now = this.clock();
    for (const { id, closesAt } of this.shops.values()) {
      if (closesAt > now) continue;
      this.hide(id);
      void this.tellOwner(id);
    }
    for (const [s, v] of this.w.viewers) {
      const here = !v.travel && v.player.mapId === MARKET_MAP;
      if (here === this.present.has(s) || v.travel) continue;
      if (!here) this.leave(s);
      else this.present.add(s);
      void s.conn.enqueue("market", () => this.show(s, here));
    }
  }

  /** All shops for who came to Mioden; none for who left, as its client would show them on every map. */
  private async show(s: GameSession, here: boolean): Promise<void> {
    await this.ready;
    const { info } = await this.places();
    const [keeper] = (await this.w.map(MARKET_MAP))?.data.observed?.extraNpcs.filter(([id]) => id === KEEPER) ?? [];
    if (this.present.has(s) !== here) return;
    const base = { t: "market" as const, rules: RULES, map: MARKET_MAP, npc: [Math.floor(keeper?.[1] ?? 0), Math.floor(keeper?.[2] ?? 0)] as [number, number] };
    for (const { part, first } of chunks(here ? [...this.shops.values()].map(stallOf) : [], STALLS_A_FRAME)) {
      s.send(marketFrame({ ...base, first, ...(here && first ? { ground: info } : {}), shops: part }));
    }
  }

  private tell(news: MarketNews): void {
    const f = marketFrame(news);
    for (const s of this.present) s.send(f);
  }

  private hide(id: number): void {
    if (!this.shops.delete(id)) return;
    this.tell({ t: "gone", id });
    for (const [s, shop] of this.viewing) if (shop === id) this.viewing.delete(s);
  }

  private async tellOwner(id: number): Promise<void> {
    const owner = [...this.ctx.online.values()].find((o) => o.phase === "world" && o.charId === id);
    if (owner) await this.enter(owner).catch((e: unknown) => console.error("[market] owner:", e));
  }

  private async window(id: number): Promise<Frame | undefined> {
    const offer = await onOffer(this.ctx.db, id);
    const shop = this.shops.get(id);
    return shop && marketFrame({ t: "shop", id, name: shop.name, owner: shop.owner, x: shop.x, y: shop.y, ...offer });
  }

  /** After a change: to everybody who looks at that shop, and to its owner. */
  private async refresh(id: number): Promise<void> {
    const looking = [...this.viewing].filter(([, shop]) => shop === id).map(([s]) => s);
    const f = looking.length ? await this.window(id) : undefined;
    if (f) for (const s of looking) if (this.viewing.get(s) === id) s.send(f);
    await this.tellOwner(id);
  }

  async request(s: GameSession, q: Json & { op: string }): Promise<void> {
    const answer = (more: { why?: string; npc?: number; error?: string }): void => s.send(marketFrame({ t: "answer", op: q.op.slice(0, 20), ...more }));
    if (q.op === "unview") return void this.viewing.delete(s);
    try {
      await this.ready;
      if (!withinLimit(s, "market", REQUESTS)) fail("busy");
      await this.handle(s, q);
      if (!QUIET.has(q.op)) answer({});
    } catch (e) {
      if (e instanceof BadPlace) return answer(e.verdict);
      if (!(e instanceof Refusal)) console.error(`[market] ${q.op}:`, e);
      answer({ error: e instanceof Refusal ? e.why : "failed" });
    }
  }

  private async handle(s: GameSession, q: Json & { op: string }): Promise<void> {
    switch (q.op) {
      case "seen":
        return markSeen(this.ctx.db, s.charId);
      case "index":
        return this.search(s);
      case "view": {
        const { id } = await this.visit(s, q.shop);
        this.viewing.set(s, id);
        return s.send((await this.window(id)) ?? fail("closed"));
      }
    }
    const at = this.free(s);
    const own = (work: (d: Desk) => Promise<void>): Promise<void> => this.change(s, s.charId, work);
    switch (q.op) {
      case "put":
        return own((d) => d.put(q.slot, whole(q.item, "item"), whole(q.count, "count"), q.sale === false ? null : priceOf(q.price)));
      case "price":
        return own((d) => d.price(q.id, q.sale === false ? null : priceOf(q.price)));
      case "take":
        return own((d) => d.take(q.id));
      case "want":
        return own((d) => d.want(whole(q.item, "nottradable"), whole(q.count, "count"), priceOf(q.price)));
      case "unwant":
        return own((d) => d.unwant(q.id));
      case "collect":
        return own((d) => d.collect(false));
      case "empty":
        return own((d) => (isOpen(d.shop, this.clock()) ? fail("open") : d.collect(true)));
      case "open":
        return this.open(s, at, this.named(q.name), Number.isFinite(q.facing) ? (q.facing as number) % 360 : 0);
      case "close":
        return own((d) => d.update({ closesAt: null }));
      case "renew":
        return this.alter(s, { closesAt: new Date(this.clock() + RULES.hours * HOUR_MS) });
      case "rename":
        return this.alter(s, { name: this.named(q.name) });
      case "buy": {
        const { id } = await this.visit(s, q.shop);
        const [item, count, price] = [whole(q.item, "gone"), whole(q.count, "count"), priceOf(q.price)];
        return this.change(s, id, (d) => d.buy(q.id, item, count, price, this.ctx.config.marketFee));
      }
      case "sell": {
        const { id } = await this.visit(s, q.shop);
        const [item, count, price] = [whole(q.item, "gone"), whole(q.count, "count"), priceOf(q.price)];
        return this.change(s, id, (d) => d.sell(q.id, q.slot, item, count, price));
      }
    }
    fail("failed");
  }

  /** Where the player stands in Mioden, free to handle bag and gold. */
  private free(s: GameSession): XY {
    const p = this.w.standing(s);
    if (p?.mapId !== MARKET_MAP) return fail("map");
    if (s.char!.hp <= 0) fail("dead");
    if (tradesOf(this.ctx).of(s)) fail("trading");
    if (duelsOf(this.ctx).of(s)) fail("duel");
    return p.at(this.w.now());
  }

  /** The open shop of somebody else, in reach. Whom its owner blocked is turned away, as from a trade. */
  private async visit(s: GameSession, shopId: unknown): Promise<OpenShop> {
    const shop = this.shops.get(whole(shopId, "closed")) ?? fail("closed");
    if (shop.id === s.charId) fail("own");
    const p = this.w.standing(s);
    if (p?.mapId !== MARKET_MAP || apart(p.at(this.w.now()), shop) > RULES.range * RANGE_SLACK * CELL) fail("far");
    if (await friendsOf(this.ctx).hasBlocked(shop.id, s.charId)) fail("failed");
    return shop;
  }

  private named(name: unknown): string {
    const text = typeof name === "string" ? name.trim().replace(/ +/g, " ") : "";
    if (!text || text.length > RULES.name || !/[\p{L}\p{N}]/u.test(text) || /\p{C}/u.test(text)) fail("name");
    if (this.ctx.config.staff.some((n) => n.toLowerCase() === text.toLowerCase())) fail("staff");
    return text;
  }

  private async change(s: GameSession, shopId: number, work: (d: Desk) => Promise<void>): Promise<void> {
    const frames = await this.n.transact(s, async (op) => {
      const d = await Desk.open(this.n, op, shopId);
      const now = this.clock();
      const was = isOpen(d.shop, now);
      if (shopId !== op.c.id && !was) fail("closed");
      await work(d);
      if (was && (await d.bare())) await d.update({ closesAt: null });
      op.onCommit(() => {
        const { shop } = d;
        const shown = this.shops.get(shopId);
        if (!isOpen(shop, now)) return this.hide(shopId);
        if (!shown || (shown.name === shop.name && shown.closesAt === shop.closesAt!.getTime() && was)) return;
        Object.assign(shown, { name: shop.name, closesAt: shop.closesAt!.getTime() });
        this.tell({ t: "open", shop: stallOf(shown) });
      });
      return d.news();
    });
    s.sendAll(frames);
    // The deal is done, so a failure here must not say that nothing changed.
    await this.refresh(shopId).catch((e: unknown) => console.error("[market] refresh:", e));
  }

  private alter(s: GameSession, values: { name: string } | { closesAt: Date }): Promise<void> {
    return this.change(s, s.charId, async (d) => (isOpen(d.shop, this.clock()) ? d.update(values) : fail("closed")));
  }

  private async open(s: GameSession, { x, y }: XY, name: string, facing: number): Promise<void> {
    const c = s.char!;
    if (c.level < RULES.level) fail("level");
    const closesAt = this.clock() + RULES.hours * HOUR_MS;
    const ground = await this.places();
    const shop = await this.dress(c, { x, y }, name, facing, closesAt);
    // From the look at the others until it has its place nothing waits, so no two get the same.
    if (this.shops.has(c.id)) fail("open");
    if ([...this.shops.values()].some((o) => o.accountId === c.accountId)) fail("account");
    const verdict = ground.at(x / CELL, y / CELL);
    if (verdict.why) throw new BadPlace(verdict);
    if ([...this.shops.values()].some((o) => apart(o, shop) < RULES.spacing * CELL)) throw new BadPlace({ why: "shop", npc: 0 });
    if (this.shops.size >= MAX_SHOPS) fail("marketfull");
    this.shops.set(c.id, shop);
    try {
      await this.change(s, c.id, async (d) => {
        if (await d.bare()) fail("bare");
        await d.update({ name, x, y, facing, closesAt: new Date(closesAt) });
      });
    } catch (e) {
      this.hide(c.id);
      throw e;
    }
  }

  private async search(s: GameSession): Promise<void> {
    if (!withinLimit(s, "market.index", SEARCHES)) fail("busy");
    if (!this.n.nearTemplate(s, KEEPER)) fail("npc");
    const rows = await listings(this.ctx.db, [...this.shops.keys()]);
    for (const { part, first, last } of chunks(rows, ROWS_A_FRAME)) s.send(marketFrame({ t: "index", first, last, rows: part }));
  }
}

const services = new WeakMap<ServerContext, MarketService>();

export function marketOf(ctx: ServerContext): MarketService {
  let m = services.get(ctx);
  if (!m) services.set(ctx, (m = new MarketService(ctx)));
  return m;
}
