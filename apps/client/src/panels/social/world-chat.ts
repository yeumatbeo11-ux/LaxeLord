import type { Frame } from "@laxelore/protocol/framing.js";
import { SocialMessage } from "./protocol.js";

const JSON_AT = 12;

export const WORLD_NO_REASONS = ["wait", "same", "level", "off"] as const;
export type WorldNoReason = (typeof WORLD_NO_REASONS)[number];

export const clampWorldSeconds = (value: unknown): number =>
  typeof value == "number" && Number.isFinite(value) && value > 0 ? Math.min(value, 86400) : 0;

export type WorldMessage =
  | { t: "world"; on: boolean; wait: number; level: number; left: number }
  | { t: "worldNo"; why: WorldNoReason; left: number; level: number };

export function parseWorldMessage({ body }: Frame): WorldMessage | null {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(new TextDecoder().decode(body.subarray(JSON_AT)));
  } catch {
    return null;
  }
  if (typeof data != "object" || !data) return null;
  const left = clampWorldSeconds(data.left);
  const level = clampWorldSeconds(data.level);
  if (data.t === "world") return { t: "world", on: data.on !== false, wait: clampWorldSeconds(data.wait), level, left };
  const why = data.why;
  return data.t === "no" && typeof why == "string" && (WORLD_NO_REASONS as readonly string[]).includes(why)
    ? { t: "worldNo", why: why as WorldNoReason, left, level }
    : null;
}

export function encodeWorldRequest(request: object): Frame {
  const json = new TextEncoder().encode(JSON.stringify(request));
  const body = new Uint8Array(JSON_AT + json.length);
  new DataView(body.buffer).setUint32(0, body.byteLength + 4, true);
  body.set(json, JSON_AT);
  return { id: SocialMessage.worldChat, body };
}
