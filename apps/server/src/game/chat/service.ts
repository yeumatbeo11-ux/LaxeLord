import { ChatType, type Chat } from "@laxelore/protocol/wire.js";
import type { ServerContext } from "../../core/context.js";
import { withinLimit, type Limit } from "../../core/rate.js";
import { CHAT_CHARS } from "../../core/select.js";
import type { GameSession } from "../../core/session.js";
import { announce } from "../../core/wire.js";
import { gmCommand } from "../gm/service.js";
import { partyOf } from "../party/index.js";
import { worldOf } from "../world/index.js";
import { chatFrame } from "./wire.js";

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

const allowed = (s: GameSession, global: boolean): boolean =>
  global ? withinLimit(s, "chat.global", GLOBAL) : withinLimit(s, "chat.local", LOCAL);

export async function say(ctx: ServerContext, s: GameSession, said: Chat): Promise<void> {
  const me = s.char;
  const text = clean(said.text);
  if (!me || !text || [...text].length > CHAT_CHARS) return;
  const { type } = said;
  const tell = (notice: string): void => s.send(announce(notice, ctx.enc));
  if (!allowed(s, type === ChatType.shout || type === ChatType.trade)) return tell(TEXT.tooFast);
  const frame = (target = "") => chatFrame({ objectId: me.id, type, sender: me.name, target, text }, ctx.enc);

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
      const to = ctx.inWorld(name);
      if (!to) return tell(`${name} is not online.`);
      const f = frame(to.char!.name);
      // The sender's client shows its own whisper only when it comes back.
      for (const o of new Set([s, to])) o.send(f);
      return;
    }
    case ChatType.shout:
    case ChatType.trade: {
      const f = frame();
      for (const o of ctx.online.values()) if (o.phase === "world") o.send(f);
      return;
    }
    case ChatType.party: {
      const members = partyOf(ctx).online(s);
      if (!members) return tell(TEXT.noParty);
      const f = frame();
      for (const o of members) o.send(f);
      return;
    }
    case ChatType.guild:
      return tell(TEXT.noGuild);
  }
}
