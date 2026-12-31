import type { Limit } from "../../core/rate.js";

/** Adding and blocking together: each looks a name up in the DB. */
export const ADDS: Limit = { burst: 5, everyMs: 5_000 };
/** How often friends are looked at for news of their map, level and status. */
export const NEWS_MS = 1_000;

/** Of `character_relations.kind`. */
export const Kind = { friend: 1, blocked: 2 } as const;
