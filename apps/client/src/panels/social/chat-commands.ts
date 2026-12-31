import { emoteByCommand } from "../../data/emotes.js";
import { ChatType } from "./protocol.js";

export const SAY_COMMANDS: Record<string, number> = {
  p: ChatType.party,
  party: ChatType.party,
  s: ChatType.shout,
  shout: ChatType.shout,
  g: ChatType.guild,
  guild: ChatType.guild,
  t: ChatType.trade,
  world: ChatType.world,
  wo: ChatType.world,
};

export const TYPE_OF_TAB: Record<string, number> = {
  all: ChatType.normal,
  world: ChatType.world,
  party: ChatType.party,
  guild: ChatType.guild,
  whisper: ChatType.whisper,
  trade: ChatType.trade,
  shout: ChatType.shout,
  combat: ChatType.normal,
};

export const NAME_COMMANDS = {
  invite: "invite",
  trade: "trade",
  duel: "duel",
  friend: "friend",
  reject: "block",
  block: "block",
} as const;

/** The server answers these and decides who may use them: COMMANDS in its game/gm/service.ts. */
const GM_COMMANDS = new Set(["tp", "give", "gold", "level", "spawn", "mount", "heal"]);

export type NameCommand = (typeof NAME_COMMANDS)[keyof typeof NAME_COMMANDS];

export type ChatProblem = "whisperWho" | "noReply" | "nameNeeded" | "unknownCommand";

export type ChatInput =
  | { t: "nothing" }
  | { t: "say"; type: number; target: string; text: string }
  | { t: "problem"; key: ChatProblem; arg?: string }
  | { t: "readWorld"; on: boolean }
  | { t: "report"; name: string; reason: string }
  | { t: "leaveParty" }
  | { t: "giveUp" }
  | { t: "duelInfo"; name: string }
  | { t: "help"; emotesOnly: boolean }
  | { t: "rest" }
  | { t: "emote"; id: number }
  | { t: NameCommand; name: string };

export function parseChatInput(raw: string, tab: string, whisperTo: string, replyTo: string): ChatInput {
  const text = raw.trim();
  if (!text) return { t: "nothing" };
  if (text.startsWith(".")) return { t: "say", type: ChatType.normal, target: "", text };
  if (!text.startsWith("/")) {
    return tab === "whisper" && !whisperTo
      ? { t: "problem", key: "whisperWho" }
      : { t: "say", type: TYPE_OF_TAB[tab]!, target: tab === "whisper" ? whisperTo : "", text };
  }
  const [, word = "", rest = ""] = /^\/(\S*)\s*(.*)$/s.exec(text)!;
  const command = word.toLowerCase();
  if (command === "world" && /^o(n|ff)$/i.test(rest.trim())) return { t: "readWorld", on: rest.trim().toLowerCase() === "on" };
  if (Object.hasOwn(SAY_COMMANDS, command)) {
    return rest ? { t: "say", type: SAY_COMMANDS[command]!, target: "", text: rest } : { t: "nothing" };
  }
  if (command === "w" || command === "whisper") {
    const [, name = "", said = ""] = /^(\S*)\s*(.*)$/s.exec(rest)!;
    return name && said ? { t: "say", type: ChatType.whisper, target: name, text: said } : { t: "problem", key: "whisperWho" };
  }
  if (command === "r") {
    return replyTo
      ? rest
        ? { t: "say", type: ChatType.whisper, target: replyTo, text: rest }
        : { t: "nothing" }
      : { t: "problem", key: "noReply" };
  }
  if (command === "report") {
    const [, name = "", reason = ""] = /^(\S*)\s*(.*)$/s.exec(rest)!;
    return name ? { t: "report", name, reason } : { t: "problem", key: "nameNeeded" };
  }
  if (command === "leave") return { t: "leaveParty" };
  if (command === "giveup") return { t: "giveUp" };
  if (command === "duelinfo") return { t: "duelInfo", name: rest.trim() };
  if (command === "help" || command === "emotes" || command === "emote") return { t: "help", emotesOnly: command !== "help" };
  if (command === "rest" || command === "sit") return { t: "rest" };
  if (GM_COMMANDS.has(command)) return { t: "say", type: ChatType.normal, target: "", text };
  const emote = emoteByCommand(command);
  if (emote) return { t: "emote", id: emote.id };
  const named = Object.hasOwn(NAME_COMMANDS, command) ? NAME_COMMANDS[command as keyof typeof NAME_COMMANDS] : undefined;
  return named
    ? rest
      ? { t: named, name: rest }
      : { t: "problem", key: "nameNeeded" }
    : { t: "problem", key: "unknownCommand", arg: `/${word}` };
}
