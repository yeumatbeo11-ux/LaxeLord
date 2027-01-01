import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, Page } from "playwright-core";
import { startApp, type App } from "../../src/app.js";
import { openDatabase, type Database } from "../../src/db/client.js";
import { seedGameData } from "../../src/db/seed-data.js";
import { loadConfig, REPO_ROOT, type Config } from "../../src/config.js";
import { customMonsters } from "../../src/game/monsters/index.js";
import { MonsterObject, worldOf } from "../../src/game/world/index.js";

const CLIENT_PORT = Number(process.env.E2E_CLIENT_PORT ?? 5174);
const CLIENT_DIR = join(REPO_ROOT, "apps", "client");
const TOKEN = "a-token-only-for-tests";
const MIODEN = 40006;
const CHOGATH = 10900;
const CELL = 25;

const dir = mkdtempSync(join(tmpdir(), "laxe-editor-"));
const file = join(dir, "custom-spawns.json");
let database: Database;
let app: App;
let config: Partial<Config>;
let vite: ChildProcess | undefined;
let browser: Browser | undefined;
let page: Page;

before(async () => {
  writeFileSync(file, "{}\n");
  database = await openDatabase({ dataDir: "memory" });
  await database.migrate();
  await seedGameData(database.db, loadConfig().cacheDir);
  config = { port: 0, host: "127.0.0.1", databaseUrl: undefined, worldBossMinutes: 0, spawnFile: file, spawnEditorToken: TOKEN };
  // On a map that has observed and seeded monsters too.
  customMonsters.get(CHOGATH)!.spawns = [{ mapId: MIODEN, x: 352, y: 430, radius: 4 }];
  app = await startApp({ database, config });
  config.port = app.port;
  vite = spawn(process.execPath, [join(CLIENT_DIR, "node_modules", "vite", "bin", "vite.js"), "--port", String(CLIENT_PORT), "--strictPort"], {
    cwd: CLIENT_DIR,
    env: { ...process.env, LAXE_SERVER: `ws://127.0.0.1:${app.port}` },
    stdio: "ignore",
  });
  for (const end = Date.now() + 60_000; !(await fetch(`http://localhost:${CLIENT_PORT}/editor.html`).then((r) => r.ok, () => false)); ) {
    if (Date.now() > end || vite.exitCode !== null) throw new Error("vite does not start");
    await new Promise((r) => setTimeout(r, 300));
  }
  const { launch } = await import("./drive/browser.ts");
  browser = await launch();
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("pageerror", (e) => console.log(`[pageerror] ${e.message}`));
});
after(async () => {
  await browser?.close();
  vite?.kill();
  await app?.stop();
  await database?.close();
  rmSync(dir, { recursive: true });
});

const flagCount = async (): Promise<number> => Number(/^(\d+) flags/.exec((await page.textContent("#message")) ?? "")?.[1]);
const home = async (): Promise<number[][]> =>
  [...(await worldOf(app.ctx).map(MIODEN))!.objects.values()]
    .filter((o): o is MonsterObject => o instanceof MonsterObject && o.templateId === CHOGATH)
    .map((m) => [m.home.x / CELL, m.home.y / CELL]);

test("Cho'Gath's flag is dragged, saved with Ctrl+S, and it stands there after a restart", { timeout: 180_000 }, async () => {
  await page.goto(`http://localhost:${CLIENT_PORT}/editor.html`);
  await page.fill("#token", "not-the-right-token");
  await page.click("#open button");
  await page.waitForFunction(() => document.getElementById("message")!.textContent === "Wrong token.");
  await page.fill("#token", TOKEN);
  await page.click("#open button");
  await page.waitForFunction(() => /^\d+ flags/.test(document.getElementById("message")!.textContent!));
  assert.ok((await flagCount()) > 24);
  assert.equal(await page.isVisible("#restart"), false);

  const [was] = await home();
  assert.ok(was);
  // As main.ts fits the map into the canvas.
  const { rect } = (await worldOf(app.ctx).map(MIODEN))!.data;
  const [x0, y0, x1, y1] = rect as [number, number, number, number];
  const box = (await page.locator("#view").boundingBox())!;
  const scale = Math.min(box.width / (x1 - x0), box.height / (y1 - y0));
  const px = (x: number): number => box.x + box.width / 2 + (x - (x0 + x1) / 2) * scale;
  const py = (y: number): number => box.y + box.height / 2 + ((y0 + y1) / 2 - y) * scale;
  await page.mouse.move(px(was[0]!), py(was[1]!));
  await page.mouse.down();
  await page.mouse.move(px(was[0]! + 10), py(was[1]! + 10), { steps: 4 });
  await page.mouse.move(px(was[0]! + 20), py(was[1]! + 15), { steps: 4 });
  await page.mouse.up();
  assert.match((await page.textContent("#name"))!, /Cho'Gath/);
  const x = Number(await page.inputValue("#x"));
  const y = Number(await page.inputValue("#y"));
  assert.ok(Math.abs(x - was[0]! - 20) < 2 && Math.abs(y - was[1]! - 15) < 2, `${x},${y}`);

  await page.keyboard.press("Control+z");
  assert.equal(await page.isDisabled("#save"), true);
  await page.keyboard.press("Control+y");
  assert.equal(await page.isDisabled("#save"), false);
  await page.fill("#radius", "8");
  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => document.getElementById("message")!.textContent!.startsWith("Saved"));
  assert.equal(await page.isVisible("#restart"), true);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { [MIODEN]: { [CHOGATH]: [[x, y, 8]] } });

  // The search, a new flag by double-click, and its removal; none of it is saved.
  await page.fill("#search", "cho'g");
  assert.equal(await page.locator("#monsters option").count(), 1);
  await page.mouse.dblclick(px(x0 + 40), py(y1 - 40));
  assert.match((await page.textContent("#name"))!, /Cho'Gath/);
  await page.keyboard.press("Delete");
  assert.equal(await page.textContent("#name"), "No flag selected");
  if (process.env.E2E_SHOT) await page.screenshot({ path: process.env.E2E_SHOT });

  await app.stop();
  app = await startApp({ database, config });
  const now = await home();
  assert.equal(now.length, 2, "radius 8 is two of them");
  assert.deepEqual(now[0], [x, y]);
});
