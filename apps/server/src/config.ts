import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const SERVER_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const REPO_ROOT = join(SERVER_ROOT, "..", "..");

export function loadDotEnv(): void {
  try {
    process.loadEnvFile(join(SERVER_ROOT, ".env"));
  } catch {
  }
}

export interface Config {
  port: number;
  host: string;
  databaseUrl: string | undefined;
  dataDir: string;
  cacheDir: string;
  clientDir: string;
  publicHost: string;
  worldName: string;
  channelName: string;
  maxUsers: number;
  autosaveMs: number;
  announce: string;
  staff: string[];
  /** Gold that founding a guild costs. */
  guildCost: number;
  /** Times the exp of kills and quests; 1 is the normal amount. */
  expRate: number;
  /** Times the gold that monsters drop and quests give. */
  goldRate: number;
  /** Times the chance of each item monsters drop; not of quest items, nor in the crypt and the guild boss's arena. */
  dropRate: number;
  /** Percent of each sale of a player's shop that nobody gets. */
  marketFee: number;
  /** From one world boss to the next; 0 for none. */
  worldBossMinutes: number;
  /** World units a player may be ahead of what its speed allows before it is put back. */
  moveSlack: number;
  /** Messages per second one connection may keep up; short bursts may be higher. */
  frameRate: number;
  maxBadFrames: number;
  maxConnectionsPerIp: number;
  /** A connection that answers no heartbeat for this long is closed. */
  idleMs: number;
  /** Monster places laid over all others; undefined for none. */
  spawnFile: string | undefined;
  /** Opens the API that changes spawnFile, to this machine only; undefined keeps it off. */
  spawnEditorToken: string | undefined;
}

function rate(env: NodeJS.ProcessEnv, name: string, unset = "1"): number {
  const text = env[name]?.trim() || unset;
  const n = Number(text);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a number from 0 up, not "${text}"`);
  return n;
}

function percent(env: NodeJS.ProcessEnv, name: string): number {
  const n = rate(env, name, "0");
  if (n > 100) throw new Error(`${name} must be 100 at most, not ${n}`);
  return n;
}

function editorToken(text: string | undefined): string | undefined {
  const token = text?.trim() || undefined;
  if (token && token.length < 16) throw new Error("SPAWN_EDITOR_TOKEN must have at least 16 characters");
  return token;
}

/** What to shout at the start when the spawn editor is on where players may be: in production, or with a real database. */
export function editorWarning({ spawnEditorToken, databaseUrl }: Pick<Config, "spawnEditorToken" | "databaseUrl">, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const why = env.NODE_ENV === "production" ? "NODE_ENV is production" : databaseUrl ? "DATABASE_URL is set" : undefined;
  if (!spawnEditorToken || !why) return undefined;
  return `!!! WARNING: SPAWN_EDITOR_TOKEN is set and ${why}. Whoever has the token and reaches this machine can change the monsters of the game. Unset it on a public server. !!!`;
}

/** The amount times the rate, whole, and never more than the 32 bits gold on the ground has in its message. */
export const rated = (amount: number, rate: number): number => Math.min(0xffffffff, Math.round(amount * rate));

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: Number(env.PORT ?? 7100),
    host: env.HOST ?? "0.0.0.0",
    databaseUrl: env.DATABASE_URL || undefined,
    dataDir: env.PGLITE_DIR ?? join(SERVER_ROOT, ".data", "pglite"),
    cacheDir: env.GAMEDATA_DIR ?? join(REPO_ROOT, "gamedata"),
    clientDir: env.CLIENT_DIR ?? join(REPO_ROOT, "apps", "client", "dist"),
    publicHost: env.PUBLIC_HOST ?? "127.0.0.1",
    worldName: env.WORLD_NAME ?? "LaxeLore",
    channelName: env.CHANNEL_NAME ?? "Channel 1",
    maxUsers: Number(env.MAX_USERS) || 1000,
    autosaveMs: 45_000,
    announce: env.ANNOUNCE ?? "Welcome to LaxeLore!",
    staff: (env.STAFF ?? "").split(",").map((n) => n.trim()).filter(Boolean),
    guildCost: Math.max(0, Math.floor(Number(env.GUILD_COST) || 0)),
    expRate: rate(env, "EXP_RATE"),
    goldRate: rate(env, "GOLD_RATE"),
    dropRate: rate(env, "DROP_RATE", "10"),
    marketFee: percent(env, "MARKET_FEE"),
    worldBossMinutes: rate(env, "WORLD_BOSS_MINUTES", "120"),
    moveSlack: Number(env.MOVE_SLACK) || 300,
    frameRate: Number(env.FRAMES_PER_SECOND) || 60,
    maxBadFrames: Number(env.MAX_BAD_FRAMES) || 20,
    maxConnectionsPerIp: Number(env.MAX_CONNECTIONS_PER_IP) || 100,
    idleMs: (Number(env.IDLE_TIMEOUT) || 90) * 1000,
    spawnFile: join(SERVER_ROOT, "src", "game", "world", "data", "custom-spawns.json"),
    spawnEditorToken: editorToken(env.SPAWN_EDITOR_TOKEN),
  };
}
