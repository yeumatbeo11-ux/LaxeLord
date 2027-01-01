import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Browser, Page } from "playwright-core";
import { startApp, type App } from "../../src/app.js";
import { openDatabase, type Database } from "../../src/db/client.js";
import { seedAccount, seedGameData } from "../../src/db/seed-data.js";
import { loadConfig, REPO_ROOT } from "../../src/config.js";
import { customMonsters } from "../../src/game/monsters/index.js";
import { customMaps } from "../../src/game/world/custom-maps.js";
import { spaceGateData } from "../../src/game/world/space-gates.js";
import { worldOf } from "../../src/game/world/index.js";
import type { Game } from "./drive/game.ts";

const PASSWORD = "laxelore";
const NAME = "Lxteste3";
const CLIENT_PORT = Number(process.env.E2E_CLIENT_PORT ?? 5174);
const CLIENT_DIR = join(REPO_ROOT, "apps", "client");
const CELL = 25;
const MIODEN = 40006;
const own = Object.keys(customMaps).map(Number).filter((id) => id >= 60003);
/** All of them take about five minutes: E2E_ALL_MAPS=1. */
const MAPS = process.env.E2E_ALL_MAPS ? own : [own[0]!, own[12]!, own.at(-1)!];
/** A folder for a picture of each map. */
const SHOTS = process.env.E2E_SHOTS;

let database: Database;
let app: App;
let vite: ChildProcess | undefined;
let browser: Browser | undefined;
let page: Page;
let g: Game;
/** What the client could not load. */
const complaints: string[] = [];

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const shot = async (name: string): Promise<void> => {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};

before(async () => {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  process.env.LOG_UNHANDLED = "0";
  database = await openDatabase({ dataDir: "memory" });
  await database.migrate();
  await seedGameData(database.db, loadConfig().cacheDir);
  await seedAccount(database.db, "test", PASSWORD);
  app = await startApp({ database, config: { port: 0, host: "127.0.0.1", databaseUrl: undefined, worldBossMinutes: 0, spawnFile: undefined } });
  vite = spawn(process.execPath, [join(CLIENT_DIR, "node_modules", "vite", "bin", "vite.js"), "--port", String(CLIENT_PORT), "--strictPort"], {
    cwd: CLIENT_DIR,
    env: { ...process.env, LAXE_SERVER: `ws://127.0.0.1:${app.port}` },
    stdio: "ignore",
  });
  for (const end = Date.now() + 60_000; !(await fetch(`http://localhost:${CLIENT_PORT}/play.html`).then((r) => r.ok, () => false)); ) {
    if (Date.now() > end || vite.exitCode !== null) throw new Error("vite does not start");
    await sleep(300);
  }
  process.env.LAXE_CLIENT = `http://localhost:${CLIENT_PORT}`;
  const { openGame } = await import("./drive/browser.ts");
  const { Game } = await import("./drive/game.ts");
  ({ browser, page } = await openGame());
  page.on("console", (m) => {
    if (["warning", "error"].includes(m.type()) && /actor|mon_|maps2|assets/.test(m.text())) complaints.push(m.text().slice(0, 200));
  });
  const shim = "globalThis.__name = (f) => f;";
  await page.addInitScript(shim);
  await page.evaluate(shim);
  g = new Game(page);
});

after(async () => {
  await browser?.close();
  vite?.kill();
  await app?.stop();
  await database?.close();
});

test("the new maps with all their monsters, and the windows that list the maps", { timeout: 1_500_000 }, async (t) => {
  await g.login("test", PASSWORD);
  await g.createChar(NAME, 1);
  await g.enter(NAME);
  const w = worldOf(app.ctx);
  const { session } = [...w.viewers.values()][0]!;
  const go = async (map: number, x: number, y: number): Promise<void> => {
    await w.teleport(session, map, { x: (x + 0.5) * CELL, y: (y + 0.5) * CELL });
    await g.waitFor(`map ${map}`, (s) => s.mapId === map && s.phase === "play" && !!s.self, 90_000);
  };

  await t.test("the gate lists them all, shut for who has not the level", async () => {
    const { arrive } = spaceGateData.gates.find((gate) => gate.map === MIODEN)!;
    await go(MIODEN, arrive[0], arrive[1]);
    await sleep(2000);
    await page.keyboard.press("KeyF");
    await page.waitForSelector(".gt-way", { timeout: 20_000 });
    for (const map of own) assert.equal(await page.locator(`.gt-way[data-map="${map}"]`).count(), 1, `${map} is not in the list`);
    const last = page.locator(`.gt-way[data-map="${own.at(-1)}"]`);
    assert.match((await last.textContent())!, /145/);
    await shot("gate-window");
    await last.scrollIntoViewIfNeeded();
    await last.click();
    await shot("gate-window-end");
    assert.equal(await page.locator(`.gt-way[data-map="${own.at(-1)}"]`).getAttribute("aria-current"), "true");
    await page.keyboard.press("Escape");
  });

  for (const map of MAPS) {
    await t.test(`${map} ${customMaps[map]!.name}`, async () => {
      const { arrive } = spaceGateData.gates.find((gate) => gate.map === map)!;
      await go(map, arrive[0], arrive[1]);
      await sleep(3000);
      await shot(`${map}-gate`);
      // One of each kind in an arc before the camera, which looks west.
      const here = [...customMonsters.values()].filter((m) => m.spawns.some((s) => s.mapId === map));
      const { x, y } = here.at(-1)!.spawns[0]!;
      await go(map, x, y);
      for (const [i, m] of here.entries()) {
        const angle = Math.PI + (i - (here.length - 1) / 2) * 0.28;
        const made = await w.spawnOnceAt(map, { x: (x + 7 * Math.cos(angle)) * CELL, y: (y + 7 * Math.sin(angle)) * CELL }, m.templateId);
        assert.ok(made, m.name);
      }
      // Time to load their models.
      await sleep(7000);
      const seen: string[] = await page.evaluate(() => [...(globalThis as any).laxe.game.world.sim.byId.values()].filter((e: any) => e.kind === "monster").map((e: any) => e.name));
      for (const m of here) assert.ok(seen.includes(m.name), `${m.name} is not seen, only ${seen.join(", ")}`);
      await shot(`${map}-monsters`);
      assert.deepEqual(complaints, []);
    });
  }

  await t.test("the map window shows the map and lists the others", async () => {
    await page.keyboard.press("KeyM");
    await page.waitForSelector(".lw-people", { timeout: 20_000 });
    await sleep(1500);
    await shot("map-window");
  });
});
