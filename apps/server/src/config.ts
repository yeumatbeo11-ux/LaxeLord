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
  /** World units a player may be ahead of what its speed allows before it is put back. */
  moveSlack: number;
  /** Messages per second one connection may keep up; short bursts may be higher. */
  frameRate: number;
  maxBadFrames: number;
  maxConnectionsPerIp: number;
  /** A connection that answers no heartbeat for this long is closed. */
  idleMs: number;
}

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
    moveSlack: Number(env.MOVE_SLACK) || 300,
    frameRate: Number(env.FRAMES_PER_SECOND) || 60,
    maxBadFrames: Number(env.MAX_BAD_FRAMES) || 20,
    maxConnectionsPerIp: Number(env.MAX_CONNECTIONS_PER_IP) || 100,
    idleMs: (Number(env.IDLE_TIMEOUT) || 90) * 1000,
  };
}
