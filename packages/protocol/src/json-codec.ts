import type { Frame } from "./framing.js";

const JSON_MESSAGE = 48420;

export function decodeJsonMessage(frame: Frame): unknown | null {
  if (frame.id !== JSON_MESSAGE) return null;
  try {
    return JSON.parse(new TextDecoder().decode(frame.body.subarray(12)));
  } catch {
    return null;
  }
}

export function encodeJsonMessage(objectId: number, payload: unknown): Frame {
  const json = new TextEncoder().encode(JSON.stringify(payload));
  const body = new Uint8Array(12 + json.length);
  const view = new DataView(body.buffer);
  view.setUint32(0, body.length + 4, true);
  view.setUint32(4, objectId, true);
  body.set(json, 12);
  return { id: JSON_MESSAGE, body };
}

export const isModelPath = (path: string): boolean => /^(?:[\w-]+\/)*[\w-]+\.glb$/.test(path);
