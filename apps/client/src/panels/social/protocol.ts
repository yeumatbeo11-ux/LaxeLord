import type { Frame } from "@laxelore/protocol/framing.js";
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
import { encodeChat } from "@laxelore/protocol/wire.js";
import { Writer } from "@laxelore/protocol/writer.js";

export { HandshakeResult, HandshakeStage, HandshakeType, LootRule, PARTY_MAX, type Handshake, type RequestArgs } from "@laxelore/protocol/party.js";

export const SocialMessage = {
  tradeError: 9201,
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
  pvpStart: 34039,
  pvpEnd: 34040,
  pvpInfo: 34041,
  friendList: 34070,
  friendUpdate: 34071,
  partyTarget: PartyMessage.target,
  worldChat: 48140,
  itemLinks: 48150,
  guild: 304500,
  guildInfo: 304501,
  tradeStart: 305004,
  tradeCancel: 305006,
  tradeClosed: 305007,
  tradeLock: 305008,
  tradeLocked: 305009,
  tradeAccept: 305010,
  tradeAccepted: 305011,
  tradeChange: 305012,
  tradeChanged: 305013,
  tradeItemRemoved: 305014,
  tradeMoneyRemoved: 305015,
} as const;

export const SocialRequest = {
  ...PartyRequest,
  friendAdd: 1201,
  friendRemove: 1202,
  blockAdd: 1203,
  blockRemove: 1204,
  friendStatus: 1206,
  duelStart: 3050,
  duelGiveUp: 3051,
  duelInfo: 3052,
  tradeStart: 3100,
} as const;

export const FriendStatus = { online: 15, eating: 14, inParty: 13, away: 12, rightBack: 11, busy: 10 } as const;
export type FriendStatusName = keyof typeof FriendStatus;

export const ChatType = { normal: 0, whisper: 1, party: 2, shout: 3, guild: 4, trade: 9, world: 20 } as const;

export const TradeResult = {
  completed: 0,
  cancelled: 4,
  partnerSpace: 5,
  noItem: 6,
  notEnoughMoney: 7,
  notAccepting: 8,
  tooFar: 14,
  tooHeavy: 15,
  quantity: 19,
  slot: 20,
  moved: 21,
  invalid: 22,
  cancelledBy: 24,
  failed: 100,
} as const;

export const DuelEndReason = { normal: 340, leftArea: 341, offline: 342, gaveUp: 344 } as const;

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
    return { id: SocialMessage.guild, body: this.writer(52).u32(16, key).u32(20, type).u32(28, guildId).text(32, 20, name).body };
  }

  chat(type: number, sender: string, target: string, text: string): Frame {
    return {
      id: SocialMessage.chat,
      body: encodeChat(this.objectId, type, sender, target, text, this.encoding, this.open(), this.chars()),
    };
  }

  tradeItem(bagSlot: number, count: number, itemId: number): Frame {
    return {
      id: SocialMessage.tradeChange,
      body: new Writer(21).u32(4, 1).u16(8, bagSlot).u8(10, count).u16(11, itemId & 65535).u32(13, itemId).body,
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

  writer(size: number): Writer {
    return new Writer(size, this.encoding).header(this.objectId);
  }
}
