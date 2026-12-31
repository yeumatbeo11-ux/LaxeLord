import type { Frame } from "@laxelore/protocol/framing.js";
import type { Item } from "@laxelore/protocol/item-codec.js";
import { HandshakeResult, HandshakeType } from "@laxelore/protocol/party.js";
import { TRADE_SLOTS, TradeResult, type TradeChange } from "@laxelore/protocol/trade.js";
import type { ServerContext } from "../../core/context.js";
import type { GameSession } from "../../core/session.js";
import { announce, inventory } from "../../core/wire.js";
import { gatherersOf } from "../craft/gather.js";
import { duelsOf } from "../duels/service.js";
import { itemData } from "../items/data.js";
import { Invitations } from "../party/index.js";
import { Box, Container } from "../npc/bag.js";
import { recount } from "../npc/quests.js";
import { npcOf, type Op } from "../npc/service.js";
import { CELL } from "../world/objects.js";
import { worldOf } from "../world/service.js";
import { spaceGatesOf } from "../world/space-gates.js";
import { moneyFrame } from "../world/wire.js";
import { ASK_CELLS, REASON, STAY_CELLS, TRADABLE } from "./data.js";
import { tradeLog, type Gave } from "./schema.js";
import { acceptedFrame, closedFrame, errorFrame, goldFrame, itemFrame, itemRemovedFrame, lockedFrame, startFrame } from "./wire.js";

interface Good {
  bagSlot: number;
  /** As it was offered, with the offered count. */
  item: Item;
}

interface Side {
  s: GameSession;
  goods: (Good | null)[];
  money: number;
  locked: boolean;
  accepted: boolean;
}

export interface Trade {
  sides: [Side, Side];
  /** Both said yes and the DB is at work: nothing changes or ends the trade until it is done. */
  swapping: boolean;
}

/** Rolls the swap back; `code` is a TradeResult. */
class Refusal extends Error {
  readonly code: number;
  constructor(code: number) {
    super(`trade refused: ${code}`);
    this.code = code;
  }
}

const side = (s: GameSession): Side => ({ s, goods: Array<Good | null>(TRADE_SLOTS).fill(null), money: 0, locked: false, accepted: false });
const goodsOf = ({ goods }: Side): Good[] => goods.filter((g) => g !== null);
const gave = (x: Side): Gave => ({ name: x.s.char!.name, money: x.money, items: goodsOf(x).map((g) => g.item) });

const sameButCount = (a: Item, b: Item): boolean => JSON.stringify({ ...a, count: 0 }) === JSON.stringify({ ...b, count: 0 });
const isPlain = (i: Item): boolean => i.durability === 0 && i.intensify === 0 && i.quality === 0 && i.text === "" && i.options.every((o) => o === 0);

/** What is offered stays in the bag until the swap, so a trade that ends in any other way has nothing to give back. */
export class TradeService {
  readonly invites: Invitations;
  private readonly ctx: ServerContext;
  private readonly trades = new Map<GameSession, Trade>();

  constructor(ctx: ServerContext) {
    this.ctx = ctx;
    this.invites = new Invitations(ctx, HandshakeType.trade, (s, to) => this.mayAsk(s, to));
  }

  of(s: GameSession): Trade | undefined {
    return this.trades.get(s);
  }

  private mayAsk(s: GameSession, to: GameSession): number {
    if (this.of(s) || this.of(to)) return HandshakeResult.trading;
    const duels = duelsOf(this.ctx);
    if (duels.of(s) || duels.of(to)) return HandshakeResult.inDuel;
    return this.together(s, to, ASK_CELLS) ? HandshakeResult.none : HandshakeResult.notFound;
  }

  private together(a: GameSession, b: GameSession, cells: number): boolean {
    const w = worldOf(this.ctx);
    const [p, q] = [w.standing(a), w.standing(b)];
    if (!p || !q || p.mapId !== q.mapId || a.char!.hp <= 0 || b.char!.hp <= 0) return false;
    const now = w.now();
    const [at, to] = [p.at(now), q.at(now)];
    return Math.hypot(at.x - to.x, at.y - to.y) <= cells * CELL;
  }

