/** All numbers of this file are NEW, not original data. The bosses and their loot are those of monsters/world-bosses.json. */
export const ARENA_MAP = 40009;
/** In cells: where one comes in and rises again, and where the boss waits, out of its sight. */
export const ENTRY = [30.5, 238.5] as const;
export const BOSS_AT = [50.5, 204.5] as const;

/** Ranks 0 and 1, the master and vice masters, call the boss. */
export const LOWEST_CALLER = 1;
export const MAX_RUNS = 20;
export const LIMIT_MS = 30 * 60_000;
/** After the boss fell. */
export const LOOT_MS = 2 * 60_000;
/** So that all can come back after a lost connection. */
export const EMPTY_MS = 2 * 60_000;

export const TEXT = {
  onlyLeaders: "Only the guild master or a vice master can call the guild boss.",
  fight: "You cannot do that in a fight.",
  full: "Too many guilds are fighting their boss. Please try again later.",
  onceADay: "You have already fought a guild boss today. The next one is at 00:00 UTC.",
  slainToday: "Your guild has slain its boss today: who fought it gets 10% more exp and gold from kills until the end of tomorrow (UTC). The next boss is at 00:00 UTC.",
  called: (name: string, boss: string, level: number) => `${name} has called the guild boss: ${boss} (level ${level})! Type .gboss to join within 30 minutes. A party shares exp and loot.`,
  slain: (guild: string, boss: string) => `The guild ${guild} has slain ${boss}!`,
  blessed: "Guild blessing: 10% more exp and gold from kills for everyone who fought the boss, until the end of tomorrow (UTC). You leave the arena in 2 minutes; .gboss leaves now.",
  over: "The guild boss is gone. It can be called again.",
} as const;
