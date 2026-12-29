import { loadConfig, loadDotEnv } from "../config.js";
import { openDatabase } from "./client.js";

loadDotEnv();
const config = loadConfig();
const database = await openDatabase({ url: config.databaseUrl, dataDir: config.dataDir });
await database.migrate();
console.log(`migrations applied (${database.kind})`);
await database.close();
