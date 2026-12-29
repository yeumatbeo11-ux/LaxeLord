import type { Frame } from "./framing.js";

export const splitFrame = (bytes: Uint8Array): Frame => ({
  id: new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true),
  body: bytes.subarray(4),
});

export function joinFrame({ id, body }: Frame): Uint8Array {
  const bytes = new Uint8Array(4 + body.length);
  new DataView(bytes.buffer).setUint32(0, id, true);
  bytes.set(body, 4);
  return bytes;
}
