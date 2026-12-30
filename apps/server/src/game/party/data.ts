import type { Limit } from "../../core/rate.js";

/** The owner's table: percent of its own solo exp that each gets, by how many share (1 to 6). */
export const EACH_PERCENT = [100, 75, 60, 52, 47, 44] as const;
/** How near to the monster a member has to be for a share, in cells. */
export const SHARE_CELLS = 60;

export const INVITES: Limit = { burst: 3, everyMs: 5_000 };
/** The client gives up asking after 6 s, or 34 s after the other one saw the question. */
export const INVITE_MS = 40_000;
/** The client glides a member to its new place in 1.15 s, so it expects news about once a second. */
export const NEWS_MS = 1_000;
/** A member gone for longer counts as having left. */
export const OFFLINE_KEEP_MS = 5 * 60_000;
