import { currentLanguage, dateTime, namespace } from "../../i18n/i18n.js";

const SERVER_TEXTS = {
  welcome: "Welcome to LaxeLore!",
  cannotDoNow: "You cannot do that now.",
  noGuildHelp: "You are in no guild. guild commands: .ginfo .ginvite name .gaccept .gkick name .gleave .gnotice text",
  noGuild: "You are in no guild.",
  noParty: "You are in no party.",
  notOnline: "{name} is not online.",
  guildHelp: "guild commands: .ginfo .ginvite name .gaccept .gkick name .gleave .gnotice text",
  guildNameLength: "A guild name has 1 to {n} characters.",
  guildNameSigns: "That guild name has too many signs. Choose a shorter one.",
  inGuildAlready: "You are in a guild already.",
  guildNameTaken: "That guild name is taken.",
  guildNotFounded: "The guild could not be founded. Please try again later.",
  betBack: "The bet could not be paid. Both have their own gold back.",
  guildLevel: "You need level {level} to found a guild.",
  guildCost: "Founding a guild costs {gold}.",
  guildDisbanded: "The guild {guild} was disbanded.",
  guildLeft: "You are no longer in the guild {guild}.",
  cannotBeRemoved: "{name} cannot be removed.",
  wasRemoved: "{name} was removed.",
  onlyMaster: "Only the guild master can do that.",
  guildFull: "The guild is full.",
  otherInGuild: "{name} is in a guild already.",
  guildInvite: "{name} invites you to the guild {guild}. Type .gaccept to join.",
  wasInvited: "{name} was invited.",
  noInvitation: "There is no open guild invitation.",
  guildJoined: "{name} joined the guild {guild}.",
  guildRankNo: "Your guild rank does not allow that.",
  guildPromoted: "{name} was promoted in the guild.",
  guildDemoted: "{name} was demoted in the guild.",
  guildTitleSet: "{name} has the guild title {title} now.",
  guildTitleGone: "{name} has no guild title any more.",
  guildNoticeSet: "{name} changed guild notice {n}.",
  guildNewMaster: "{name} is the new guild master.",
  guildWait: "You can join or found a guild again in {hours} hours.",
  guildWaitOne: "You can join or found a guild again in 1 hour.",
  guildDeclined: "{name} declined the guild invitation.",
  guildLeftBy: "{name} left the guild.",
  guildRemovedBy: "{name} removed {other} from the guild.",
  guildOtherWaits: "{name} left a guild not long ago and cannot join one yet.",
  guildRenamed: "Your guild {old} is now called {name}. Reason: {reason}",
  guildNoticeRemoved: "A game master removed the guild notice. Reason: {reason}",
  otherTrading: "That player is trading.",
  noDuelInTrade: "You cannot duel during a trade.",
  duelLevel: "Both players need a higher level for a duel.",
  otherNotNear: "That player is not near you.",
  otherBusy: "That player is busy.",
  tradeSpace: "Trade: not enough space in the bag.",
  tradeNoItem: "Trade: there is no such item.",
  tradeMoney: "Trade: not enough money.",
  tradeLocked: "Trade: a locked offer cannot be changed, and you can only accept when both offers are locked.",
  tradeHeavy: "Trade: too heavy to carry.",
  tradeCount: "Trade: not that many.",
  tradeSlot: "Trade: that slot cannot be used.",
  tradeMoved: "Trade: that item was moved or is offered already.",
  tradeNotPossible: "Trade: that is not possible.",
  nothingToCollect: "There is nothing left to collect.",
  somebodyCollects: "Somebody else is collecting that.",
  tooFar: "Too far away.",
  collectLevel: "You need level {level} to collect that.",
  noTool: "You lack the tool for that.",
  bagFull: "Your bag is full.",
  cannotCarry: "You cannot carry any more.",
  questCompleted: "Quest completed: {quest}",
  masterSays: "Game master: {text}",
  warning: "Warning from a game master: {reason}",
  muted: "You cannot chat for good. Reason: {reason}",
  mutedUntil: "You cannot chat until {time}. Reason: {reason}",
  unmuted: "You can chat again.",
  kicked: "You were disconnected by a game master. Reason: {reason}",
  closed: "Your account is closed for good. Reason: {reason}",
  closedUntil: "Your account is closed until {time}. Reason: {reason}",
  renamed: "Your character {old} is now called {name}. Reason: {reason}",
  reportHow: "Type: /report name what happened",
  reportNobody: "There is no player named {name}.",
  reportSelf: "You cannot report yourself.",
  reportTooMany: "You sent several reports already. Please try again later.",
  reportSupport: "The report could not be stored. Please write to support.",
  reportLater: "The report could not be stored. Please try again later.",
  reportThanks: "Thank you. Your report about {name} was stored; a person will look at it.",
  guildNameStaff: "That name is kept for the people who run the game.",
  translateHow: "Type .translate off to keep your chat away from the translation service, .translate on to allow it.",
  translateLater: "This could not be stored. Please try again later.",
  worldHow: "Type .world and your text to talk to everybody online, .world off to stop reading it.",
  translateShared: "Your chat may be translated for others again.",
  translateKept: "Your chat is no longer sent to the translation service.",
};

const serverText = namespace("server", SERVER_TEXTS);
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

let patterns: { key: keyof typeof SERVER_TEXTS; names: string[]; match: RegExp }[] | undefined;
const allPatterns = (): NonNullable<typeof patterns> =>
  (patterns ??= Object.entries(SERVER_TEXTS).map(([key, text]) => {
    const parts = text.split(/\{(\w+)\}/);
    return {
      key: key as keyof typeof SERVER_TEXTS,
      names: parts.filter((_p, i) => i % 2),
      match: RegExp(`^${parts.map((p, i) => (i % 2 ? "(.+?)" : escape(p))).join("")}$`, "s"),
    };
  }));

function recognize(text: string): { key: keyof typeof SERVER_TEXTS; params: Record<string, string> } | null {
  for (const { key, names, match } of allPatterns()) {
    const found = match.exec(text);
    if (found) return { key, params: Object.fromEntries(names.map((n, i) => [n, found[i + 1]!])) };
  }
  return null;
}

function localTime(text: string): string {
  const [, day, time] = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d) UTC$/.exec(text) ?? [];
  return day ? dateTime(new Date(`${day}T${time}Z`)) : text;
}

export function translateServerText(text: string): string {
  if (currentLanguage().code === "en") return text;
  const found = recognize(text);
  if (!found) return text;
  const { key, params } = found;
  return serverText(key, params.time ? { ...params, time: localTime(params.time) } : params);
}
