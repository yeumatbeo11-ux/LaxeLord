import { ClientMessage } from "@laxelore/protocol/ids.js";
import type { ServerContext } from "../../core/context.js";
import { say } from "./service.js";
import { readChat } from "./wire.js";

export function register(ctx: ServerContext): void {
  ctx.on(ClientMessage.Chat, (s, r) => {
    const said = readChat(r);
    if (said) say(ctx, s, said);
  });
}
