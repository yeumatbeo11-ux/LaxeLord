import type { Limit } from "../../core/rate.js";
import { START_MAP } from "../../core/creation.js";
import { NO_RIDING } from "../mounts/data.js";

/** Mioden and the dungeons. */
export const NO_DUELS: ReadonlySet<number> = new Set([START_MAP, ...NO_RIDING]);
/** Between the levels of both, except for practice. */
export const LEVELS_APART = 10;
/** In cells, from the middle between both. They may be as far from each other when one asks. */
export const AREA_CELLS = 20;
export const AWAY_MS = 10_000;
export const COUNTDOWN_MS = 3_000;
/** With the countdown after it, 5 s between two rounds. */
export const PAUSE_MS = 2_000;
export const LIMIT_MS = 180_000;
/** Of a duel with two wins. */
export const MOST_ROUNDS = 3;
export const INFOS: Limit = { burst: 5, everyMs: 1_000 };

export const TEXT = {
  notHere: "You cannot duel here.",
  noBets: "There are no bets on this server.",
  levels: `A duel needs players at most ${LEVELS_APART} levels apart. You can still practice.`,
} as const;
