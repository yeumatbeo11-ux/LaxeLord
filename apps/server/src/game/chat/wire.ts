import type { Frame } from "@laxelore/protocol/framing.js";
import { ServerMessage } from "@laxelore/protocol/ids.js";
import type { Reader } from "@laxelore/protocol/reader.js";
import type { TextCodec } from "@laxelore/protocol/text-codec.js";
import { decodeChat, encodeChat, type Chat } from "@laxelore/protocol/wire.js";
import { CHAT_CHARS } from "../../core/select.js";

const MIN_SIZE = 148;
/** Header, UTF-8 mark, four bytes a character and the closing zero. */
const MAX_SIZE = 84 + 3 + CHAT_CHARS * 4 + 1;

export const readChat = (r: Reader): Chat | undefined => (r.size < MIN_SIZE || r.size > MAX_SIZE ? undefined : decodeChat(r));

export const chatFrame = (c: Chat, enc: TextCodec): Frame => ({
  id: ServerMessage.Chat,
  body: encodeChat(c.objectId, c.type, c.sender, c.target, c.text, enc, true, CHAT_CHARS),
});
