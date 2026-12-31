import type { Frame } from "@laxelore/protocol/framing.js";
import { FriendMessage, encodeFriendList, encodeFriendUpdate, type FriendChangeCode, type FriendView } from "@laxelore/protocol/friends.js";
import { PartyMessage, encodeRequest, type RequestReply } from "@laxelore/protocol/party.js";
import type { TextCodec } from "@laxelore/protocol/text-codec.js";

const REFUSED = 1;

export const listFrame = (id: number, friends: FriendView[], blocked: FriendView[], enc: TextCodec): Frame => ({
  id: FriendMessage.list,
  body: encodeFriendList(id, friends, blocked, enc),
});

export const updateFrame = (id: number, change: keyof typeof FriendChangeCode, f: FriendView, enc: TextCodec): Frame => ({
  id: FriendMessage.update,
  body: encodeFriendUpdate(id, change, f, enc),
});

export const refusedFrame = (id: number, { subtype, keyB, nameB }: RequestReply, enc: TextCodec): Frame => ({
  id: PartyMessage.request,
  body: encodeRequest(id, subtype, { result: REFUSED, keyB, nameB }, enc),
});
