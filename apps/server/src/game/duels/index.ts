import { DuelMessage, DuelRequest } from "@laxelore/protocol/duel.js";
import { HandshakeType, PartyMessage, decodeHandshake, decodeRequest } from "@laxelore/protocol/party.js";
import type { ServerContext } from "../../core/context.js";
import { combatOf } from "../combat/service.js";
import { requestFrame } from "../party/wire.js";
import { LIMIT_MS } from "./data.js";
import { duelsOf } from "./service.js";
import { newsFrame } from "./wire.js";

export { duelsOf } from "./service.js";

const REFUSED = 1;

export function register(ctx: ServerContext): void {
  const duels = duelsOf(ctx);
  const combat = combatOf(ctx);
  combat.mayHurt = (s, target) => duels.mayHurt(s, target);
  combat.mayHelp = (s, target) => duels.mayHelp(s, target);
  combat.onAct.push((s, act) => {
    if (act === "hurt") duels.hurt(s);
  });
  ctx.onEnterWorld((s) => s.send(newsFrame({ t: "duels", limit: LIMIT_MS / 1000 })));
  ctx.onLeaveWorld((s) => duels.leave(s));
  ctx.onTick((_dt, now) => duels.tick(now));

  ctx.on(PartyMessage.handshake, (s, r) => {
    const h = decodeHandshake(r);
    if (h.type !== HandshakeType.duel || !s.char) return false;
    duels.invites.handshake(s, h);
    return true;
  });
  ctx.on(PartyMessage.request, async (s, r) => {
    const { subtype, keyB, nameB } = decodeRequest(r);
    if (!s.char) return false;
    if (subtype === DuelRequest.giveUp) duels.giveUp(s);
    else if (subtype === DuelRequest.start || subtype === DuelRequest.info) {
      const done = subtype === DuelRequest.start ? duels.start(s) : await duels.info(s, nameB);
      if (!done) s.send(requestFrame(subtype, { result: REFUSED, keyB, nameB }, ctx.enc));
    } else return false;
    return true;
  });
  // The client's "ready", which needs no answer.
  ctx.on(DuelMessage.news, () => true);
}