  /** False when nobody said yes to `s`, or it cannot be any more. */
  start(s: GameSession): boolean {
    const to = this.invites.take(s)?.to;
    if (!to || this.mayAsk(s, to)) return false;
    const trade: Trade = { sides: [side(s), side(to)], swapping: false };
    for (const [me, other] of [[s, to], [to, s]] as const) {
      this.trades.set(me, trade);
      this.quiet(me);
      me.send(startFrame(other.charId));
    }
    return true;
  }

  /** Ends what would pay or bring something by itself a little later. */
  private quiet(s: GameSession): void {
    spaceGatesOf(this.ctx).stop(s, "stopped");
    gatherersOf(this.ctx).stop(s);
  }

  async change(s: GameSession, change: TradeChange): Promise<void> {
    const trade = this.of(s);
    const me = trade?.sides.find((x) => x.s === s);
    if (!trade || !me || trade.swapping) return;
    if (me.locked) return this.refuse(s, TradeResult.notAccepting);
    if (change.kind === "money") {
      if (change.amount > s.char!.money) return this.refuse(s, TradeResult.notEnoughMoney);
      me.money = change.amount;
      return this.changed(trade, goldFrame(s.charId, me.money));
    }
    const { bagSlot, slot, count } = change;
    if (slot >= TRADE_SLOTS) return this.refuse(s, TradeResult.slot);
    if (count === 0) {
      if (!me.goods[slot]) return this.refuse(s, TradeResult.noItem);
      me.goods[slot] = null;
      return this.changed(trade, itemRemovedFrame(s.charId, slot));
    }
    if (me.goods[slot]) return this.refuse(s, TradeResult.slot);
    // One place in the bag, one offer: the same item twice would be given twice.
    if (goodsOf(me).some((g) => g.bagSlot === bagSlot)) return this.refuse(s, TradeResult.moved);
    const [data, bag] = await Promise.all([itemData(this.ctx), Container.open(this.ctx.db, s.charId, Box.bag)]);
    // The other one may have ended it meanwhile.
    if (this.of(s) !== trade) return;
    const item = bag.item(bagSlot);
    if (!item) return this.refuse(s, TradeResult.noItem);
    if (count > item.count) return this.refuse(s, TradeResult.quantity);
    if (!TRADABLE.has(data.rule(item.id)?.type ?? 0)) return this.refuse(s, TradeResult.invalid);
    const good = { bagSlot, item: { ...item, count } };
    me.goods[slot] = good;
    this.changed(trade, itemFrame(s.charId, bagSlot, slot, good.item, this.ctx.enc));
  }

  /** Any change opens both offers again; the client does so by itself when it reads what changed. */
  private changed(trade: Trade, f: Frame): void {
    for (const x of trade.sides) x.locked = x.accepted = false;
    this.tell(trade, f);
  }

  lock(s: GameSession, locked: boolean): void {
    const trade = this.of(s);
    const me = trade?.sides.find((x) => x.s === s);
    if (!trade || !me || trade.swapping || me.locked === locked) return;
    me.locked = locked;
    for (const x of trade.sides) x.accepted = false;
    this.tell(trade, lockedFrame(locked, s.charId));
  }

  async accept(s: GameSession, yes: boolean): Promise<void> {
    const trade = this.of(s);
    const me = trade?.sides.find((x) => x.s === s);
    if (!trade || !me || trade.swapping) return;
    if (!trade.sides.every((x) => x.locked)) return this.refuse(s, TradeResult.notAccepting);
    me.accepted = yes;
    this.tell(trade, acceptedFrame(yes, s.charId));
    if (trade.sides.every((x) => x.accepted)) await this.swap(trade);
  }

  cancel(s: GameSession): void {
    const trade = this.of(s);
    if (trade && !trade.swapping) this.close(trade, TradeResult.cancelledBy, s.charId);
  }

  leave(s: GameSession): void {
    this.invites.leave(s);
    // During a swap this does nothing: the save of who leaves waits for it in the same queue, and `tick` ends what failed.
    this.cancel(s);
  }

