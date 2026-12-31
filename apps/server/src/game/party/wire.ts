import type { Frame } from "@laxelore/protocol/framing.js";
import {
  PartyMessage,
  encodeHandshake,
  encodePartyInfo,
  encodePartyMember,
  encodePartyTarget,
  encodeRequest,
  type Handshake,
  type PartyInfo,
  type PartyMember,
  type PartyTarget,
  type RequestArgs,
} from "@laxelore/protocol/party.js";
import type { TextCodec } from "@laxelore/protocol/text-codec.js";

export const inviteFrame = (h: Handshake, enc: TextCodec): Frame => ({
  id: PartyMessage.handshake,
  body: encodeHandshake(h.senderKey ?? 0, h, enc),
});

export const requestFrame = (subtype: number, args: RequestArgs, enc: TextCodec): Frame => ({
  id: PartyMessage.request,
  body: encodeRequest(args.keyB ?? 0, subtype, args, enc),
});

export const infoFrame = (id: number, p: PartyInfo, enc: TextCodec): Frame => ({ id: PartyMessage.info, body: encodePartyInfo(id, p, enc) });

export const memberFrame = (m: PartyMember, enc: TextCodec): Frame => ({ id: PartyMessage.member, body: encodePartyMember(m.objectId, m, enc) });

export const targetFrame = (t: PartyTarget): Frame => ({ id: PartyMessage.target, body: encodePartyTarget(t) });
