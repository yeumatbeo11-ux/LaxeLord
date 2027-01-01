import { ClientMessage } from "@laxelore/protocol/ids.js";
import { decodeItemUpdate, ItemMessage, type ItemSlot } from "@laxelore/protocol/item-codec.js";
import { SORT_FRAME_ID, sortReply } from "@laxelore/protocol/item-sort.js";
import type { ServerContext } from "../../core/context.js";
import type { GameSession } from "../../core/session.js";
import { withinLimit, type Limit } from "../../core/rate.js";
import { errorCode, readRequest } from "../../core/wire.js";
import { worldOf } from "../world/service.js";
import { CELL, GroundObject } from "../world/objects.js";
import { spaceGatesOf } from "../world/space-gates.js";
import { moneyFrame } from "../world/wire.js";
import { Effects, combatOf } from "../combat/service.js";
import { isAttackCode } from "../combat/index.js";
import { loadBonus } from "../combat/stats.js";
import { partyOf } from "../party/index.js";
import { charUiFrame, useItemReply } from "../combat/wire.js";
import { isPlain } from "../npc/bag.js";
import { bagChanged } from "../npc/index.js";
import { GOLD, ItemType, itemData } from "./data.js";
import { Box, Inventory, weightOf, type Place } from "./inventory.js";
import { sortPlace } from "./sort.js";
import { EMPTY_SLOT, GROUND, ItemOp, MoneyKind, WEAPON_SETS, itemUpdate } from "./wire.js";

export { itemData, ItemData } from "./data.js";
export { Inventory, weightOf } from "./inventory.js";

const Err = { tooFar: 40, gone: 54, notInBag: 101, cannot: 103, noRoom: 123, notNow: 125, noDrop: 134 } as const;
const PICK_REACH = 8 * CELL;
const OWNER_MS = 30_000;
/** Everybody near is told of each pile, and it lies there for minutes. */
const DROPS: Limit = { burst: 30, everyMs: 500 };

