import { formatArgs } from "../../i18n/i18n.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import {
  GUILD_INVITE_PATTERN,
  GUILD_MAX,
  GuildActionType,
  encodeGuildRequest,
  fitsName,
  hasRight,
  letterCount,
  type GuildRanks,
  type GuildRequest,
  type NameLimit,
} from "@laxelore/protocol/guild.js";
import type { TextCodec } from "@laxelore/protocol/text-codec.js";
import { translateServerText } from "../../app/server/server-text.js";
import { EMOTES } from "../../data/emotes.js";
import { clearGuildTags, setGuildTag } from "../../hud/guild-tags.js";
import { socialText } from "../../hud/social-strings.js";
import { itemLinkText } from "../items/item-link.js";
import { firstToDrop, isCombatKind, type ChatKind } from "./chat-filters.js";
import { parseChatInput } from "./chat-commands.js";
import type { ChatLine, Translation } from "./chat-lines.js";
import {
  decodeSocialMessage,
  type Friend,
  type GuildInfoMember,
  type PartyMember,
  type RequestReply,
  type SocialEvent,
} from "./decode.js";
import { enemies } from "./enemies.js";
import { encodeItemLinksMessage, type LinkedItem } from "./item-links.js";
import { applyLinkNames, plainLinkedText, type LinkSpan } from "./link-text.js";
import { NO_SIGNS, toggleSign, type PartySigns } from "./party-signs.js";
import {
  ChatType,
  DuelEndReason,
  FriendStatus,
  HandshakeResult,
  HandshakeStage,
  HandshakeType,
  LootRule,
  PARTY_MAX,
  SocialRequest,
  SocialWriter,
  TradeResult,
  type FriendStatusName,
  type Handshake,
  type RequestArgs,
} from "./protocol.js";
import { guildText } from "./texts.js";
import { TradeState } from "./trade-state.js";
import { encodeWorldRequest, type WorldMessage } from "./world-chat.js";

const ASK_MS = 6000;
const PROMPT_MS = 34000;
const RECENT_LINES = 12;
const ASK_AGAIN_MS = 12000;
const MAX_MONEY = 4294967295;

export const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export type HandshakeKind = keyof typeof HandshakeType;

export const HANDSHAKE_KIND = new Map(
  Object.entries(HandshakeType).map(([kind, type]) => [type as number, kind as HandshakeKind]),
);

const WORLD_HELLO_LEVEL = 10;

export type SocialTexts = typeof socialText;

export interface Player {
  objectId: number;
  key: number;
  name: string;
  level: number;
  classId: number;
}

export interface FoundPlayer {
  name: string;
  level: number;
  classId: number;
  objectId?: number;
}

export interface Me {
  objectId: number;
  key: number;
  name: string;
  classId: number;
}

export interface Party {
  id: number;
  leaderKey: number;
  loot: number;
  live: boolean;
  members: PartyMember[];
  marks: Map<number, number>;
  signs: PartySigns;
}

export interface Guild {
  id: number;
  name: string;
  master: boolean;
  notice: string;
  members: GuildInfoMember[];
}

export type Prompt =
  | { kind: HandshakeKind; q: Required<Handshake>; from: string; sinceMs: number; untilMs: number }
  | { kind: "guild"; from: string; guild: string; sinceMs: number; untilMs: number };

export interface Asking {
  kind: HandshakeKind;
  name: string;
  query: boolean;
  prompted: boolean;
  untilMs: number;
}

export interface ChatLink extends LinkedItem {
  name: string;
  find(): unknown;
}

export type SocialStoreEvent =
  | { t: "change" }
  | { t: "toast"; text: string }
  | { t: "line"; line: ChatLine }
  | { t: "wording"; line: ChatLine }
  | { t: "giveBack"; text: string; links?: ChatLink[] }
  | { t: "partyTarget"; from: number; objectId: number | null }
  | { t: "duel"; opponentId: number | null }
  | { t: "report"; name: string; reason: string }
  | { t: "emote"; id: number }
  | { t: "rest" }
  | { t: "said"; objectId: number; text: string }
  | { t: "world"; on: boolean };

export interface SocialStoreOptions {
  encoding?: TextCodec;
  openText?(): boolean;
  chatChars?(): number | undefined;
  strings?: Partial<SocialTexts>;
  on(event: SocialStoreEvent): void;
  send(message: Frame): void;
  now?(): number;
  itemName?(item: LinkedItem): string;
  refuses?(kind: string): boolean;
  ignore?: RegExp;
}

export type SocialAction = "invite" | "trade" | "duel" | "friend" | "block" | "guildInvite";

export class SocialStore {
  text: SocialTexts;
  me: Me | null = null;
  money = 0;
  players = new Map<number, Player>();
  party: Party | null = null;
  friends: Friend[] = [];
  blocked: Friend[] = [];
  status: FriendStatusName = "online";
  guild: Guild | null = null;
  ranks: GuildRanks | null = null;
  #guildJson = false;
  guildNameLimit: NameLimit | null = null;
  #noticesShown = false;
  guildProblem = "";
  prompt: Prompt | null = null;
  asking: Asking | null = null;
  duelSetup: string | null = null;
  duel: { opponentId: number; name: string } | null = null;
  trade: TradeState | null = null;
  lines: ChatLine[] = [];
  chatTab = "all";
  whisperTo = "";
  replyTo = "";
  world: { on: boolean; wait: number; level: number } | null = null;
  mostLinks = 0;
  #writer: SocialWriter;
  #o: SocialStoreOptions;
  #lineId = 0;
  #recent: (ChatLine | null)[] = [];
  #guildPending = false;
  #marked = 0;
  #level = 0;
  #worldAt = 0;
  #worldSaid: { text: string; links?: ChatLink[] } | null = null;
  #linkSaid: { text: string; links: ChatLink[] } | null = null;
  #links: Extract<SocialEvent, { t: "items" }> | null = null;
  #tradeWith = "";

