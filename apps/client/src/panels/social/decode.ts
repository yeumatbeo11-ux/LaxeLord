import type { Frame } from "@laxelore/protocol/framing.js";
import { Reader } from "@laxelore/protocol/reader.js";
import type { TextCodec } from "@laxelore/protocol/text-codec.js";
import { decodeMyCharacter, decodePlayer } from "@laxelore/protocol/wire.js";
import { GUILD_MESSAGE, parseGuildMessage, type GuildMessage } from "./guild-protocol.js";
import { parseItemLinksMessage, type ItemLinksMessage } from "./item-links.js";
import { FriendStatus, SocialMessage, type FriendStatusName, type Handshake } from "./protocol.js";
import { parseWorldMessage, type WorldMessage } from "./world-chat.js";

const SHORT_NAME = 20;
const LONG_NAME = 28;
const FRIEND_STRIDE = 30;
const MAX_FRIENDS = 25;
const MEMBER_STRIDE = 68;
const MAX_MEMBERS = 8;
const GUILD_MEMBER_STRIDE = 66;
const MAX_GUILD_MEMBERS = 10;
const TRADE_MONEY = 2;
const MONEY_SET = 1;
const WARP_SAME_MAP = 2;

export interface PartyMember {
  key: number;
  name: string;
  objectId: number;
  mapId: number;
  level: number;
  classId: number;
  state: "dead" | "offline" | "alive";
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  x: number;
  y: number;
}

export const readPartyMember = (r: Reader, at: number): PartyMember => {
  const state = r.u8(at + 39);
  return {
    key: r.u32(at),
    name: r.text(at + 4, SHORT_NAME),
    objectId: r.u32(at + 24),
    mapId: r.u16(at + 32),
    level: r.i16(at + 36),
    classId: r.u8(at + 38),
    state: state === 9 ? "dead" : state === 18 ? "offline" : "alive",
    hp: r.i16(at + 40),
    maxHp: r.i16(at + 42),
    mp: r.i16(at + 44),
    maxMp: r.i16(at + 46),
    x: r.f32(at + 52),
    y: r.f32(at + 56),
  };
};

export const STATUS_BY_CODE = new Map<number, FriendStatusName>(
  Object.entries(FriendStatus).flatMap(([name, code]) => (name === "online" ? [] : [[code, name as FriendStatusName]])),
);

export interface Friend {
  key: number;
  name: string;
  level: number;
  classId: number;
  mapId: number;
  status: FriendStatusName | undefined;
}

export const readFriend = (r: Reader, at: number): Friend => ({
  key: r.u32(at + 1),
  name: r.text(at + 5, SHORT_NAME),
  level: r.u8(at + 25),
  classId: r.u8(at + 26),
  mapId: r.u16(at + 27),
  status: STATUS_BY_CODE.get(r.u8(at + 29)),
});

export const readFriendList = (r: Reader, at: number): Friend[] =>
  r.list(at + 4, Math.min(r.u32(at), MAX_FRIENDS), FRIEND_STRIDE, (a) => readFriend(r, a));

export type FriendChange = "blocked" | "unblocked" | "added" | "removed" | "updated";

export const FRIEND_CHANGE: Record<number, FriendChange> = {
  1: "blocked",
  8: "blocked",
  2: "unblocked",
  3: "added",
  7: "added",
  9: "removed",
  4: "updated",
  5: "updated",
  6: "updated",
};

export interface RequestReply {
  result: number;
  subtype: number;
  keyA: number;
  nameA: string;
  keyB: number;
  nameB: string;
  arg: number;
  arg2: number;
}

export interface GuildInfoMember {
  key: number;
  name: string;
  title: string;
  master: boolean;
  classId: number;
  level: number;
  mapId: number;
  online: boolean;
}

export interface TradeItem {
  itemId: number;
  count: number;
  durability: number;
  intensify: number;
  quality: number;
  options: number[];
  text: string;
}

