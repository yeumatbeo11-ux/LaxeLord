import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadConfig, loadDotEnv } from "../config.js";
import { openDatabase } from "./client.js";
import { seedAll } from "./seed-data.js";

loadDotEnv();
const config = loadConfig();
if (!existsSync(join(config.cacheDir, "data", "gamedata.json"))) {
  console.warn(`no ${config.cacheDir}/data/gamedata.json: only an empty database can be seeded, with classes and the account (set GAMEDATA_DIR)`);
}
const database = await openDatabase({ url: config.databaseUrl, dataDir: config.dataDir });
try {
  await database.migrate();
  const { report, account, accountId } = await seedAll(database, config.cacheDir);
  for (const [table, n] of Object.entries(report)) console.log(`${table.padEnd(18)} ${n}`);
  if (accountId === undefined) {
    console.warn(`account ${account} NOT seeded: DATABASE_URL is set, so SEED_PASSWORD must be given explicitly`);
  } else {
    console.log(`account ${account} (id ${accountId})`);
  }
} finally {
  await database.close();
}
