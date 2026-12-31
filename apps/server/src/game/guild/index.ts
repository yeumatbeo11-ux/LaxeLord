import {
  GUILD_MESSAGE,
  GUILD_NAME,
  GuildActionType,
  GuildFrame,
  decodeGuildAction,
  decodeGuildRequest,
  encodeGuildMessage,
} from "@laxelore/protocol/guild.js";
import type { ServerContext } from "../../core/context.js";
import { guildOf } from "./service.js";

export { guildOf } from "./service.js";
export { BLESSING, TEXT, today } from "./data.js";

/** A notice of 60 characters, each written as \uXXXX pairs, is well below it. */
const MAX_REQUEST = 1024;

export function register(ctx: ServerContext): void {
  const guilds = guildOf(ctx);
  ctx.onEnterWorld((s) => {
    guilds.enter(s);
    // The client answers with "ready", and that with its guild.
    s.send(encodeGuildMessage({ t: "guildHello", name: GUILD_NAME }));
  });
  ctx.onLeaveWorld((s) => guilds.leave(s));
  ctx.onDeleteCharacter((charId) => guilds.forget(charId));
  ctx.onTick((_dt, now) => guilds.tick(now));

  ctx.on(GUILD_MESSAGE, async (s, _r, f) => {
    const request = f.body.length <= MAX_REQUEST && decodeGuildRequest(f);
    if (request) await guilds.request(s, request);
  });
  ctx.on(GuildFrame.action, async (s, r) => {
    const { type, guildId, name } = decodeGuildAction(r);
    if (type === GuildActionType.found) await guilds.request(s, { op: "found", text: name });
    else if (type === GuildActionType.leave) await guilds.quit(s, guildId);
  });
}
