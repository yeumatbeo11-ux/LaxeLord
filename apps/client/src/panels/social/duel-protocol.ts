import { DuelMessage as DuelMessageId, type DuelNews, type DuelSetup } from "@laxelore/protocol/duel.js";
import type { Frame } from "@laxelore/protocol/framing.js";

export { decodeDuelFlags, encodeDuelFlags, type DuelRound, type DuelSetup } from "@laxelore/protocol/duel.js";

export const DEFAULT_DUEL_SETUP: DuelSetup = { time: "limit", kind: "normal", wins: 1 };

const JSON_AT = 12;

export const clampSeconds = (value: unknown, most: number): number =>
  typeof value == "number" && Number.isFinite(value) && value > 0 ? Math.min(value, most) : 0;

export type DuelMessage =
  | { t: "start"; opponentId: number }
  | { t: "end"; reason: number; winnerId: number }
  | DuelNews;

export function parseDuelMessage({ id, body }: Frame): DuelMessage | null {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  if (id === DuelMessageId.start) return body.byteLength < 17 ? null : { t: "start", opponentId: view.getUint32(13, true) };
  if (id === DuelMessageId.end) {
    return body.byteLength < 20 ? null : { t: "end", reason: view.getUint32(12, true), winnerId: view.getUint32(16, true) };
  }
  if (id !== DuelMessageId.news) return null;
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(new TextDecoder().decode(body.subarray(JSON_AT)));
  } catch {
    return null;
  }
  if (typeof data != "object" || !data) return null;
  const num = (key: string, most = 3600): number => clampSeconds(data[key], most);
  const score = { round: num("round", 99), wins: num("wins", 99), losses: num("losses", 99) };
  switch (data.t) {
    case "duels":
      return { t: "duels", limit: num("limit") };
    case "round":
      return {
        t: "round",
        ...score,
        rounds: num("rounds", 99) || 1,
        count: num("count", 60),
        limit: num("limit"),
        bet: num("bet", 4294967295),
      };
    case "roundEnd":
      return {
        t: "roundEnd",
        ...score,
        won: data.won === 1 || data.won === -1 ? data.won : 0,
        next: num("next", 60),
      };
    case "away":
      return { t: "away", left: num("left", 60) };
    default:
      return null;
  }
}

export function encodeDuelReady(): Frame {
  const json = new TextEncoder().encode('{"op":"ready"}');
  const body = new Uint8Array(JSON_AT + json.length);
  new DataView(body.buffer).setUint32(0, body.byteLength + 4, true);
  body.set(json, JSON_AT);
  return { id: DuelMessageId.news, body };
}

export const DuelSound = { start: 17060, begin: 17061, win: 17062, lose: 17063, draw: 17064 } as const;