export function register(ctx: ServerContext): void {
  const w = worldOf(ctx);
  const combat = combatOf(ctx);
  const open = async (s: GameSession): Promise<Inventory> => Inventory.open(ctx.db, s.charId, await itemData(ctx));
  const slotOf = (s: GameSession, p: Place): ItemSlot => ({ owner: s.charId, container: p.box, slot: p.slot, item: p.item });
  const cools = (s: GameSession) => s.state("items.cools", () => new Map<number, number>());

  /** Puts what lies on the ground in the bag, for gold and items alike; returns an error code, 0 when it worked. */
  const pickUp = async (s: GameSession, c: NonNullable<GameSession["char"]>, objectId: number): Promise<number> => {
    if (c.hp <= 0) return Err.cannot;
    const p = w.standing(s);
    const g = w.object(objectId);
    if (!p || !(g instanceof GroundObject) || g.claimed || g.mapId !== p.mapId) return Err.gone;
    const now = w.now();
    const at = p.at(now);
    const there = g.at(now);
    if (Math.hypot(at.x - there.x, at.y - there.y) > PICK_REACH) return Err.tooFar;
    // As the client's mayPickUp (panels/items/store.ts).
    const mine = !g.ownerId || g.ownerId === c.id || (g.partyId !== 0 && g.partyId === partyOf(ctx).of(s)?.id);
    if (!mine && now - g.droppedAt < OWNER_MS) return Err.cannot;
    if (g.itemId === GOLD) {
      c.money += g.count;
      s.sendAll([
        moneyFrame(c.id, c.money),
        itemUpdate(c.id, ItemOp.picked, 0, EMPTY_SLOT, { owner: c.id, container: GROUND, slot: 0, item: null }),
      ]);
      w.removeObject(g);
      return 0;
    }
    g.claimed = true;
    let placed: Place[] | null;
    try {
      const data = await itemData(ctx);
      placed = await ctx.saves.transact(c, async ({ db }) => {
        const inv = await Inventory.open(db, c.id, data);
        return g.item ? inv.put(g.item) : inv.add(g.itemId, g.count);
      });
    } catch (e) {
      console.error("[items] pick up:", e);
      g.claimed = false;
      return Err.cannot;
    }
    if (!placed) {
      g.claimed = false;
      return Err.noRoom;
    }
    s.sendAll(placed.map((pl) => itemUpdate(c.id, ItemOp.picked, 0, EMPTY_SLOT, slotOf(s, pl))));
    w.removeObject(g);
    await bagChanged(ctx, s);
    return 0;
  };

  /** Each lies there only once the bag or the purse without it is saved: a crash may lose it, never double it. */
  const drop = async (s: GameSession, c: NonNullable<GameSession["char"]>, from: ItemSlot): Promise<number> => {
    const p = w.standing(s);
    if (c.hp <= 0 || !p || from.owner !== c.id || from.container !== Box.bag) return Err.cannot;
    if (!withinLimit(s, "items.drop", DROPS)) return Err.notNow;
    const { mapId } = p;
    const at = p.at(w.now());
    const data = await itemData(ctx);
    if (from.item && data.rule(from.item.id)?.type === ItemType.quest) return Err.noDrop;
    const left = await ctx.saves.transact(c, async ({ db, onCommit }) => {
      const inv = await Inventory.open(db, c.id, data);
      const have = inv.item(Box.bag, from.slot);
      const count = from.item?.count ?? 0;
      if (!have || have.id !== from.item?.id || count < 1 || count > have.count) return null;
      const whole = data.maxStack(have.id) > 1 && isPlain(have) ? undefined : { ...have, count };
      onCommit(() => void w.dropItem(mapId, at, have.id, count, c.id, w.now(), 0, whole));
      return inv.setCount(Box.bag, from.slot, have.count - count);
    });
    if (!left) return Err.notInBag;
    s.send(itemUpdate(c.id, ItemOp.moved, 0, slotOf(s, left), { owner: c.id, container: GROUND, slot: 0, item: null }));
    await bagChanged(ctx, s);
    return 0;
  };

  const dropGold = async (s: GameSession, c: NonNullable<GameSession["char"]>, amount: number): Promise<number> => {
    const p = w.standing(s);
    if (c.hp <= 0 || !p) return Err.cannot;
    if (!withinLimit(s, "items.drop", DROPS)) return Err.notNow;
    const { mapId } = p;
    const at = p.at(w.now());
    const done = await ctx.saves.transact(c, async ({ c: draft, onCommit }) => {
      if (amount < 1 || amount > draft.money) return false;
      draft.money -= amount;
      onCommit(() => void w.dropItem(mapId, at, GOLD, amount, c.id));
      return true;
    });
    if (done) s.send(moneyFrame(c.id, c.money));
    return done ? 0 : Err.cannot;
  };

  /** A failed write has been rolled back. */
  const orCannot = (work: Promise<number>): Promise<number> =>
    work.catch((e: unknown) => {
      console.error("[items] not saved:", e);
      return Err.cannot;
    });

  /** After what is worn or in hand changed. */
  const regear = async (s: GameSession, c: NonNullable<GameSession["char"]>, weight: number): Promise<void> => {
    await loadBonus(ctx, c);
    const d = ctx.rules.deriveStats(c);
    s.send(charUiFrame(c, d, weight));
    if (c.hp > d.maxHp || c.mp > d.maxMp) combat.setVitals(s, c.hp, c.mp);
    await w.relook(s);
  };

  const weaponsFrame = (c: NonNullable<GameSession["char"]>) => itemUpdate(c.id, c.weaponSet, 0, EMPTY_SLOT, EMPTY_SLOT);
  /** A client takes a player that appears to have set 0 in hand. */
  const showWeapons = (s: GameSession, c: NonNullable<GameSession["char"]>): void => {
    const also = w.playerOf(s)?.also;
    if (c.weaponSet === 0) also?.delete("weapons");
    else also?.set("weapons", weaponsFrame(c));
  };

  ctx.onEnterWorld((s) => {
    const c = s.char;
    if (!c) return;
    showWeapons(s, c);
    const p = w.playerOf(s);
    if (p) w.emit(p, weaponsFrame(c), { self: true });
  });

  /** What in the set is not met gives nothing: loadBonus asks for each piece. */
  const chooseWeapons = async (s: GameSession, c: NonNullable<GameSession["char"]>, set: number): Promise<number> => {
    if (c.hp <= 0) return Err.cannot;
    const same = c.weaponSet === set;
    if (!same) await ctx.saves.transact(c, async ({ c: draft }) => void (draft.weaponSet = set));
    s.send(weaponsFrame(c));
    if (same) return 0;
    showWeapons(s, c);
    await regear(s, c, await weightOf(ctx, c.id));
    return 0;
  };

  ctx.on(ItemMessage.updateItem, async (s, r) => {
    const u = decodeItemUpdate(r);
    const c = s.char;
    if (!c || (u.op !== ItemOp.move && !WEAPON_SETS.includes(u.op))) return false;
    const fail = (error: number): true => {
      s.send(itemUpdate(c.id, ItemOp.moved, error, u.from, u.to));
      return true;
    };
    if (u.op !== ItemOp.move) {
      const error = await orCannot(chooseWeapons(s, c, u.op));
      return error ? fail(error) : true;
    }
    if (u.from.container === GROUND && u.to.container === Box.bag) {
      // The slot asked for is ignored: the client always names slot 0.
      const error = u.to.owner === c.id ? await pickUp(s, c, u.from.owner) : Err.cannot;
      return error ? fail(error) : true;
    }
    if (u.to.container === GROUND) {
      const error = await orCannot(drop(s, c, u.from));
      return error ? fail(error) : true;
    }
    const boxes = new Set<number>([Box.bag, Box.equipment]);
    if (!boxes.has(u.from.container) || !boxes.has(u.to.container)) return false;
    if (u.from.owner !== c.id || u.to.owner !== c.id) return fail(Err.cannot);
    const inv = await open(s);
    const have = inv.item(u.from.container, u.from.slot);
    if (!have || (u.from.item && u.from.item.id !== have.id)) return fail(Err.notInBag);
    if (u.to.container === Box.equipment) {
      const why = inv.data.unmet(have.id, c);
      if (why) return fail(why);
    }
    const there = inv.item(u.to.container, u.to.slot);
    if (there && u.from.container === Box.equipment) {
      const why = inv.data.unmet(there.id, c);
      if (why) return fail(why);
    }
    const moved = await inv.move(u.from.container, u.from.slot, u.to.container, u.to.slot, u.from.item?.count);
    if (typeof moved === "number") return fail(moved);
    const [from, to] = moved;
    s.send(itemUpdate(c.id, ItemOp.moved, 0, slotOf(s, from), slotOf(s, to)));
    if (from.box === Box.equipment || to.box === Box.equipment) {
      await regear(s, c, inv.weight());
    }
    return true;
  });

  ctx.on(ClientMessage.UseItem, async (s, r) => {
    const c = s.char;
    const code = r.u32(16);
    if (!c || isAttackCode(code)) return false;
    const reply = (error: number): true => {
      s.send(useItemReply(c.id, code, error, c.hp, c.mp));
      return true;
    };
    const fighter = combat.fighter(s);
    if (!fighter || fighter.dead) return reply(Err.cannot);
    if (w.playerOf(s)?.stunned(w.now())) return reply(Err.notNow);
    const inv = await open(s);
    const slot = Math.round(r.f32(32));
    const item = inv.valid(Box.bag, slot) ? inv.item(Box.bag, slot) : null;
    if (!item || item.id !== code) return reply(Err.notInBag);
    const rule = inv.data.rule(code);
    const effects = inv.data.effects(code);
    if (!rule || rule.type !== ItemType.usable || !effects.length) return reply(Err.cannot);
    const now = w.now();
    if (now < (cools(s).get(code) ?? 0)) return reply(Err.notNow);
    const warp = effects.find((e) => e.id === Effects.teleport);
    // Used up only once it has worked.
    if (warp && !(await spaceGatesOf(ctx).carry(s, warp.p1, [useItemReply(c.id, code, 0, c.hp, c.mp)]))) return reply(Err.cannot);
    if (rule.cooldownMs > 0) cools(s).set(code, now + rule.cooldownMs);
    const left = await inv.setCount(Box.bag, slot, item.count - 1);
    if (!warp) reply(0);
    s.send(itemUpdate(c.id, ItemOp.count, 0, EMPTY_SLOT, slotOf(s, left)));
    for (const e of effects) if (e !== warp) combat.addEffect(s, e, now);
    return true;
  });

  ctx.on(ItemMessage.moveMoney, async (s, r) => {
    const c = s.char;
    const kind = r.u16(16);
    if (!c || (kind !== MoneyKind.pickUp && kind !== MoneyKind.drop)) return false;
    const error = await (kind === MoneyKind.drop ? orCannot(dropGold(s, c, r.u32(18))) : pickUp(s, c, r.u32(18)));
    if (error) s.send(errorCode(c.id, ItemMessage.moveMoney, error));
    return true;
  });

  ctx.on(SORT_FRAME_ID, async (s, _r, f) => {
    const q = readRequest(f);
    if (!s.char || !q) return;
    if (q.op === "hello") s.send(sortReply({ t: "can" }));
    if (q.op !== "sort") return;
    try {
      s.sendAll(await sortPlace(ctx, s, q.place));
    } catch (e) {
      console.error("[items] sort:", e);
      s.send(sortReply({ t: "no", why: "failed" }));
    }
  });
}
