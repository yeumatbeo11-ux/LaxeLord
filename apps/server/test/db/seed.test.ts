import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, type Database } from "../../src/db/client.js";
import { seedAll } from "../../src/db/seed-data.js";
import { accounts, classTemplates, expLevels, skillEffects, skillTemplates } from "../../src/db/tables.js";
import { startKit } from "../../src/core/creation.js";
import { verifyPassword } from "../../src/core/password.js";
import { itemRules } from "../../src/game/items/schema.js";
import { whileFailing } from "../helpers.js";

let database: Database;
let cacheDir = "";

beforeEach(async () => {
  database = await openDatabase({ dataDir: "memory" });
  await database.migrate();
  cacheDir = mkdtempSync(join(tmpdir(), "laxelore-seed-"));
  mkdirSync(join(cacheDir, "data", "items"), { recursive: true });
  const skill = { code: 1000, baseId: 100, level: 1, name: "Slash" };
  writeFileSync(join(cacheDir, "data", "gamedata.json"), JSON.stringify({ skills: [skill], exp: [10, 20] }));
  const levels = [[0, 0, 5, 0, 0, 0, [], 0, []]];
  writeFileSync(join(cacheDir, "data", "items", "skills.json"), JSON.stringify({ skills: [[100, "", "", 0, 0, levels]] }));
});

afterEach(async () => {
  await database.close();
  rmSync(cacheDir, { recursive: true, force: true });
});

test("a seed that fails midway leaves the previous rows", async () => {
  const { db } = database;
  await db.insert(expLevels).values({ level: 99, exp: 1 });
  await db.insert(skillEffects).values({ code: 9999 });
  // skill_effects is the last table of the last domain seed; accounts come after it.
  for (const table of ["skill_effects", "accounts"]) {
    await whileFailing(db, "insert", table, async () => {
      await assert.rejects(seedAll(database, cacheDir, {}), (e: Error) => /simulated failure/.test(String(e.cause)));
    });
    assert.deepEqual(await db.select().from(expLevels), [{ level: 99, exp: 1 }]);
    assert.deepEqual((await db.select().from(skillEffects)).map((r) => r.code), [9999]);
    assert.equal((await db.select().from(classTemplates)).length, 0);
  }

  await seedAll(database, cacheDir, {});
  assert.deepEqual((await db.select().from(expLevels)).map((r) => r.exp), [10, 20]);
  assert.deepEqual((await db.select().from(skillEffects)).map((r) => r.code), [1000]);
  assert.equal((await db.select().from(accounts)).length, 1);
});

test("real Postgres gets no account without an explicit SEED_PASSWORD", async () => {
  const { db } = database;
  const postgres: Database = { ...database, kind: "postgres" };
  for (const env of [{}, { SEED_PASSWORD: "" }]) {
    assert.equal((await seedAll(postgres, cacheDir, env)).accountId, undefined);
  }
  assert.equal((await db.select().from(accounts)).length, 0);
  assert.equal((await db.select().from(classTemplates)).length, 8);

  assert.ok((await seedAll(postgres, cacheDir, { SEED_PASSWORD: "chosen" })).accountId);
  const [made] = await db.select().from(accounts);
  assert.ok(await verifyPassword("chosen", made!.passwordHash));
});

test("missing gamedata.json seeds an empty database but never wipes a seeded one", async () => {
  const missing = join(cacheDir, "nowhere");
  await seedAll(database, missing, {});
  await seedAll(database, missing, {});
  await seedAll(database, cacheDir, {});
  await assert.rejects(seedAll(database, missing, {}), /refusing to wipe/);
  assert.equal((await database.db.select().from(skillTemplates)).length, 1);
});

test("every class starts with its equipment at full durability", async () => {
  const { db } = database;
  await seedAll(database, cacheDir, {});
  const classes = await db.select().from(classTemplates);
  const worn = [...new Set(classes.flatMap((c) => c.startEquip.filter((id) => id !== 0)))];
  await db.insert(itemRules).values(worn.map((id) => ({ id, durability: 33 })));
  for (const c of classes) {
    const equip = (await startKit(db, c)).items.filter((i) => i.container === 3);
    assert.ok(equip.length > 0, c.name);
    for (const i of equip) assert.equal(i.durability, 33, `${c.name}: item ${i.itemId}`);
  }
});