export type SocialEvent =
  | { t: "self"; objectId: number; key: number; name: string; classId: number; level: number; money: number }
  | { t: "playerSeen"; objectId: number; key: number; name: string; level: number; classId: number }
  | { t: "level"; objectId: number; level: number }
  | { t: "gone"; objectId: number }
  | { t: "mapChange" }
  | { t: "money"; total: number }
  | { t: "announce"; text: string }
  | { t: "chat"; objectId: number; type: number; sender: string; target: string; text: string }
  | { t: "handshake"; q: Required<Handshake> }
  | { t: "request"; q: RequestReply }
  | { t: "partyInfo"; partyId: number; loot: number; live: boolean; members: PartyMember[] }
  | { t: "partyMember"; member: PartyMember }
  | { t: "partyTarget"; from: number; on: boolean; objectId: number; mark?: true }
  | { t: "friendList"; friends: Friend[]; blocked: Friend[] }
  | { t: "friend"; change: FriendChange; friend: Friend }
  | { t: "guildMsg"; type: number; result: number; guildId: number; name: string }
  | { t: "guildInfo"; id: number; name: string; master: boolean; notice: string; members: GuildInfoMember[] }
  | { t: "duelStart"; opponentId: number }
  | { t: "duelEnd"; reason: number; winnerId: number }
  | { t: "duelInfo"; key: number; winRate: number; points: number; wins: number; losses: number; name: string }
  | { t: "tradeStart"; ok: boolean; partnerId: number }
  | { t: "tradeClosed"; code: number; who: number }
  | { t: "tradeLock"; locked: boolean; who: number }
  | { t: "tradeAccept"; accepted: boolean; who: number }
  | { t: "tradeMoney"; who: number; amount: number }
  | { t: "tradeItem"; who: number; bagSlot: number; slot: number; item: TradeItem }
  | { t: "tradeItemRemoved"; slot: number; who: number }
  | { t: "tradeError"; code: number }
  | WorldMessage
  | ItemLinksMessage
  | GuildMessage;

