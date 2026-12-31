import type { Frame } from "@laxelore/protocol/framing.js";
import type { Json } from "../../core/wire.js";

/** Both carry JSON both ways, as the client's host/crypt-protocol.ts and host/loot.ts read it. */
export const CryptMessage = { crypt: 48440, loot: 48450 } as const;
const JSON_AT = 12;

/** `now` is the server's clock, which all times but the "utc" ones are of. */
export function cryptFrame(id: number, now: number, message: Json): Frame {
  const json = new TextEncoder().encode(JSON.stringify({ now, ...message }));
  const body = new Uint8Array(JSON_AT + json.length);
  new DataView(body.buffer).setUint32(0, body.byteLength + 4, true);
  body.set(json, JSON_AT);
  return { id, body };
}