  constructor(options: SocialStoreOptions) {
    this.#o = options;
    this.#writer = new SocialWriter(
      options.encoding,
      () => options.openText?.() === true,
      () => options.chatChars?.(),
    );
    this.text = { ...socialText, ...options.strings } as SocialTexts;
  }

  receive(message: Frame): boolean {
    let event: SocialEvent | null;
    try {
      event = decodeSocialMessage(message, this.#o.encoding);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      console.warn(`social: message ${message.id} is too short`);
      return false;
    }
    if (!event) return false;
    const handled = this.apply(event);
    this.#changed();
    return handled;
  }

  apply(event: SocialEvent): boolean {
    const { text } = this;
    switch (event.t) {
      case "self":
        this.#reset();
        clearGuildTags();
        this.me = { objectId: event.objectId, key: event.key, name: event.name, classId: event.classId };
        this.#level = event.level;
        this.money = event.money;
        this.#writer.objectId = event.objectId;
        break;
      case "playerSeen":
        // Its guild, if it has one, comes right after it.
        setGuildTag(event.objectId, "");
        this.players.set(event.objectId, {
          objectId: event.objectId,
          key: event.key,
          name: event.name,
          level: event.level,
          classId: event.classId,
        });
        break;
      case "level": {
        const player = this.players.get(event.objectId);
        if (player) player.level = event.level;
        else if (event.objectId === this.me?.objectId) this.#level = event.level;
        break;
      }
      case "gone":
        this.players.delete(event.objectId);
        break;
      case "mapChange":
        this.players.clear();
        this.prompt = this.asking = this.duelSetup = null;
        this.trade = null;
        break;
      case "money":
        this.money = event.total;
        break;
      case "announce":
        return this.#announced(event.text);
      case "chat":
        this.#chat(event);
        break;
      case "world":
      case "worldNo":
        this.#worldMessage(event);
        break;
      case "guildHello":
        this.#guildJson = true;
        this.guildNameLimit = event.name;
        this.guildAsk({ op: "ready" });
        break;
      case "guildTag":
        setGuildTag(event.id, event.name);
        break;
      case "guildRanks":
        if (this.guild?.id !== event.id) break;
        this.ranks = event;
        if (event.name) this.guild.name = event.name;
        if (!this.#noticesShown) for (const notice of event.notices) if (notice) this.addLine("system", guildText("noticeLine", notice));
        this.#noticesShown = true;
        break;
      case "links":
        if (this.mostLinks === 0) this.#send(encodeItemLinksMessage({ op: "ready" }));
        this.mostLinks = event.most;
        break;
      case "items":
        this.#links = event;
        break;
      case "linkNo":
        this.#system(itemLinkText("gone"), true);
        if (this.#linkSaid) this.#o.on({ t: "giveBack", ...this.#linkSaid });
        this.#linkSaid = this.#worldSaid = null;
        break;
      case "handshake":
        this.#handshake(event.q);
        break;
      case "request":
        this.#requestReply(event.q);
        break;
      case "partyInfo":
        this.#partyInfo(event);
        break;
      case "partyMember":
        this.#memberUpdate(event.member);
        break;
      case "partyTarget":
        if (!this.party) break;
        if (event.mark) {
          if (this.party.members.some((member) => member.objectId === event.from && member.key === this.party!.leaderKey)) {
            this.party.signs = toggleSign(this.party.signs, event.objectId, event.on);
          }
          break;
        }
        if (event.on) this.party.marks.set(event.from, event.objectId);
        else this.party.marks.delete(event.from);
        this.#o.on({ t: "partyTarget", from: event.from, objectId: event.on ? event.objectId : null });
        break;
      case "friendList":
        this.friends = event.friends;
        this.blocked = event.blocked;
        this.#sendStatus();
        break;
      case "friend":
        this.#friendChange(event);
        break;
      case "guildMsg":
        if (event.type === GuildActionType.found && event.result !== 0) {
          this.#guildPending = true;
          this.guildProblem = text.requestFailed;
        } else if (event.type === GuildActionType.leave && event.result === 0) {
          this.guild = this.ranks = null;
          this.#noticesShown = false;
        }
        break;
      case "guildInfo":
        if (this.ranks?.id !== event.id) this.ranks = null;
        this.guild = { id: event.id, name: event.name, master: event.master, notice: event.notice, members: event.members };
        this.guildProblem = "";
        this.#guildPending = false;
        break;
      case "duelStart": {
        const name = this.players.get(event.opponentId)?.name ?? "";
        this.duel = { opponentId: event.opponentId, name };
        this.#system(formatArgs(text.duelBegins, name), true);
        this.#o.on({ t: "duel", opponentId: event.opponentId });
        break;
      }
      case "duelEnd":
        this.duel = null;
        this.#system(this.#duelResult(event.reason, event.winnerId), true);
        this.#o.on({ t: "duel", opponentId: null });
        break;
      case "duelInfo":
        this.#system(formatArgs(text.duelInfo, event.name, event.wins, event.losses, event.winRate));
        break;
      case "tradeStart":
        if (!event.ok || !this.me) break;
        this.trade = new TradeState(event.partnerId, this.players.get(event.partnerId)?.name ?? this.#tradeWith, this.me.objectId);
        this.asking = this.prompt = null;
        break;
      case "tradeClosed": {
        const { trade } = this;
        this.trade = null;
        const said = this.#tradeResult(event.code, event.who, trade?.partnerName ?? "");
        if (said) this.#system(said, true);
        break;
      }
      case "tradeItem":
      case "tradeItemRemoved":
      case "tradeMoney":
      case "tradeLock":
      case "tradeAccept":
        this.trade?.apply(event);
        break;
      case "tradeError":
        this.trade?.apply(event);
        if (event.code === TradeResult.tooFar) this.#system(text.tradeTooFar, true);
    }
    return false;
  }

  get mayInviteToGuild(): boolean {
    return this.guild !== null && (this.ranks && this.me ? hasRight(this.ranks, this.me.key, "invite") : this.guild.master);
  }

  tick(): void {
    const now = this.#now();
    if (this.prompt && now >= this.prompt.untilMs) {
      this.prompt = null;
      this.#changed();
    }
    if (this.asking && now >= this.asking.untilMs) {
      const { name } = this.asking;
      this.cancelAsking();
      this.#system(formatArgs(this.text.noAnswer, name), true);
      this.#changed();
    }
  }

  get isLeader(): boolean {
    return this.party !== null && this.party.leaderKey === this.me?.key;
  }

  isFriend(name: string): boolean {
    return this.friends.some((friend) => sameName(friend.name, name));
  }

  isBlocked(name: string): boolean {
    return this.blocked.some((friend) => sameName(friend.name, name));
  }

  find(name: string): FoundPlayer | undefined {
    for (const player of this.players.values()) if (sameName(player.name, name)) return player;
    return (
      this.party?.members.find((member) => sameName(member.name, name)) ??
      this.guild?.members.find((member) => sameName(member.name, name)) ??
      this.friends.find((friend) => sameName(friend.name, name))
    );
  }

  problem(action: SocialAction, name: string): string | null {
    const { text } = this;
    const named = (format: string): string => formatArgs(format, name);
    if (!name) return text.nameNeeded;
    if (this.me && sameName(name, this.me.name)) return text.notSelf;
    if (action === "invite" || action === "trade" || action === "duel") {
      if (this.duel) return text.youDuel;
      if (this.trade) return text.youTrade;
      if (this.asking) return text.alreadyAsking;
      if (action === "invite") {
        return this.party
          ? this.party.members.some((member) => sameName(member.name, name))
            ? named(text.inYourParty)
            : this.isLeader
              ? this.party.members.length + 1 >= PARTY_MAX
                ? text.partyFull
                : null
              : text.notLeader
          : null;
      }
      return [...this.players.values()].some((player) => sameName(player.name, name)) ? null : named(text.notHere);
    }
    if (action === "guildInvite") {
      return this.guild
        ? this.guild.members.some((member) => sameName(member.name, name))
          ? named(text.inYourGuild)
          : this.mayInviteToGuild
            ? this.guild.members.length >= (this.ranks?.max ?? GUILD_MAX)
              ? text.guildFull
              : null
            : text.notMaster
        : text.noGuildYet;
    }
    if (action === "friend") return this.isFriend(name) ? named(text.alreadyFriend) : this.friends.length >= 25 ? text.friendsFull : null;
    return action === "block" && this.blocked.length >= 25 ? text.blockedFull : null;
  }

  act(action: SocialAction, rawName: string): boolean {
    const name = rawName.trim();
    const problem = this.problem(action, name);
    if (problem) {
      this.#o.on({ t: "toast", text: problem });
      return false;
    }
    switch (action) {
      case "invite":
        this.#ask("party", name);
        break;
      case "trade":
        this.#ask("trade", name);
        break;
      case "duel":
        this.#ask("duel", name, true);
        break;
      case "friend":
        this.#request(SocialRequest.friendAdd, { nameB: name });
        break;
      case "block":
        this.#request(SocialRequest.blockAdd, { nameB: name });
        break;
      case "guildInvite":
        this.#say(ChatType.normal, `.ginvite ${name}`);
    }
    this.#changed();
    return true;
  }

  challenge(bet: number, flags = bet > 0 ? 16 : 0): boolean {
    const name = this.duelSetup;
    const amount = Math.floor(bet);
    if (name === null) return false;
    if (!(amount >= 0) || amount > Math.min(this.money, MAX_MONEY)) {
      this.#o.on({ t: "toast", text: this.text.notEnoughMoney });
      return false;
    }
    this.duelSetup = null;
    this.#ask("duel", name, false, amount, flags);
    this.#changed();
    return true;
  }

  dropDuelSetup(): void {
    this.duelSetup = null;
    this.#changed();
  }

  cancelAsking(): void {
    const { asking } = this;
    if (!asking) return;
    this.asking = null;
    if (!asking.query) {
      this.#send(this.#writer.handshake({ type: HandshakeType[asking.kind], stage: HandshakeStage.cancel, targetName: asking.name }));
    }
    this.#changed();
  }

  answer(yes: boolean): void {
    const { prompt } = this;
    if (!prompt) return;
    this.prompt = null;
    if (prompt.kind === "trade") this.#tradeWith = prompt.from;
    if (prompt.kind === "guild" && !yes && this.#guildJson) this.guildAsk({ op: "decline" });
    if (prompt.kind === "guild") {
      if (yes) this.#say(ChatType.normal, ".gaccept");
    } else this.#reply(prompt.q, HandshakeStage.answer, yes ? HandshakeResult.none : HandshakeResult.declined);
    this.#changed();
  }

  kick(member: { key: number; name: string }): void {
    if (this.#leaderOnly()) this.#request(SocialRequest.partyKick, { keyB: member.key, nameB: member.name });
  }

  makeLeader(member: { key: number; name: string }): void {
    if (this.#leaderOnly()) this.#request(SocialRequest.partyLeader, { keyB: member.key, nameB: member.name });
  }

  setLoot(rule: number): void {
    if (this.#leaderOnly() && rule !== this.party!.loot) this.#request(SocialRequest.partyLoot, { arg: rule });
  }

  leaveParty(): void {
    if (this.party) this.#request(SocialRequest.partyLeave, { nameB: this.me?.name ?? "" });
    else this.#o.on({ t: "toast", text: this.text.noPartyYet });
  }

  markTarget(objectId: number | null): void {
    if (this.party && (objectId ?? 0) !== this.#marked) {
      this.#send(this.#writer.partyTarget(objectId !== null, objectId ?? this.#marked));
      this.#marked = objectId ?? 0;
    }
  }

  sign(objectId: number, on: boolean): void {
    if (this.party && this.isLeader) {
      this.#send(this.#writer.partyTarget(on, objectId, true));
      this.party.signs = toggleSign(this.party.signs, objectId, on);
      this.#changed();
    }
  }

  unsign(objectId: number): void {
    if (this.party) this.party.signs = toggleSign(this.party.signs, objectId, false);
  }

  setStatus(status: FriendStatusName): void {
    if (status !== this.status) {
      this.status = status;
      this.#sendStatus();
      this.#system(formatArgs(this.text.statusIs, this.statusName(status)));
      this.#changed();
    }
  }

  #sendStatus(): void {
    this.#request(SocialRequest.friendStatus, {
      keyA: this.me?.key ?? 0,
      nameA: this.me?.name ?? "",
      arg: FriendStatus[this.status],
    });
  }

  statusName(status: FriendStatusName): string {
    const { text } = this;
    return {
      online: text.online,
      eating: text.statusEating,
      inParty: text.statusParty,
      away: text.statusAway,
      rightBack: text.statusBack,
      busy: text.statusBusy,
    }[status];
  }

  removeFriend(friend: { key: number; name: string }): void {
    this.#request(SocialRequest.friendRemove, { keyB: friend.key, nameB: friend.name });
  }

  unblock(friend: { key: number; name: string }): void {
    this.#request(SocialRequest.blockRemove, { keyB: friend.key, nameB: friend.name });
  }

  foundGuild(rawName: string): boolean {
    const name = rawName.trim();
    const limit = this.guildNameLimit;
    const fine = limit ? letterCount(name) > 0 && fitsName(name, limit) : name !== "" && [...name].length <= 10 && this.fits(name, 15);
    this.guildProblem = fine ? "" : formatArgs(this.text.guildNameRule, limit?.letters ?? 10);
    if (fine && limit) this.guildAsk({ op: "found", text: name });
    else if (fine) this.#send(this.#writer.guild(GuildActionType.found, this.me?.key ?? 0, 0, name));
    this.#changed();
    return !this.guildProblem;
  }

  leaveGuild(): void {
    if (this.guild) this.#send(this.#writer.guild(GuildActionType.leave, this.me?.key ?? 0, this.guild.id));
  }

  guildAsk(request: GuildRequest): void {
    this.#send(encodeGuildRequest(request));
  }

  guildKick(name: string): void {
    this.#say(ChatType.normal, `.gkick ${name}`);
  }

  setGuildNotice(notice: string): void {
    this.#say(ChatType.normal, `.gnotice ${notice.trim()}`);
  }

  giveUpDuel(): void {
    if (this.duel) this.#request(SocialRequest.duelGiveUp);
  }

  offerItem(bagSlot: number, count: number, most: number): boolean {
    const { trade } = this;
    if (!trade || !Number.isInteger(count) || count < 1 || count > most) return false;
    if (trade.full) this.#o.on({ t: "toast", text: this.text.tradeSlotsFull });
    const slot = trade.place(bagSlot);
    return slot !== null && (this.#send(this.#writer.tradeItem(bagSlot, slot, count)), this.#changed(), true);
  }

  takeBack(slot: number): void {
    const good = this.trade?.mine.goods[slot];
    if (good && !this.trade!.mine.locked) this.#send(this.#writer.tradeItem(good.bagSlot, slot, 0));
  }

  offerMoney(amount: number): boolean {
    const { trade } = this;
    const whole = Math.floor(amount);
    if (!trade || trade.mine.locked) return false;
    if (!(whole >= 0) || whole > Math.min(this.money, MAX_MONEY)) {
      this.#o.on({ t: "toast", text: this.text.notEnoughMoney });
      return false;
    }
    if (whole !== trade.mine.money) this.#send(this.#writer.tradeMoney(whole));
    return true;
  }

  lockTrade(locked: boolean): void {
    if (this.trade && this.trade.mine.locked !== locked) this.#send(this.#writer.tradeLock(locked));
  }

  confirmTrade(): void {
    if (this.trade?.step === "confirm") this.#send(this.#writer.tradeAccept(true));
  }

  cancelTrade(): void {
    if (this.trade) this.#send(this.#writer.tradeCancel());
  }

  setChatTab(tab: string): void {
    this.chatTab = tab;
    this.#changed();
  }

  whisper(name: string): void {
    this.whisperTo = name;
    this.setChatTab("whisper");
  }

  fits(text: string, most: number): boolean {
    return this.#bytes(text) <= most;
  }

  cut(text: string, most = 63): string {
    const chars = [...text];
    for (; this.#bytes(chars.join("")) > most; ) chars.pop();
    return chars.join("");
  }

  get #most(): number {
    return (this.#o.openText?.() && this.#o.chatChars?.()) || 63;
  }

  left(text: string): number {
    return this.#most - (this.#o.openText?.() ? [...text].length : this.#bytes(text));
  }

  cutFree(text: string, most = this.#most): string {
    return this.#o.openText?.() ? [...text].slice(0, most).join("") : this.cut(text, most);
  }

  readWorld(on: boolean): void {
    if (this.world) this.#send(encodeWorldRequest({ op: "set", on }));
  }

  submit(raw: string, links: ChatLink[] = []): boolean {
    if (enemies.typed(raw)) return true;
    let input = parseChatInput(raw, this.chatTab, this.whisperTo, this.replyTo);
    const { text } = this;
    const linked =
      links.length > 0 &&
      links.length <= this.mostLinks &&
      input.t === "say" &&
      !input.text.startsWith(".") &&
      input.text.split("\uFFFC").length - 1 === links.length;
    if (links.length > 0 && !linked) {
      let index = 0;
      input = parseChatInput(
        raw.replaceAll("\uFFFC", () => links[index++]?.name ?? ""),
        this.chatTab,
        this.whisperTo,
        this.replyTo,
      );
    }
    switch (input.t) {
      case "say":
        if (input.type === ChatType.party && !this.party) {
          this.addLine("system", text.noPartyYet);
          break;
        }
        if (input.type === ChatType.guild && !this.guild) {
          this.addLine("system", text.noGuildYet);
          break;
        }
        if (input.type === ChatType.world) {
          if (!this.world) {
            this.addLine("system", formatArgs(text.unknownCommand, "/world"));
            break;
          }
          const wait = Math.ceil((this.#worldAt - this.#now()) / 1000);
          if (!this.world.on || wait > 0) {
            this.#worldNote(this.world.on ? formatArgs(text.worldWait, wait) : text.worldOff);
            this.#changed();
            return false;
          }
          this.#worldSaid = { text: raw, ...(linked && { links }) };
        }
        if (input.type === ChatType.whisper) this.whisperTo = input.target;
        if (linked) {
          this.#linkSaid = { text: raw, links };
          this.#send(
            encodeItemLinksMessage({
              op: "say",
              type: input.type,
              to: input.target,
              text: this.cutFree(input.text),
              links: links.map((link) => link.find()),
            }),
          );
        } else this.#say(input.type, input.text, input.target);
        break;
      case "problem":
        this.addLine("system", formatArgs(text[input.key], input.arg ?? ""));
        break;
      case "leaveParty":
        this.leaveParty();
        break;
      case "report":
        this.#o.on({ t: "report", name: input.name, reason: input.reason });
        break;
      case "giveUp":
        this.giveUpDuel();
        break;
      case "duelInfo":
        this.#request(SocialRequest.duelInfo, { nameB: this.#shortName(input.name || (this.me?.name ?? "")) });
        break;
      case "readWorld":
        if (this.world) this.readWorld(input.on);
        else this.addLine("system", formatArgs(text.unknownCommand, "/world"));
        break;
      case "emote":
        this.#o.on({ t: "emote", id: input.id });
        break;
      case "rest":
        this.#o.on({ t: "rest" });
        break;
      case "help":
        if (!input.emotesOnly) {
          for (const line of [text.helpTalk, ...(this.world ? [text.helpWorld] : []), text.helpPlayers, text.helpOther, text.helpRest]) {
            this.addLine("system", line);
          }
        }
        this.addLine("system", formatArgs(text.helpEmotes, EMOTES.map((emote) => `/${emote.command}`).join(" ")));
        break;
      case "nothing":
        break;
      default:
        this.act(input.t, input.name);
    }
    this.#changed();
    return true;
  }

  addLine(kind: ChatKind, text: string, sender = "", remember = false, speaker?: number, links?: LinkSpan[]): void {
    const line: ChatLine = {
      id: ++this.#lineId,
      kind,
      sender,
      text,
      ...(speaker !== undefined && { speaker }),
      ...(links?.length && { links }),
    };
    if (remember) this.#remember(line);
    this.lines.push(line);
    const drop = firstToDrop(this.lines, line, (each) => isCombatKind(each.kind));
    if (drop) this.lines.splice(this.lines.indexOf(drop), 1);
    this.#o.on({ t: "line", line });
  }

  #now(): number {
    return this.#o.now?.() ?? performance.now();
  }

  #changed(): void {
    this.#o.on({ t: "change" });
  }

  #send(message: Frame): void {
    this.#o.send(message);
  }

  #request(subtype: number, args: RequestArgs = {}): void {
    this.#send(this.#writer.request(subtype, args));
  }

  #remember(line: ChatLine | null): void {
    if (this.#recent.push(line) > RECENT_LINES) this.#recent.shift();
  }

  tag(id: number, count = 1, ask = false): void {
    const lines = this.#recent.slice(-count).filter((line): line is ChatLine => line !== null);
    if (lines.length !== count || lines.some((line) => line.tr || (count > 1 && line.kind !== "notice"))) return;
    const translation: Translation = { id, lines, text: null, from: "", original: false, ask: ask ? "can" : null };
    for (const line of lines) line.tr = translation;
    if (ask) this.#reword(translation);
  }

  translated(id: number, text: string | null, from: string, spans?: [number, number][]): void {
    const translation = this.lines.findLast((line) => line.tr?.id === id)?.tr;
    if (!translation || (text === null && translation.ask === null)) return;
    if (text === null) translation.ask = "none";
    else {
      const { links } = translation.lines[0]!;
      const { itemName } = this.#o;
      const named =
        links &&
        spans &&
        itemName &&
        applyLinkNames(
          text,
          spans,
          links.map((link) => link.item),
          itemName,
        );
      [translation.text, translation.from, translation.ask] = [named ? named.text : text, from, null];
      if (named) translation.links = named.links;
    }
    this.#reword(translation);
  }

  turn({ tr }: ChatLine): void {
    if (tr && tr.text !== null) {
      tr.original = !tr.original;
      this.#reword(tr);
    }
  }

  asks({ tr }: ChatLine): boolean {
    if (tr?.ask !== "can") return false;
    tr.ask = "busy";
    this.#reword(tr);
    setTimeout(() => {
      if (tr.ask === "busy") {
        tr.ask = "can";
        this.#reword(tr);
      }
    }, ASK_AGAIN_MS);
    return true;
  }

  #reword(translation: Translation): void {
    for (const line of translation.lines) this.#o.on({ t: "wording", line });
  }

  #say(type: number, text: string, target = ""): void {
    this.#send(this.#writer.chat(type, this.me?.name ?? "", target, this.cutFree(text)));
  }

  #bytes(text: string): number {
    return [...text].reduce((sum, char) => sum + (char < "\x80" ? 1 : 2), 0);
  }

  #system(text: string, toast = false): void {
    this.addLine("system", text);
    if (toast) this.#o.on({ t: "toast", text });
  }

  #leaderOnly(): boolean {
    if (this.isLeader) return true;
    this.#o.on({ t: "toast", text: this.text.notLeader });
    return false;
  }

  #reset(): void {
    if (this.duel) this.#o.on({ t: "duel", opponentId: null });
    this.players.clear();
    this.ranks = null;
    this.#noticesShown = false;
    this.party = this.guild = this.prompt = this.asking = this.duelSetup = this.duel = null;
    this.friends = [];
    this.blocked = [];
    this.status = "online";
    this.guildProblem = this.whisperTo = this.replyTo = "";
    this.#guildPending = false;
    this.#marked = 0;
    this.lines.length = 0;
    this.chatTab = "all";
    this.trade = null;
  }

  #ask(kind: HandshakeKind, name: string, query = false, bet = 0, flags = 0): void {
    this.asking = { kind, name, query, prompted: false, untilMs: this.#now() + ASK_MS };
    this.#send(
      this.#writer.handshake({
        type: HandshakeType[kind],
        stage: query ? HandshakeStage.duelQuery : HandshakeStage.ask,
        targetName: this.#shortName(name),
        bet,
        flags,
      }),
    );
  }

  #shortName(name: string): string {
    return this.cut(name, 19);
  }

  #reply(q: Handshake, stage: number, result: number): void {
    this.#send(this.#writer.handshake({ ...q, stage, result }));
  }

  #handshake(q: Required<Handshake>): void {
    const kind = HANDSHAKE_KIND.get(q.type);
    const { asking, prompt } = this;
    if (!kind) {
      if (q.stage === HandshakeStage.ask) this.#reply(q, HandshakeStage.answer, HandshakeResult.declined);
      return;
    }
    switch (q.stage) {
      case HandshakeStage.ask: {
        const refusal = this.trade
          ? HandshakeResult.trading
          : prompt || asking || this.duelSetup !== null
            ? HandshakeResult.busy
            : this.#o.refuses?.(kind)
              ? HandshakeResult.optionOff
              : kind === "party" && this.party
                ? HandshakeResult.hasParty
                : HandshakeResult.none;
        if (refusal) {
          this.#reply(q, HandshakeStage.answer, refusal);
          return;
        }
        const now = this.#now();
        this.prompt = { kind, q, from: q.senderName, sinceMs: now, untilMs: now + PROMPT_MS };
        this.#reply(q, HandshakeStage.prompted, HandshakeResult.none);
        return;
      }
      case HandshakeStage.cancel:
        if (prompt && prompt.kind === kind) {
          this.prompt = null;
          this.#system(formatArgs(this.text.askWithdrawn, prompt.from));
        }
        return;
    }
    if (!asking || asking.kind !== kind || (q.targetName && !sameName(q.targetName, asking.name))) return;
    if (q.stage === HandshakeStage.prompted) {
      asking.prompted = true;
      asking.untilMs = this.#now() + PROMPT_MS;
    } else if (q.stage === (asking.query ? HandshakeStage.duelQueryAnswer : HandshakeStage.answer)) {
      this.asking = null;
      if (kind === "trade") this.#tradeWith = asking.name;
      if (q.result === HandshakeResult.none) {
        if (asking.query) this.duelSetup = asking.name;
        else {
          this.#request(
            kind === "party" ? SocialRequest.partyJoin : kind === "trade" ? SocialRequest.tradeStart : SocialRequest.duelStart,
            { keyA: q.senderKey, nameA: q.senderName, keyB: q.targetKey, nameB: q.targetName, arg: q.bet, arg2: q.flags },
          );
        }
      } else this.#refused(kind, q.result, asking.name);
    }
  }

  #refused(kind: HandshakeKind, result: number, name: string): void {
    const { text } = this;
    if (
      result === HandshakeResult.trading ||
      result === HandshakeResult.levelTooLow ||
      (kind === "trade" && ([HandshakeResult.notFound, HandshakeResult.busy, HandshakeResult.inDuel] as number[]).includes(result))
    ) {
      return;
    }
    const declined = { party: text.refusedParty, trade: text.refusedTrade, duel: text.refusedDuel };
    const why: Record<number, string> = {
      [HandshakeResult.declined]: declined[kind],
      [HandshakeResult.notFound]: kind === "duel" ? text.notHere : text.notOnline,
      [HandshakeResult.hasParty]: text.hasParty,
      [HandshakeResult.busy]: text.busy,
      [HandshakeResult.inDuel]: text.inDuel,
      [HandshakeResult.optionOff]: text.refusesAll,
    };
    this.#system(formatArgs(why[result] ?? declined[kind], name), true);
  }

  #requestReply(q: RequestReply): void {
    const { text, party, me } = this;
    if (q.result !== 0) {
      if (
        ([SocialRequest.friendAdd, SocialRequest.blockAdd, SocialRequest.friendRemove, SocialRequest.blockRemove, SocialRequest.duelInfo] as number[]).includes(
          q.subtype,
        )
      ) {
        this.#system(formatArgs(text.listRefused, q.nameB), true);
      } else if (([SocialRequest.partyJoin, SocialRequest.duelStart, SocialRequest.tradeStart] as number[]).includes(q.subtype)) {
        this.#system(text.requestFailed, true);
      }
      return;
    }
    if (!party) return;
    const aboutMe = q.keyB === me?.key;
    const name = q.nameB || party.members.find((member) => member.key === q.keyB)?.name || "";
    switch (q.subtype) {
      case SocialRequest.partyLoot:
        party.loot = q.arg & 255;
        this.#system(formatArgs(text.lootIs, this.lootName(party.loot)));
        break;
      case SocialRequest.partyKick:
      case SocialRequest.partyLeave: {
        const kicked = q.subtype === SocialRequest.partyKick;
        if (aboutMe) {
          this.#leftParty();
          this.#system(kicked ? text.youKicked : text.youLeft, true);
          break;
        }
        const member = party.members.find((m) => m.key === q.keyB);
        party.members = party.members.filter((m) => m !== member);
        if (member) party.marks.delete(member.objectId);
        this.#system(formatArgs(kicked ? text.kicked : text.left, name));
        break;
      }
      case SocialRequest.partyLeader:
        party.leaderKey = q.keyB;
        this.#system(aboutMe ? text.youLead : formatArgs(text.newLeader, name), aboutMe);
        break;
      case SocialRequest.partyDisbanded:
        this.#leftParty();
        this.#system(text.disbanded, true);
    }
  }

  #leftParty(): void {
    this.party = null;
    this.#marked = 0;
  }

  lootName(rule: number): string {
    return rule === LootRule.random ? this.text.lootRandom : rule === LootRule.inTurn ? this.text.lootTurn : this.text.lootFree;
  }

  #partyInfo(event: Extract<SocialEvent, { t: "partyInfo" }>): void {
    const others = event.members.filter((member) => member.key !== this.me?.key);
    const { text } = this;
    if (!this.party) {
      this.party = {
        id: event.partyId,
        leaderKey: event.members[0]?.key ?? 0,
        loot: event.loot,
        live: event.live,
        members: others,
        marks: new Map(),
        signs: NO_SIGNS,
      };
      this.#system(text.youJoined, true);
    } else {
      for (const member of others) {
        if (this.#memberUpdate(member)) continue;
        this.party.members.push(member);
        this.#system(formatArgs(text.joined, member.name));
        if (this.isLeader) {
          for (const sign of [this.party.signs.first, this.party.signs.second]) {
            if (sign) this.#send(this.#writer.partyTarget(true, sign, true));
          }
        }
      }
    }
  }

  moveMember(member: { key: number }, step: number): void {
    const members = this.party?.members ?? [];
    const from = members.findIndex((m) => m.key === member.key);
    const to = from + step;
    if (from >= 0 && to >= 0 && to < members.length) [members[from], members[to]] = [members[to]!, members[from]!];
  }

  #memberUpdate(member: PartyMember): boolean {
    const index = this.party?.members.findIndex((m) => m.key === member.key) ?? -1;
    if (index < 0) return false;
    const before = this.party!.members[index]!.state;
    if (before === "offline" && member.state !== "offline") this.#system(formatArgs(this.text.memberOnline, member.name));
    else if (before === "alive" && member.state === "dead") this.#system(formatArgs(this.text.memberDied, member.name));
    else if (before !== "offline" && member.state === "offline") this.#system(formatArgs(this.text.memberOffline, member.name));
    this.party!.members[index] = member;
    return true;
  }

  #friendChange({ change, friend }: Extract<SocialEvent, { t: "friend" }>): void {
    const { text } = this;
    const withIt = (list: Friend[]): Friend[] => [...list.filter((f) => f.key !== friend.key), friend];
    const without = (list: Friend[]): Friend[] => list.filter((f) => f.key !== friend.key);
    const tell = (format: string): void => this.#system(formatArgs(format, friend.name));
    switch (change) {
      case "added":
        this.friends = withIt(this.friends);
        tell(text.friendAdded);
        break;
      case "removed":
        this.friends = without(this.friends);
        tell(text.friendRemoved);
        break;
      case "blocked":
        this.blocked = withIt(this.blocked);
        tell(text.blockedNow);
        break;
      case "unblocked":
        this.blocked = without(this.blocked);
        tell(text.unblockedNow);
        break;
      case "updated": {
        const known = this.friends.find((f) => f.key === friend.key);
        if (known && known.mapId === 0 && friend.mapId !== 0) tell(text.friendOnline);
        const replace = (list: Friend[]): Friend[] => list.map((f) => (f.key === friend.key ? friend : f));
        this.friends = replace(this.friends);
        this.blocked = replace(this.blocked);
      }
    }
  }

  #announced(raw: string): boolean {
    this.#guildPending &&= ((this.guildProblem = translateServerText(raw)), false);
    const invite = GUILD_INVITE_PATTERN.exec(raw);
    if (invite && this.#o.refuses?.("guild")) {
      this.#remember(null);
      return true;
    }
    if (invite && !this.prompt && !this.trade) {
      const now = this.#now();
      this.prompt = { kind: "guild", from: invite[1]!, guild: invite[2]!, sinceMs: now, untilMs: now + PROMPT_MS };
      this.#remember(null);
      return true;
    }
    if (this.#o.ignore?.test(raw)) {
      this.#remember(null);
      return true;
    }
    const text = translateServerText(raw);
    this.addLine("notice", text, "", text === raw);
    if (text !== raw) this.#remember(null);
    return false;
  }

  #chat(event: Extract<SocialEvent, { t: "chat" }>): void {
    const links = this.#links?.speaker === event.objectId ? this.#links : null;
    const { itemName } = this.#o;
    this.#links = null;
    const { text, links: spans } =
      links && itemName ? applyLinkNames(event.text, links.at, links.items, itemName) : { text: event.text, links: [] };
    if (event.type === ChatType.whisper) {
      if (this.me && sameName(event.sender, this.me.name)) this.addLine("whisperTo", text, event.target, true, undefined, spans);
      else if (this.#o.refuses?.("whisper")) this.#remember(null);
      else {
        this.replyTo = event.sender;
        this.whisperTo ||= event.sender;
        this.addLine("whisperFrom", text, event.sender, true, undefined, spans);
      }
      return;
    }
    const kind =
      (
        {
          [ChatType.party]: "party",
          [ChatType.shout]: "shout",
          [ChatType.guild]: "guild",
          [ChatType.trade]: "trade",
          [ChatType.world]: "world",
        } as Record<number, ChatKind>
      )[event.type] ?? "normal";
    const mine = this.me && sameName(event.sender, this.me.name) ? this.me : undefined;
    const speaker =
      event.type !== ChatType.normal || this.isBlocked(event.sender)
        ? undefined
        : (mine ?? [...this.players.values()].find((player) => sameName(player.name, event.sender)));
    this.addLine(kind, text, event.sender, true, speaker?.objectId, spans);
    if (kind === "world" && mine) {
      this.#worldSaid = null;
      this.#worldAt = this.#now() + (this.world?.wait ?? 0) * 1000;
    }
    if (speaker) this.#o.on({ t: "said", objectId: speaker.objectId, text: plainLinkedText(text, spans) });
  }

  #worldNote(text: string): void {
    this.addLine("worldNote", text);
    this.#o.on({ t: "toast", text });
  }

  #worldMessage(event: WorldMessage): void {
    const { text } = this;
    if (event.t === "world") {
      const before = this.world;
      this.world = { on: event.on, wait: event.wait, level: event.level };
      this.#worldAt = this.#now() + event.left * 1000;
      if (before) {
        if (before.on !== event.on) this.#system(event.on ? text.worldIsOn : text.worldOff);
      } else {
        this.#send(encodeWorldRequest({ op: "ready" }));
        if (event.on && this.#level < WORLD_HELLO_LEVEL) this.addLine("system", text.worldHello);
      }
      this.#o.on({ t: "world", on: event.on });
    } else {
      if (event.why === "wait") this.#worldAt = this.#now() + event.left * 1000;
      if (event.why === "off" && this.world) this.world.on = false;
      this.#worldNote(
        {
          wait: formatArgs(text.worldWait, event.left),
          same: formatArgs(text.worldSame, event.left),
          level: formatArgs(text.worldLevel, event.level),
          off: text.worldOff,
        }[event.why],
      );
      if (this.#worldSaid !== null) this.#o.on({ t: "giveBack", ...this.#worldSaid });
      this.#worldSaid = null;
    }
  }

  #duelResult(reason: number, winnerId: number): string {
    const { text } = this;
    const won = winnerId === this.me?.objectId;
    return winnerId === 0
      ? text.duelDraw
      : reason === DuelEndReason.leftArea
        ? won
          ? text.duelWonLeft
          : text.duelLostLeft
        : reason === DuelEndReason.offline
          ? won
            ? text.duelWonOffline
            : text.duelLost
          : reason === DuelEndReason.gaveUp
            ? won
              ? text.duelWonGaveUp
              : text.duelLostGaveUp
            : won
              ? text.duelWon
              : text.duelLost;
  }

  #tradeResult(code: number, who: number, partner: string): string {
    const { text } = this;
    return code === TradeResult.completed
      ? text.tradeDone
      : code === TradeResult.cancelled
        ? text.tradeCancelled
        : code === TradeResult.tooFar
          ? text.tradeTooFar
          : code === TradeResult.cancelledBy
            ? who === this.me?.objectId
              ? text.tradeYouCancelled
              : formatArgs(text.tradeCancelledBy, partner)
            : "";
  }
}

