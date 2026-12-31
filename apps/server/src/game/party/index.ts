import {
  HandshakeType,
  PartyMessage,
  PartyRequest,
  decodeHandshake,
  decodePartyTarget,
  decodeRequest,
} from "@laxelore/protocol/party.js";
import type { ServerContext } from "../../core/context.js";
import { partyOf } from "./service.js";

export { partyOf, PartyService } from "./service.js";
export { EACH_PERCENT } from "./data.js";
export { Invitations, type Terms } from "./invites.js";

const REQUESTS = new Set<number>(Object.values(PartyRequest));

export function register(ctx: ServerContext): void {
  const parties = partyOf(ctx);
  ctx.onEnterWorld((s) => parties.enter(s));
  ctx.onLeaveWorld((s) => parties.leave(s));
  ctx.onDeleteCharacter(async (charId) => parties.forget(charId));
  ctx.onTick((_dt, now) => parties.tick(now));

  ctx.on(PartyMessage.handshake, (s, r) => {
    const h = decodeHandshake(r);
    if (h.type !== HandshakeType.party || !s.char) return false;
    parties.invites.handshake(s, h);
    return true;
  });
  // The id is also the one of quitting, reviving and quests, which their own handlers answer.
  ctx.on(PartyMessage.request, (s, r) => {
    if (!REQUESTS.has(r.u32(20)) || !s.char) return false;
    parties.request(s, decodeRequest(r));
    return true;
  });
  ctx.on(PartyMessage.target, (s, r) => parties.target(s, decodePartyTarget(r)));
}
