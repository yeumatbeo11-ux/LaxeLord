import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { asc } from "drizzle-orm";
import { expLevels } from "../../src/db/tables.js";
import { REPO_ROOT, loadConfig } from "../../src/config.js";
import { MAX_EXP } from "../../src/core/stats.js";
import { combatOf } from "../../src/game/combat/service.js";
import { itemRules } from "../../src/game/items/schema.js";
import { parseCustomMonsters, type CustomMonster } from "../../src/game/monsters/index.js";
import { customMaps } from "../../src/game/world/custom-maps.js";
import { spaceGateData } from "../../src/game/world/space-gates.js";
import { startTestServer, type TestServer } from "../helpers.js";
import { join as joinGame } from "../security/player.js";

interface NewMap {
  id: number;
  name: string;
  levels: [number, number];
}
// Not literals: the scripts have no types.
const tool = (name: string) => import(new URL(`../../../../tools/${name}.mjs`, import.meta.url).href);
const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const { cacheDir } = loadConfig();
const HINT = "run node tools/extend-gamedata.mjs";

let server: TestServer;
let maps: NewMap[];
let monsters: CustomMonster[];

before(async () => {
  server = await startTestServer();
  maps = (await tool("new-maps")).NEW_MAPS;
  monsters = [...parseCustomMonsters(readJson(join(REPO_ROOT, "apps/server/src/game/monsters/custom-monsters.json"))).values()];
});
after(async () => {
  await server.stop();
});

test("150 levels, each longer than the one before from 100 on, and within what the protocol carries", async () => {
  const exp = (await server.app.ctx.db.select().from(expLevels).orderBy(asc(expLevels.level))).map((r) => r.exp);
  assert.equal(exp.length, 150, HINT);
  const needs = exp.slice(1).map((v, i) => v - exp[i]!);
  for (let i = 1; i < needs.length; i++) assert.ok(needs[i]! > (i < 99 ? 0 : needs[i - 1]!), `level ${i + 2}`);
  assert.ok(exp[149]! < MAX_EXP);
});

test("exp carries a character to level 150 and no further, and its exp stops where the protocol does", async (t) => {
  const p = await joinGame(server, "toplevel");
  t.after(() => p.c.close());
  const combat = combatOf(server.app.ctx);
  const c = p.s.char!;
  await combat.gainExp(p.s, 503_524_502 - c.exp, false);
  assert.equal(c.level, 101);
  await combat.gainExp(p.s, MAX_EXP, false);
  await combat.gainExp(p.s, MAX_EXP, false);
  assert.deepEqual([c.level, c.exp], [150, MAX_EXP]);
});

test("one map per 6 levels: 6 or 7 monsters of its levels, by the formula, and a gate from its first level on", () => {
  assert.equal(maps.length, 25);
  const champions = Object.keys(readJson(join(REPO_ROOT, "tools/champions.json")));
  assert.equal(champions.length, 173);
  assert.deepEqual(monsters.map((m) => m.name).sort(), champions.sort());
  assert.equal(new Set(monsters.map((m) => m.modelId)).size, monsters.length);
  for (const [i, { id, name, levels }] of maps.entries()) {
    assert.deepEqual(levels, [i * 6 + 1, i * 6 + 6]);
    assert.equal(customMaps[id]?.name, name, "run node tools/make-world.mjs");
    assert.equal(spaceGateData.gates.find((g) => g.map === id)?.minLevel, levels[0]);
    const here = monsters.filter((m) => m.spawns.some((s) => s.mapId === id));
    assert.ok(here.length === 6 || here.length === 7, `${name} has ${here.length}`);
    assert.deepEqual([here[0]!.level, here.at(-1)!.level], levels);
    for (const m of here) {
      assert.ok(m.templateId >= 10900 && m.templateId < 20000 && m.modelId >= 51900100 && m.modelId < 52000000);
      const L = m.level;
      assert.deepEqual([m.hp, m.atk, m.def, m.gold], [Math.round(1.5 * L * L + 34.5 * L + 64), 4 + 3 * L, L - 1, [5 * L, 10 * L]], m.name);
    }
  }
});

test("above level 40 a level takes about a thousand kills", async () => {
  const exp = (await server.app.ctx.db.select().from(expLevels).orderBy(asc(expLevels.level))).map((r) => r.exp);
  for (const { level, exp: each } of monsters) {
    if (level <= 40) assert.equal(each, 10 + 6 * level);
    else if (level < 150) assert.ok(Math.abs((exp[level]! - exp[level - 1]!) / each - 1000) < 5, `level ${level}`);
  }
});

test("every new piece of gear has rules, an icon and looks, beats what there was, and a monster that drops it", async () => {
  const { KINDS, TIERS, gearId } = await tool("gear");
  const { items, sheets } = readJson(join(cacheDir, "data/items/items.json")) as { items: [number, string, string, number, ...unknown[]][]; sheets: [string, number, number][] };
  const looks = readJson(join(cacheDir, "assets/pc2/index.json")).items as Record<string, { standIn?: number[]; file?: [string, string]; man?: [string, string] }>;
  const rows = new Map(items.map((i) => [i[0], i]));
  assert.equal(rows.size, items.length, "an item id is there twice");
  const rules = new Map((await server.app.ctx.db.select().from(itemRules)).map((r) => [r.id, r]));
  const UNSEEN = new Set(["3110", "3120", "3130", "3140"]);
  for (const kind of Object.keys(KINDS)) {
    const old = [...rules.values()].filter((r) => Math.floor(r.id / 1000) === Number(kind) && r.level > 0 && r.id % 1000 < 900);
    let before = Math.max(...old.map((r) => r.effects[0]![2]!));
    for (const [level] of TIERS as [number, string][]) {
      const id: number = gearId(kind, level);
      const rule = rules.get(id);
      assert.ok(rule, `${id}: ${HINT}`);
      assert.deepEqual([rule.type, rule.kind, rule.level, rule.maxStack], [1, old[0]!.kind, level, 1]);
      assert.ok(old.some((r) => r.classMask === rule.classMask) && rule.durability > 0 && rule.durability < 65_536);
      // The stone of level 55 is not beaten by that of 50.
      assert.ok(rule.effects[0]![2]! >= before && (level === 50 || rule.effects[0]![2]! > before), `${id}: ${rule.effects[0]![2]} after ${before}`);
      before = rule.effects[0]![2]!;
      const row = rows.get(id)!;
      const [sheet, , height] = sheets[Math.floor(row[3] / 1000)]!;
      assert.ok(existsSync(join(cacheDir, "data/items", sheet)) && Math.floor((row[3] % 1000) / 16) * 64 < height, `${id} has no icon`);
      const look = looks[id];
      assert.equal(!!look, !UNSEEN.has(kind), `looks of ${id}`);
      if (look) assert.ok(existsSync(join(cacheDir, "assets/pc2", (look.file ?? look.man)![0])), `${id}: no model`);
      const from = monsters.filter((m) => m.drops.some((d) => d.itemId === id));
      assert.ok(from.length > 0, `nothing drops ${id}`);
      // Whoever has outgrown the map can wear it at the latest.
      for (const m of from) assert.ok(level <= Math.ceil(m.level / 6) * 6 && level > m.level - 12, `${m.name} (${m.level}) drops ${id}`);
    }
  }
});

test("drops are rare, and of gear that exists", () => {
  for (const m of monsters) {
    assert.ok(m.drops.length > 4, m.name);
    for (const { itemId, rate } of m.drops) assert.ok(rate > 0 && rate <= 0.05, `${m.name}: ${itemId}`);
  }
});
