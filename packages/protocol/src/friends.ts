import { Writer } from "./writer.js";
import type { TextCodec } from "./text-codec.js";

export const FriendMessage = { list: 34070, update: 34071 } as const;

/** Subtypes of PartyMessage.request, by name. The client's own status is one of them. */
export const FriendRequest = { friendAdd: 1201, friendRemove: 1202, blockAdd: 1203, blockRemove: 1204, friendStatus: 1206 } as const;

export const FriendStatus = { online: 15, eating: 14, inParty: 13, away: 12, rightBack: 11, busy: 10 } as const;
export type FriendStatusName = keyof typeof FriendStatus;

/** Of friends, and as many again of blocked ones. */
export const FRIENDS_MAX = 25;
export const FRIEND_NAME_BYTES = 19;

/** The client knows further codes for the same changes. */
export const FriendChangeCode = { blocked: 1, unblocked: 2, added: 3, updated: 4, removed: 9 } as const;

export interface FriendView {
  key: number;
  name: string;
  level: number;
  classId: number;
  /** 0 while offline. */
  mapId: number;
  status: FriendStatusName;
}

const STRIDE = 30;
const FRIENDS_AT = 20;
const BLOCKED_AT = 774;

const writeFriend = (w: Writer, at: number, f: FriendView): Writer =>
  w
    .u32(at + 1, f.key)
    .text(at + 5, FRIEND_NAME_BYTES + 1, f.name)
    .u8(at + 25, f.level)
    .u8(at + 26, f.classId)
    .u16(at + 27, f.mapId)
    .u8(at + 29, FriendStatus[f.status]);

export function encodeFriendList(id: number, friends: FriendView[], blocked: FriendView[], encoding?: TextCodec): Uint8Array {
  const w = new Writer(1528, encoding).header(id);
  for (const [at, list] of [[FRIENDS_AT, friends], [BLOCKED_AT, blocked]] as const) {
    const shown = list.slice(0, FRIENDS_MAX);
    w.u32(at, shown.length);
    shown.forEach((f, i) => writeFriend(w, at + 4 + i * STRIDE, f));
  }
  return w.body;
}

export const encodeFriendUpdate = (id: number, change: keyof typeof FriendChangeCode, f: FriendView, encoding?: TextCodec): Uint8Array =>
  writeFriend(new Writer(24 + STRIDE, encoding).header(id).u32(16, FriendChangeCode[change]), 24, f).body;
