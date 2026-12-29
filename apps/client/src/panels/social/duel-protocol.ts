import type { Frame } from "@laxelore/protocol/framing.js";

export const DUEL_MESSAGE = 48250;

export const DuelFlag = { oneMinute: 1, noLimit: 2, normal: 4, practice: 8, bet: 16, oneWin: 32, twoWins: 64 } as const;

export interface DuelSetup {
  time: "limit" | "none";
  kind: "normal" | "practice" | "bet";
  wins: 1 | 2;
}

export const DEFAULT_DUEL_SETUP: DuelSetup = { time: "limit", kind: "normal", wins: 1 };

export const encodeDuelFlags = ({ time, kind, wins }: DuelSetup): number =>
  (time === "none" ? DuelFlag.noLimit : DuelFlag.oneMinute) | DuelFlag[kind] | (wins === 2 ? DuelFlag.twoWins : DuelFlag.oneWin);

export const decodeDuelFlags = (flags: number): DuelSetup | null =>
  (flags & (DuelFlag.oneMinute | DuelFlag.noLimit)) === 0
    ? null
    : {
        time: flags & DuelFlag.noLimit ? "none" : "limit",
        kind: flags & DuelFlag.bet ? "bet" : flags & DuelFlag.practice ? "practice" : "normal",
        wins: flags & DuelFlag.twoWins ? 2 : 1,
      };

const JSON_AT = 12;

export const clampSeconds = (value: unknown, most: number): number =>
  typeof value == "number" && Number.isFinite(value) && value > 0 ? Math.min(value, most) : 0;

export interface DuelRound {
  t: "round";
  round: number;
  wins: number;
  losses: number;
  rounds: number;
  count: number;
  limit: number;
  bet: number;
}

export type DuelMessage =
  | { t: "start"; opponentId: number }
  | { t: "end"; reason: number; winnerId: number }
  | { t: "duels"; limit: number }
  | DuelRound
  | { t: "roundEnd"; round: number; wins: number; losses: number; won: -1 | 0 | 1; next: number }
  | { t: "away"; left: number };

export function parseDuelMessage({ id, body }: Frame): DuelMessage | null {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  if (id === 34039) return body.byteLength < 17 ? null : { t: "start", opponentId: view.getUint32(13, true) };
  if (id === 34040) {
    return body.byteLength < 20 ? null : { t: "end", reason: view.getUint32(12, true), winnerId: view.getUint32(16, true) };
  }
  if (id !== 48250) return null;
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
  return { id: DUEL_MESSAGE, body };
}

export const DuelSound = { start: 17060, begin: 17061, win: 17062, lose: 17063, draw: 17064 } as const;