export function decodeSocialMessage(frame: Frame, encoding?: TextCodec): SocialEvent | null {
  const r = new Reader(frame, encoding);
  switch (frame.id) {
    case SocialMessage.initMChar: {
      const me = decodeMyCharacter(r);
      return {
        t: "self",
        objectId: me.charId,
        key: me.serial,
        name: me.name,
        classId: me.stats.classId,
        level: me.stats.level,
        money: me.stats.money,
      };
    }
    case SocialMessage.createPlayer:
    case SocialMessage.createPlayerPresent: {
      const { objectId, name, level, classId } = decodePlayer(r, frame.id === SocialMessage.createPlayer);
      return { t: "playerSeen", objectId, key: r.u32(952), name, level, classId };
    }
    case SocialMessage.updateLevel:
      return { t: "level", objectId: r.u32(8), level: r.u16(20) };
    case SocialMessage.destroyObject:
    case SocialMessage.hideObject:
      return { t: "gone", objectId: r.u32(16) };
    case SocialMessage.warp:
      return r.u16(26) === WARP_SAME_MAP ? null : { t: "mapChange" };
    case SocialMessage.updateMoney:
      return r.i32(16) === 0 && r.u32(24) === MONEY_SET ? { t: "money", total: r.i64(28) } : null;
    case SocialMessage.announce:
      return { t: "announce", text: r.freeText(16, r.size - 16, r.size - 16) };
    case SocialMessage.chat:
      return {
        t: "chat",
        objectId: r.u32(8),
        type: r.u32(16),
        sender: r.text(24, 32),
        target: r.text(56, 28),
        text: r.freeText(84, 64, r.size - 84),
      };
    case SocialMessage.handshake:
      return {
        t: "handshake",
        q: {
          result: r.u32(16),
          type: r.u32(20),
          senderKey: r.u32(24),
          senderName: r.text(28, LONG_NAME),
          targetKey: r.u32(56),
          targetName: r.text(60, LONG_NAME),
          stage: r.u32(88),
          bet: r.u32(92),
          flags: r.u32(96),
        },
      };
    case SocialMessage.request:
      return r.size < 96
        ? null
        : {
            t: "request",
            q: {
              result: r.u32(16),
              subtype: r.u32(20),
              keyA: r.u32(24),
              nameA: r.text(28, LONG_NAME),
              keyB: r.u32(56),
              nameB: r.text(60, LONG_NAME),
              arg: r.u32(88),
              arg2: r.u32(92),
            },
          };
    case SocialMessage.partyInfo:
      return {
        t: "partyInfo",
        partyId: r.u32(20),
        loot: r.u8(24),
        live: r.u8(25) === 1,
        members: r.list(28, Math.min(r.u32(16), MAX_MEMBERS), MEMBER_STRIDE, (a) => readPartyMember(r, a)),
      };
    case SocialMessage.rosterInfo:
      return r.i16(16) === 1120 ? { t: "partyMember", member: readPartyMember(r, 20) } : null;
    case SocialMessage.partyTarget:
      return {
        t: "partyTarget",
        from: r.u32(8),
        on: !!(r.u8(16) & 1),
        objectId: r.u32(17),
        ...(!!(r.u8(16) & 2) && { mark: true as const }),
      };
    case SocialMessage.friendList:
      return { t: "friendList", friends: readFriendList(r, 20), blocked: readFriendList(r, 774) };
    case SocialMessage.friendUpdate: {
      const change = FRIEND_CHANGE[r.u32(16)];
      return change ? { t: "friend", change, friend: readFriend(r, 24) } : null;
    }
    case SocialMessage.guild:
      return { t: "guildMsg", type: r.u32(20), result: r.u32(24), guildId: r.u32(28), name: r.text(32, SHORT_NAME) };
    case SocialMessage.guildInfo:
      return {
        t: "guildInfo",
        id: r.u32(20),
        name: r.text(24, 16),
        master: r.u8(40) === 1,
        notice: r.freeText(41, 60, 180),
        members: r
          .list(342, Math.min(r.u8(341), MAX_GUILD_MEMBERS), GUILD_MEMBER_STRIDE, (a) => ({
            key: r.u32(a + 20),
            name: r.text(a + 24, 16),
            title: r.text(a + 40, 20),
            master: r.u8(a + 60) === 1,
            classId: r.u8(a + 61),
            level: r.u8(a + 62),
            mapId: r.u16(a + 63),
            online: r.u8(a + 65) === 1,
          }))
          .filter((member) => member.key !== 0),
      };
    case SocialMessage.pvpStart:
      return { t: "duelStart", opponentId: r.u32(17) };
    case SocialMessage.pvpEnd:
      return { t: "duelEnd", reason: r.u32(16), winnerId: r.u32(20) };
    case SocialMessage.pvpInfo:
      return {
        t: "duelInfo",
        key: r.u32(16),
        winRate: r.i32(20),
        points: r.i32(24),
        wins: r.i32(28),
        losses: r.i32(32),
        name: r.text(36, 21),
      };
    case SocialMessage.tradeStart:
      return { t: "tradeStart", ok: r.u8(4) !== 0, partnerId: r.u32(5) };
    case SocialMessage.tradeClosed:
      return { t: "tradeClosed", code: r.i16(4), who: r.u32(6) };
    case SocialMessage.tradeLocked:
      return { t: "tradeLock", locked: r.i16(4) === 9, who: r.u32(6) };
    case SocialMessage.tradeAccepted:
      return { t: "tradeAccept", accepted: r.i16(4) === 11, who: r.u32(6) };
    case SocialMessage.tradeChanged: {
      const who = r.u32(11);
      return r.u32(7) === TRADE_MONEY
        ? { t: "tradeMoney", who, amount: r.u32(15) }
        : {
            t: "tradeItem",
            who,
            bagSlot: r.u16(4),
            slot: r.u8(6),
            item: {
              itemId: r.u32(15),
              count: r.u8(20),
              durability: r.u16(21),
              intensify: r.u8(23),
              quality: r.u8(24),
              options: r.list(25, 5, 2, (a) => r.u16(a)).filter((option) => option !== 0),
              text: r.text(59, 20),
            },
          };
    }
    case SocialMessage.tradeItemRemoved:
      return { t: "tradeItemRemoved", slot: r.u8(6), who: r.u32(7) };
    case SocialMessage.tradeMoneyRemoved:
      return { t: "tradeMoney", who: r.u32(7), amount: 0 };
    case SocialMessage.tradeError:
      return { t: "tradeError", code: r.i16(4) };
    case SocialMessage.worldChat:
      return parseWorldMessage(frame);
    case SocialMessage.itemLinks:
      return parseItemLinksMessage(frame);
    case GUILD_MESSAGE:
      return parseGuildMessage(frame);
    default:
      return null;
  }
}
