import type { Frame } from "@laxelore/protocol/framing.js";
import type { TextCodec } from "@laxelore/protocol/text-codec.js";
import { encodeChat } from "@laxelore/protocol/wire.js";
import { Writer } from "@laxelore/protocol/writer.js";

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
  request: 34017,
  handshake: 34019,
  chat: 34020,
  rosterInfo: 34021,
  partyInfo: 34038,
  pvpStart: 34039,
  pvpEnd: 34040,
  pvpInfo: 34041,
  friendList: 34070,
  friendUpdate: 34071,
  partyTarget: 34075,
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
  partyLoot: 1121,
  partyJoin: 1122,
  partyKick: 1123,
  partyLeave: 1124,
  partyLeader: 1125,
  partyDisbanded: 1126,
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

export const HandshakeType = { party: 1003, duel: 1005, trade: 1006 } as const;

export const HandshakeStage = { ask: 1, answer: 2, cancel: 3, prompted: 4, duelQuery: 5, duelQueryAnswer: 6 } as const;

export const HandshakeResult = {
  none: 0,
  declined: 1,
  notFound: 54,
  levelTooLow: 59,
  inDuel: 61,
  trading: 62,
  hasParty: 335,
  optionOff: 343,
  busy: 911,
} as const;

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

export const LootRule = { free: 1, random: 2, inTurn: 3 } as const;

export const NAME_BYTES = 28;

export interface Handshake {
  result?: number;
  type: number;
  senderKey?: number;
  senderName?: string;
  targetKey?: number;
  targetName?: string;
  stage: number;
  bet?: number;
  flags?: number;
}

export interface RequestArgs {
  keyA?: number;
  nameA?: string;
  keyB?: number;
  nameB?: string;
  arg?: number;
  arg2?: number;
}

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
    return {
      id: SocialMessage.handshake,
      body: this.writer(100)
        .u32(16, h.result ?? 0)
        .u32(20, h.type)
        .u32(24, h.senderKey ?? 0)
        .text(28, NAME_BYTES, h.senderName ?? "")
        .u32(56, h.targetKey ?? 0)
        .text(60, NAME_BYTES, h.targetName ?? "")
        .u32(88, h.stage)
        .u32(92, h.bet ?? 0)
        .u32(96, h.flags ?? 0).body,
    };
  }

  request(subtype: number, args: RequestArgs = {}): Frame {
    return {
      id: SocialMessage.request,
      body: this.writer(96)
        .u32(20, subtype)
        .u32(24, args.keyA ?? 0)
        .text(28, NAME_BYTES, args.nameA ?? "")
        .u32(56, args.keyB ?? 0)
        .text(60, NAME_BYTES, args.nameB ?? "")
        .u32(88, args.arg ?? 0)
        .u32(92, args.arg2 ?? 0).body,
    };
  }

  partyTarget(on: boolean, objectId: number, mark = false): Frame {
    return { id: SocialMessage.partyTarget, body: this.writer(21).u8(16, +!!on | (mark ? 2 : 0)).u32(17, objectId).body };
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
