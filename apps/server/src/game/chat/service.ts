import { ChatType, type Chat } from "@laxelore/protocol/wire.js";
import type { ServerContext } from "../../core/context.js";
import { CHAT_CHARS } from "../../core/select.js";
import type { GameSession } from "../../core/session.js";
import { announce } from "../../core/wire.js";
import { gmCommand } from "../gm/service.js";
import { worldOf } from "../world/index.js";
import { chatFrame } from "./wire.js";

interface Limit {
  /** Messages in one go; after that one more every `everyMs`. */
  burst: number;
  everyMs: number;
}
export const LOCAL: Limit = { burst: 5, everyMs: 1_000 };
/** Shout and trade share it: each one goes to everybody online. */
export const GLOBAL: Limit = { burst: 2, everyMs: 10_000 };

/** Control characters, line breaks and marks that turn the direction of the text around them. */
const UNSEEN = /[\p{Cc}\u2028\u2029\u202A-\u202E\u2066-\u2069]/gu;
const COMMAND = /^[./]\p{L}/u;

/** The client translates these: they are in its server-text.ts, except `tooFast`. */
const TEXT = {
  noCommand: "You cannot do that now.",
  noParty: "You are in no party.",
  noGuild: "You are in no guild.",
  tooFast: "You are writing too fast. Please wait a moment.",
};

const clean = (text: string): string => text.replace(UNSEEN, "").trim();

function allowed(s: GameSession, global: boolean, now = performance.now()): boolean {
  const { burst, everyMs } = global ? GLOBAL : LOCAL;
  const used = s.state(global ? "chat.global" : "chat.local", () => ({ until: 0 }));
  const until = Math.max(now, used.until) + everyMs;
  if (until - now > burst * everyMs) return false;
  used.until = until;
  return true;
}

export async function say(ctx: ServerContext, s: GameSession, said: Chat): Promise<void> {
  const me = s.char;
  const text = clean(said.text);
  if (!me || !text || [...text].length > CHAT_CHARS) return;
  const { type } = said;
  const tell = (notice: string): void => s.send(announce(notice, ctx.enc));
  if (!allowed(s, type === ChatType.shout || type === ChatType.trade)) return tell(TEXT.tooFast);
  const frame = (target = "") => chatFrame({ objectId: me.id, type, sender: me.name, target, text }, ctx.enc);
  const inWorld = () => [...ctx.online.values()].filter((o) => o.phase === "world");

  switch (type) {
    case ChatType.normal: {
      // Never spoken aloud. The client sends ".word" as typed, and of "/word" only the GM commands.
      if (COMMAND.test(text)) return tell((await gmCommand(ctx, s, text)) ?? TEXT.noCommand);
      const w = worldOf(ctx);
      const v = w.viewer(s);
      if (v) w.emit(v.player, frame(), { self: true });
      return;
    }
    case ChatType.whisper: {
      const name = clean(said.target);
      if (!name) return;
      const to = inWorld().find((o) => o.char?.name.toLowerCase() === name.toLowerCase());
      if (!to) return tell(`${name} is not online.`);
      const f = frame(to.char!.name);
      // The sender's client shows its own whisper only when it comes back.
      for (const o of new Set([s, to])) o.send(f);
      return;
    }
    case ChatType.shout:
    case ChatType.trade: {
      const f = frame();
      for (const o of inWorld()) o.send(f);
      return;
    }
    case ChatType.party:
      return tell(TEXT.noParty);
    case ChatType.guild:
      return tell(TEXT.noGuild);
  }
}
