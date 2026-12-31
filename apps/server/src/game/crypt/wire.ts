import type { Frame } from "@laxelore/protocol/framing.js";

/** Both carry JSON both ways, as the client's host/crypt-protocol.ts and host/loot.ts read it. */
export const CryptMessage = { crypt: 48440, loot: 48450 } as const;
const JSON_AT = 12;

export type Json = Record<string, unknown>;

/** `now` is the server's clock, which all times but the "utc" ones are of. */
export function cryptFrame(id: number, now: number, message: Json): Frame {
  const json = new TextEncoder().encode(JSON.stringify({ now, ...message }));
  const body = new Uint8Array(JSON_AT + json.length);
  new DataView(body.buffer).setUint32(0, body.byteLength + 4, true);
  body.set(json, JSON_AT);
  return { id, body };
}

/** Undefined for anything but an object with an "op". */
export function readRequest({ body }: Frame): (Json & { op: string }) | undefined {
  try {
    const o: unknown = JSON.parse(new TextDecoder().decode(body.subarray(JSON_AT)));
    return typeof o === "object" && o !== null && typeof (o as Json).op === "string" ? (o as Json & { op: string }) : undefined;
  } catch {
    return undefined;
  }
}
