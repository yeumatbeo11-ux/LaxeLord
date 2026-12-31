import type { Frame } from "./framing.js";
import type { TextCodec } from "./text-codec.js";
import { Writer } from "./writer.js";

/** `news` is JSON both ways. Asking for a duel is a handshake (party.ts), its bet and flags the terms. */
export const DuelMessage = { start: 34039, end: 34040, info: 34041, news: 48250 } as const;

/** Subtypes of PartyMessage.request. */
export const DuelRequest = { start: 3050, giveUp: 3051, info: 3052 } as const;

export const DuelEndReason = { normal: 340, leftArea: 341, offline: 342, gaveUp: 344 } as const;
export type DuelEndReasonCode = (typeof DuelEndReason)[keyof typeof DuelEndReason];

export const DuelFlag = { oneMinute: 1, noLimit: 2, normal: 4, practice: 8, bet: 16, oneWin: 32, twoWins: 64 } as const;

export interface DuelSetup {
  time: "limit" | "none";
  kind: "normal" | "practice" | "bet";
  wins: 1 | 2;
}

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

export interface DuelRound {
  t: "round";
  round: number;
  wins: number;
  losses: number;
  rounds: number;
  /** Seconds until it begins. */
  count: number;
  /** Seconds it lasts, 0 for no limit. */
  limit: number;
  bet: number;
}

/** Times in seconds. `duels` tells the client that this server has duels, and the limit of a round. */
export type DuelNews =
  | { t: "duels"; limit: number }
  | DuelRound
  | { t: "roundEnd"; round: number; wins: number; losses: number; won: -1 | 0 | 1; next: number }
  | { t: "away"; left: number };

export const encodeDuelStart = (id: number, opponentId: number): Frame => ({
  id: DuelMessage.start,
  body: new Writer(21).header(id).u32(17, opponentId).body,
});

/** Without a winner it was a draw. */
export const encodeDuelEnd = (id: number, reason: DuelEndReasonCode, winnerId: number): Frame => ({
  id: DuelMessage.end,
  body: new Writer(24).header(id).u32(16, reason).u32(20, winnerId).body,
});

export interface DuelInfo {
  key: number;
  /** In percent. */
  winRate: number;
  points: number;
  wins: number;
  losses: number;
  name: string;
}

const INFO_NAME = 21;

export const encodeDuelInfo = (id: number, i: DuelInfo, encoding?: TextCodec): Frame => ({
  id: DuelMessage.info,
  body: new Writer(36 + INFO_NAME, encoding)
    .header(id)
    .u32(16, i.key)
    .u32(20, i.winRate)
    .u32(24, i.points)
    .u32(28, i.wins)
    .u32(32, i.losses)
    .text(36, INFO_NAME, i.name).body,
});
