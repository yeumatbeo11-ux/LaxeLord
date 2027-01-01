import { loadConfig, type Config } from "./config.js";
import { openDatabase, type Database } from "./db/client.js";
import { ServerContext } from "./core/context.js";
import { registerCore } from "./core/index.js";
import { registerGame } from "./game/index.js";
import { guildOf } from "./game/guild/index.js";
import { checkCustomMonsters } from "./game/monsters/index.js";
import { checkCustomMaps, checkSpawnOverrides, worldOf } from "./game/world/index.js";
import { listen, type Running } from "./core/server.js";

export interface App {
  ctx: ServerContext;
  database: Database;
  running: Running;
  port: number;
  stop(): Promise<void>;
}

export async function startApp(opts: { config?: Partial<Config>; database?: Database } = {}): Promise<App> {
  const config = { ...loadConfig(), ...opts.config };
  const database = opts.database ?? (await openDatabase({ url: config.databaseUrl, dataDir: config.dataDir }));
  await database.migrate();
  await checkCustomMonsters(database.db, config.cacheDir);
  const ctx = new ServerContext(config, database.db);
  registerCore(ctx);
  registerGame(ctx);
  await checkCustomMaps(database.db);
  await checkSpawnOverrides(database.db, worldOf(ctx).spawnOverrides);
  await guildOf(ctx).load();
  ctx.world.start();
  const running = await listen(ctx, config.port, config.host);
  return {
    ctx,
    database,
    running,
    port: running.port,
    async stop() {
      ctx.world.stop();
      await running.close();
      if (!opts.database) await database.close();
    },
  };
}
