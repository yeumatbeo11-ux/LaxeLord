import { ClientMessage, QUEST_GO, SPACE_GATE } from "@laxelore/protocol/ids.js";
import { ItemMessage, decodeItemUpdate } from "@laxelore/protocol/item-codec.js";
import { SORT_FRAME_ID, sortReply } from "@laxelore/protocol/item-sort.js";
import { HandshakeType, PartyMessage, decodeHandshake, decodeRequest } from "@laxelore/protocol/party.js";
import { decodeGateTravel, encodeGateNews } from "@laxelore/protocol/space-gate.js";
import { TRADE_START, TradeMessage, decodeTradeAccept, decodeTradeChange, decodeTradeLock } from "@laxelore/protocol/trade.js";
import type { ServerContext } from "../../core/context.js";
import type { GameHandler } from "../../core/registry.js";
import type { GameSession } from "../../core/session.js";
import { announce, errorCode, readRequest } from "../../core/wire.js";
import { isAttackCode } from "../combat/index.js";
import { useItemReply } from "../combat/wire.js";
import { CraftMessage } from "../craft/wire.js";
import { duelsOf } from "../duels/service.js";
import { ItemOp, itemUpdate } from "../items/wire.js";
import { requestFrame } from "../party/wire.js";
import { ItemError, refuse } from "../npc/shop.js";
import { Process, processEcho } from "../npc/wire.js";
import { WarpKind, WorldMessage } from "../world/wire.js";
import { NOT_NOW } from "./data.js";
import { tradesOf } from "./service.js";

export { tradesOf, TradeService } from "./service.js";

const REFUSED = 1;
const CANNOT = 103;
const SHOP = new Set<number>([Process.buyBack, Process.repair, Process.repairAll]);
const QUEST = new Set<number>([Process.accept, Process.complete, Process.abandon]);

export function register(ctx: ServerContext): void {
  const trades = tradesOf(ctx);
  ctx.onLeaveWorld((s) => trades.leave(s));
  ctx.onTick(() => trades.tick());
  const duels = duelsOf(ctx);
  freeze(ctx, (s) => trades.of(s) !== undefined || duels.of(s) !== undefined);

  ctx.on(PartyMessage.handshake, (s, r) => {
    const h = decodeHandshake(r);
    if (h.type !== HandshakeType.trade || !s.char) return false;
    trades.invites.handshake(s, h);
    return true;
  });
  ctx.on(PartyMessage.request, (s, r) => {
    if (r.u32(20) !== TRADE_START || !s.char) return false;
    const { keyB, nameB } = decodeRequest(r);
    if (!trades.start(s)) s.send(requestFrame(TRADE_START, { result: REFUSED, keyB, nameB }, ctx.enc));
    return true;
  });
  ctx.on(TradeMessage.change, async (s, r) => {
    const change = decodeTradeChange(r);
    if (change) await trades.change(s, change);
  });
  ctx.on(TradeMessage.lock, (s, r) => {
    const locked = decodeTradeLock(r);
    if (locked !== null) trades.lock(s, locked);
  });
  ctx.on(TradeMessage.accept, async (s, r) => {
    const yes = decodeTradeAccept(r);
    if (yes !== null) await trades.accept(s, yes);
  });
  ctx.on(TradeMessage.cancel, (s) => trades.cancel(s));
}

/**
 * The whole bag and the gold stand still during a trade, not only what is offered. A connection's messages are
 * handled one after another, so once somebody has said yes, nothing of theirs is still writing when the swap begins.
 * In a duel the same is refused: no potion, no other gear, no shop and no way out through a gate.
 */
function freeze(ctx: ServerContext, busy: (s: GameSession) => boolean): void {
  /** These run before the handlers of the other domains; true keeps the message from them. */
  const on = (id: number, fn: GameHandler): void => ctx.on(id, (s, r, f) => (s.char && busy(s) ? fn(s, r, f) : false));

  on(ItemMessage.updateItem, (s, r) => {
    const { from, to } = decodeItemUpdate(r);
    s.send(itemUpdate(s.charId, ItemOp.moved, CANNOT, from, to));
    return true;
  });
  on(ClientMessage.UseItem, (s, r) => {
    const code = r.u32(16);
    if (isAttackCode(code)) return false;
    s.send(useItemReply(s.charId, code, CANNOT, s.char!.hp, s.char!.mp));
    return true;
  });
  on(ItemMessage.moveMoney, (s) => {
    s.send(errorCode(s.charId, ItemMessage.moveMoney, CANNOT));
    return true;
  });
  on(SORT_FRAME_ID, (s, _r, f) => {
    if (readRequest(f)?.op !== "sort") return false;
    s.send(sortReply({ t: "no", why: tradesOf(ctx).of(s) ? "trade" : "busy" }));
    return true;
  });
  on(PartyMessage.request, (s, r) => {
    const what = r.u32(20);
    if (SHOP.has(what)) s.send(refuse(s, ItemError.cannotSell));
    else if (QUEST.has(what)) s.send(processEcho(s.charId, r.frame.body, REFUSED));
    else return false;
    return true;
  });
  for (const id of [CraftMessage.learn, CraftMessage.craft, CraftMessage.enhance, CraftMessage.collect]) {
    on(id, (s) => {
      s.send(announce(NOT_NOW, ctx.enc));
      return true;
    });
  }
  on(SPACE_GATE, (s, r) => {
    if (decodeGateTravel(r) === 0) return false;
    s.send(encodeGateNews({ t: "refused", why: "wait" }));
    return true;
  });
  for (const id of [QUEST_GO, WorldMessage.warpToPoint]) {
    on(id, (s) => {
      s.send(encodeGateNews({ t: "refused", why: "busy" }));
      return true;
    });
  }
  on(ClientMessage.Warp, (s, r) => {
    if (r.u16(26) !== WarpKind.portal) return false;
    s.send(errorCode(s.charId, WorldMessage.warp, REFUSED));
    return true;
  });
}