  tick(): void {
    for (const trade of new Set(this.trades.values())) {
      const [a, b] = trade.sides;
      if (!trade.swapping && !this.together(a.s, b.s, STAY_CELLS)) this.close(trade, TradeResult.tooFar);
    }
  }

  private close(trade: Trade, code: number, who = 0): void {
    for (const { s } of trade.sides) this.trades.delete(s);
    this.tell(trade, closedFrame(code, who));
  }

  private tell(trade: Trade, f: Frame): void {
    for (const { s } of trade.sides) s.send(f);
  }

  private refuse(s: GameSession, code: number): void {
    s.sendAll([errorFrame(code), announce(REASON[code]!, this.ctx.enc)]);
  }

  private async swap(trade: Trade): Promise<void> {
    trade.swapping = true;
    try {
      const news = await this.exchange(trade);
      trade.sides.forEach(({ s }, i) => s.sendAll(news[i]!));
      this.close(trade, TradeResult.completed);
    } catch (e) {
      const refused = e instanceof Refusal;
      if (!refused) console.error("[trade] swap:", e);
      trade.swapping = false;
      // Rolled back, so both may change their offers and try again.
      for (const x of trade.sides) {
        x.locked = x.accepted = false;
        this.tell(trade, lockedFrame(false, x.s.charId));
      }
      for (const { s } of trade.sides) this.refuse(s, refused ? e.code : TradeResult.invalid);
    }
  }

  /** All or nothing, in one transaction, from what the DB has now. Returns what to send to each. */
  private async exchange({ sides }: Trade): Promise<Frame[][]> {
    const { ctx } = this;
    const [a, b] = sides;
    for (const { s } of sides) this.quiet(s);
    const n = npcOf(ctx);
    const [rows, data] = [[a.s.char!, b.s.char!] as const, await n.tables()];
    return ctx.saves.transactPair(...rows, async (x, y) => {
      if (!this.together(a.s, b.s, STAY_CELLS)) throw new Refusal(TradeResult.invalid);
      const parts = [];
      for (const [t, mine, theirs] of [[x, a, b], [y, b, a]] as const) {
        const op: Op = { ...t, s: mine.s, data };
        const bag = await n.open(op, Box.bag);
        parts.push({ op, bag, mine, theirs, before: await n.weight(op, bag) });
      }
      // Everything is taken before anything is given, so the places that become free count too.
      for (const { op, bag, mine } of parts) {
        if (op.c.money < mine.money) throw new Refusal(TradeResult.notEnoughMoney);
        for (const { bagSlot, item } of goodsOf(mine)) {
          const have = bag.item(bagSlot);
          if (!have || have.count < item.count || !sameButCount(have, item)) throw new Refusal(TradeResult.moved);
          await bag.setCount(bagSlot, have.count - item.count);
        }
      }
      const news: Frame[][] = [];
      for (const { op, bag, mine, theirs, before } of parts) {
        op.c.money += theirs.money - mine.money;
        for (const { item } of goodsOf(theirs)) await this.put(bag, item, op);
        const weight = await n.weight(op, bag);
        if (weight > before && weight > ctx.rules.deriveStats(op.c).maxWeight) throw new Refusal(TradeResult.tooHeavy);
        news.push([
          inventory(op.c.id, weight, bag.items()),
          moneyFrame(op.c.id, op.c.money),
          await n.charUi(op, bag),
          ...(await recount(n, op, bag)),
        ]);
      }
      await x.db.insert(tradeLog).values({ aId: x.c.id, bId: y.c.id, aGave: gave(a), bGave: gave(b) });
      return news;
    });
  }

  private async put(bag: Container, item: Item, { data }: Op): Promise<void> {
    if (data.maxStack(item.id) > 1 && isPlain(item)) {
      if (!(await bag.add(item.id, item.count, data))) throw new Refusal(TradeResult.partnerSpace);
      return;
    }
    const slot = bag.firstFree();
    if (slot < 0) throw new Refusal(TradeResult.partnerSpace);
    await bag.put(slot, item);
  }
}

const services = new WeakMap<ServerContext, TradeService>();

export function tradesOf(ctx: ServerContext): TradeService {
  let t = services.get(ctx);
  if (!t) services.set(ctx, (t = new TradeService(ctx)));
  return t;
}
