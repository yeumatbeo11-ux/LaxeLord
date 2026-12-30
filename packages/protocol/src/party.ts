import type { Reader } from "./reader.js";
import type { TextCodec } from "./text-codec.js";
import { Writer } from "./writer.js";

/** `request` shares its id with ClientMessage.ProcessRequest: the subtype at 20 tells them apart. */
export const PartyMessage = { request: 34017, handshake: 34019, member: 34021, info: 34038, target: 34075 } as const;

export const PartyRequest = {
  partyLoot: 1121,
  partyJoin: 1122,
  partyKick: 1123,
  partyLeave: 1124,
  partyLeader: 1125,
  partyDisbanded: 1126,
} as const;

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

export const LootRule = { free: 1, random: 2, inTurn: 3 } as const;

export const PARTY_MAX = 6;

export const NAME_BYTES = 28;
const SHORT_NAME = 20;
const MEMBER_STRIDE = 68;
/** What a client reads of one message, more than a party ever has. */
const MAX_MEMBERS = 8;
const MEMBER_UPDATE = 1120;
const MemberState = { dead: 9, offline: 18 } as const;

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

export const encodeHandshake = (id: number, h: Handshake, encoding?: TextCodec): Uint8Array =>
  new Writer(100, encoding)
    .header(id)
    .u32(16, h.result ?? 0)
    .u32(20, h.type)
    .u32(24, h.senderKey ?? 0)
    .text(28, NAME_BYTES, h.senderName ?? "")
    .u32(56, h.targetKey ?? 0)
    .text(60, NAME_BYTES, h.targetName ?? "")
    .u32(88, h.stage)
    .u32(92, h.bet ?? 0)
    .u32(96, h.flags ?? 0).body;

export const decodeHandshake = (r: Reader): Required<Handshake> => ({
  result: r.u32(16),
  type: r.u32(20),
  senderKey: r.u32(24),
  senderName: r.text(28, NAME_BYTES),
  targetKey: r.u32(56),
  targetName: r.text(60, NAME_BYTES),
  stage: r.u32(88),
  bet: r.u32(92),
  flags: r.u32(96),
});

export interface RequestArgs {
  result?: number;
  keyA?: number;
  nameA?: string;
  keyB?: number;
  nameB?: string;
  arg?: number;
  arg2?: number;
}

export interface RequestReply extends Required<RequestArgs> {
  subtype: number;
}

export const encodeRequest = (id: number, subtype: number, args: RequestArgs = {}, encoding?: TextCodec): Uint8Array =>
  new Writer(96, encoding)
    .header(id)
    .u32(16, args.result ?? 0)
    .u32(20, subtype)
    .u32(24, args.keyA ?? 0)
    .text(28, NAME_BYTES, args.nameA ?? "")
    .u32(56, args.keyB ?? 0)
    .text(60, NAME_BYTES, args.nameB ?? "")
    .u32(88, args.arg ?? 0)
    .u32(92, args.arg2 ?? 0).body;

export const decodeRequest = (r: Reader): RequestReply => ({
  result: r.u32(16),
  subtype: r.u32(20),
  keyA: r.u32(24),
  nameA: r.text(28, NAME_BYTES),
  keyB: r.u32(56),
  nameB: r.text(60, NAME_BYTES),
  arg: r.u32(88),
  arg2: r.u32(92),
});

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
    state: state === MemberState.dead ? "dead" : state === MemberState.offline ? "offline" : "alive",
    hp: r.i16(at + 40),
    maxHp: r.i16(at + 42),
    mp: r.i16(at + 44),
    maxMp: r.i16(at + 46),
    x: r.f32(at + 52),
    y: r.f32(at + 56),
  };
};

/** The client reads these signed. */
const i16 = (v: number): number => Math.min(v, 0x7fff);

const writePartyMember = (w: Writer, at: number, m: PartyMember): Writer =>
  w
    .u32(at, m.key)
    .text(at + 4, SHORT_NAME, m.name)
    .u32(at + 24, m.objectId)
    .u16(at + 32, m.mapId)
    .u16(at + 36, m.level)
    .u8(at + 38, m.classId)
    .u8(at + 39, m.state === "alive" ? 0 : MemberState[m.state])
    .u16(at + 40, i16(m.hp))
    .u16(at + 42, i16(m.maxHp))
    .u16(at + 44, i16(m.mp))
    .u16(at + 46, i16(m.maxMp))
    .f32(at + 52, m.x)
    .f32(at + 56, m.y);

export interface PartyInfo {
  partyId: number;
  loot: number;
  /** The members' places are sent as they move, so the client trusts the last one however old it is. */
  live: boolean;
  /** The leader first: the client takes who leads from that. */
  members: PartyMember[];
}

export function encodePartyInfo(id: number, p: PartyInfo, encoding?: TextCodec): Uint8Array {
  const w = new Writer(28 + p.members.length * MEMBER_STRIDE, encoding).header(id);
  w.u32(16, p.members.length).u32(20, p.partyId).u8(24, p.loot).u8(25, p.live ? 1 : 0);
  p.members.forEach((m, i) => writePartyMember(w, 28 + i * MEMBER_STRIDE, m));
  return w.body;
}

export const decodePartyInfo = (r: Reader): PartyInfo => ({
  partyId: r.u32(20),
  loot: r.u8(24),
  live: r.u8(25) === 1,
  members: r.list(28, Math.min(r.u32(16), MAX_MEMBERS), MEMBER_STRIDE, (a) => readPartyMember(r, a)),
});

export const encodePartyMember = (id: number, m: PartyMember, encoding?: TextCodec): Uint8Array =>
  writePartyMember(new Writer(20 + MEMBER_STRIDE, encoding).header(id).u16(16, MEMBER_UPDATE), 20, m).body;

export const decodePartyMember = (r: Reader): PartyMember | null => (r.i16(16) === MEMBER_UPDATE ? readPartyMember(r, 20) : null);

export interface PartyTarget {
  from: number;
  on: boolean;
  objectId: number;
  /** The leader's sign for the whole party, not just what the sender has selected. */
  mark: boolean;
}

export const encodePartyTarget = (t: PartyTarget): Uint8Array =>
  new Writer(21).header(t.from).u8(16, (t.on ? 1 : 0) | (t.mark ? 2 : 0)).u32(17, t.objectId).body;

export const decodePartyTarget = (r: Reader): PartyTarget => ({
  from: r.u32(8),
  on: !!(r.u8(16) & 1),
  objectId: r.u32(17),
  mark: !!(r.u8(16) & 2),
});
