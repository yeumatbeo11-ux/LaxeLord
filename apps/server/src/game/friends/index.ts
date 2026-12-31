import { FriendRequest } from "@laxelore/protocol/friends.js";
import { PartyMessage, decodeRequest } from "@laxelore/protocol/party.js";
import type { ServerContext } from "../../core/context.js";
import { friendsOf } from "./service.js";

export { friendsOf, FriendService } from "./service.js";

const REQUESTS = new Set<number>(Object.values(FriendRequest));

export function register(ctx: ServerContext): void {
  const friends = friendsOf(ctx);
  ctx.onEnterWorld((s) => friends.enter(s));
  ctx.onLeaveWorld((s) => friends.leave(s));
  ctx.onDeleteCharacter(async (charId) => friends.forget(charId));
  ctx.onTick((_dt, now) => friends.tick(now));

  ctx.on(PartyMessage.request, async (s, r) => {
    if (!REQUESTS.has(r.u32(20)) || !s.char) return false;
    await friends.request(s, decodeRequest(r));
    return true;
  });
}
