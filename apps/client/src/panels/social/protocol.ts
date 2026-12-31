import { DuelMessage, DuelRequest } from "@laxelore/protocol/duel.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { FriendMessage, FriendRequest } from "@laxelore/protocol/friends.js";
import { GuildFrame, encodeGuildAction } from "@laxelore/protocol/guild.js";
import {
  PartyMessage,
  PartyRequest,
  encodeHandshake,
  encodePartyTarget,
  encodeRequest,
  type Handshake,
  type RequestArgs,
} from "@laxelore/protocol/party.js";
import type { TextCodec } from "@laxelore/protocol/text-codec.js";
import { TRADE_START, TradeMessage } from "@laxelore/protocol/trade.js";
import { encodeChat } from "@laxelore/protocol/wire.js";
import { Writer } from "@laxelore/protocol/writer.js";

export { DuelEndReason } from "@laxelore/protocol/duel.js";
export { FriendStatus, type FriendStatusName } from "@laxelore/protocol/friends.js";
export { TradeResult } from "@laxelore/protocol/trade.js";
export { HandshakeResult, HandshakeStage, HandshakeType, LootRule, PARTY_MAX, type Handshake, type RequestArgs } from "@laxelore/protocol/party.js";

export const SocialMessage = {
  tradeError: TradeMessage.error,
  initMChar: 31021,
  createPlayer: 33501,
  createPlayerPresent: 33507,
  destroyObject: 33512,
  hideObject: 33511,
  updateLevel: 34026,
  announce: 34002,
  warp: 34003,
  updateMoney: 34013,
  request: PartyMessage.request,
  handshake: PartyMessage.handshake,
  chat: 34020,
  rosterInfo: PartyMessage.member,
  partyInfo: PartyMessage.info,
  pvpStart: DuelMessage.start,
  pvpEnd: DuelMessage.end,
  pvpInfo: DuelMessage.info,
  friendList: FriendMessage.list,
  friendUpdate: FriendMessage.update,
  partyTarget: PartyMessage.target,
  worldChat: 48140,
  itemLinks: 48150,
  guild: GuildFrame.action,
  guildInfo: GuildFrame.info,
  tradeStart: TradeMessage.start,
  tradeCancel: TradeMessage.cancel,
  tradeClosed: TradeMessage.closed,
  tradeLock: TradeMessage.lock,
  tradeLocked: TradeMessage.locked,
  tradeAccept: TradeMessage.accept,
  tradeAccepted: TradeMessage.accepted,
  tradeChange: TradeMessage.change,
  tradeChanged: TradeMessage.changed,
  tradeItemRemoved: TradeMessage.itemRemoved,
  tradeMoneyRemoved: TradeMessage.moneyRemoved,
} as const;

export const SocialRequest = {
  ...PartyRequest,
  ...FriendRequest,
  duelStart: DuelRequest.start,
  duelGiveUp: DuelRequest.giveUp,
  duelInfo: DuelRequest.info,
  tradeStart: TRADE_START,
} as const;

export const ChatType = { normal: 0, whisper: 1, party: 2, shout: 3, guild: 4, trade: 9, world: 20 } as const;

export class SocialWriter {
  encoding: TextCodec | undefined;
  open: () => boolean;
  chars: () => number | undefined;
  objectId = 0;

  constructor(encoding?: TextCodec, open: () => boolean = () => false, chars: () => number | undefined = () => undefined) {
    this.encoding = encoding;
    this.open = open;
    this.chars = chars;
  }

  handshake(h: Handshake): Frame {
    return { id: SocialMessage.handshake, body: encodeHandshake(this.objectId, h, this.encoding) };
  }

  request(subtype: number, args: RequestArgs = {}): Frame {
    return { id: SocialMessage.request, body: encodeRequest(this.objectId, subtype, args, this.encoding) };
  }

  partyTarget(on: boolean, objectId: number, mark = false): Frame {
    return { id: SocialMessage.partyTarget, body: encodePartyTarget({ from: this.objectId, on, objectId, mark }) };
  }

  guild(type: number, key: number, guildId: number, name = ""): Frame {
    return { id: SocialMessage.guild, body: encodeGuildAction(this.objectId, { key, type, result: 0, guildId, name }, this.encoding) };
  }

  chat(type: number, sender: string, target: string, text: string): Frame {
    return {
      id: SocialMessage.chat,
      body: encodeChat(this.objectId, type, sender, target, text, this.encoding, this.open(), this.chars()),
    };
  }

  /** A count of 0 takes back what is in that slot of the trade. */
  tradeItem(bagSlot: number, slot: number, count: number): Frame {
    return {
      id: SocialMessage.tradeChange,
      body: new Writer(21).u32(4, 1).u16(8, bagSlot).u8(10, slot).u16(11, count & 65535).u32(13, count).body,
    };
  }

  tradeMoney(amount: number): Frame {
    return { id: SocialMessage.tradeChange, body: new Writer(21).u32(4, 2).u16(11, amount & 65535).u32(13, amount).body };
  }

  tradeLock(locked: boolean): Frame {
    return { id: SocialMessage.tradeLock, body: Uint8Array.of(locked ? 9 : 10) };
  }

  tradeAccept(accepted: boolean): Frame {
    return { id: SocialMessage.tradeAccept, body: Uint8Array.of(accepted ? 11 : 12) };
  }

  tradeCancel(): Frame {
    return { id: SocialMessage.tradeCancel, body: new Uint8Array() };
  }
}
