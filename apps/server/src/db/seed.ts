import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadConfig, loadDotEnv } from "../config.js";
import { openDatabase } from "./client.js";
import { seedAccount, seedGameData } from "./seed-data.js";

loadDotEnv();
const config = loadConfig();
if (!existsSync(join(config.cacheDir, "data", "gamedata.json"))) {
  console.warn(`no ${config.cacheDir}/data/gamedata.json: seeding only classes and the account (set GAMEDATA_DIR)`);
}
const database = await openDatabase({ url: config.databaseUrl, dataDir: config.dataDir });
await database.migrate();
const report = await seedGameData(database.db, config.cacheDir);
for (const [table, n] of Object.entries(report)) console.log(`${table.padEnd(18)} ${n}`);
const account = process.env.SEED_ACCOUNT ?? "test";
const id = await seedAccount(database.db, account, process.env.SEED_PASSWORD ?? "laxelore", !!process.env.SEED_PASSWORD);
console.log(`account ${account} (id ${id})`);
await database.close();
