import type { Frame } from "@laxelore/protocol/framing.js";
import {
  GuildActionType,
  GuildFrame,
  encodeGuildAction,
  encodeGuildInfo,
  type GuildInfo,
} from "@laxelore/protocol/guild.js";
import type { TextCodec } from "@laxelore/protocol/text-codec.js";

const REFUSED = 1;

/** The client takes the announcement after this one as the reason. */
export const notFoundedFrame = (key: number, enc: TextCodec): Frame => ({
  id: GuildFrame.action,
  body: encodeGuildAction(key, { key, type: GuildActionType.found, result: REFUSED, guildId: 0, name: "" }, enc),
});

/** The client forgets its guild with this one, whether it left, was removed or the guild is gone. */
export const outFrame = (key: number, guildId: number, name: string, enc: TextCodec): Frame => ({
  id: GuildFrame.action,
  body: encodeGuildAction(key, { key, type: GuildActionType.leave, result: 0, guildId, name }, enc),
});

export const infoFrame = (key: number, info: GuildInfo, enc: TextCodec): Frame => ({
  id: GuildFrame.info,
  body: encodeGuildInfo(key, info, enc),
});
