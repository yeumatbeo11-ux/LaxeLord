import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { startApp, type App } from "../../src/app.js";
import { openDatabase, type Database } from "../../src/db/client.js";
import { seedAccount, seedGameData } from "../../src/db/seed-data.js";
import { loadConfig, REPO_ROOT } from "../../src/config.js";
import { worldOf } from "../../src/game/world/index.js";
import { combatOf } from "../../src/game/combat/service.js";
import { cryptOf } from "../../src/game/crypt/index.js";
import { Ground, MARKET_MAP } from "../../src/game/market/data.js";
import { marketGoods, marketShops } from "../../src/game/market/schema.js";
import { npcOf } from "../../src/game/npc/service.js";
import { book, quests } from "../../src/game/npc/quests.js";
import { gmCommand } from "../../src/game/gm/service.js";
import { MOUNTS, mountsOf } from "../../src/game/mounts/index.js";
import { BOUNTY_NPC, listedBounties } from "../../src/game/npc/bounty-data.js";
import type { Browser, Page } from "playwright-core";
import type { Game, State } from "./drive/game.ts";

const ACCOUNT = "test";
const PASSWORD = process.env.SEED_PASSWORD ?? "laxelore";
const NAME = "Lxteste2";
const CLIENT_PORT = Number(process.env.E2E_CLIENT_PORT ?? 5174);
const CLIENT_DIR = join(REPO_ROOT, "apps", "client");
const MIODEN = 40006;
const TWILIGHT = 40003;
const PIRRO = { name: "Pirro", at: [347, 299] as const };
const CRIST = { at: [205, 294] as const };
/** "The Art Left by the Elves": Pirro sends the player to Crist. */
const TO_CRIST = 10370;
/** "Nia's Test": five Scarecrows, which stand beside her. */
const NIAS_TEST = 10080;
const NIA = { at: [357, 450] as const };
const DANVIAN = { at: [359, 379] as const };
const BOOTS = 2123001;
const POTIONS = [5111001, 5112001];

let database: Database;
let app: App;
let vite: ChildProcess | undefined;
let browser: Browser | undefined;
let page: Page;
let g: Game;
let putBacks = 0;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function until<T>(what: string, probe: () => Promise<T | undefined | false>, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await probe();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await sleep(300);
  }
}

async function startVite(upstream: string): Promise<void> {
  vite = spawn(process.execPath, [join(CLIENT_DIR, "node_modules", "vite", "bin", "vite.js"), "--port", String(CLIENT_PORT), "--strictPort"], {
    cwd: CLIENT_DIR,
    env: { ...process.env, LAXE_SERVER: upstream },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  vite.stdout!.on("data", (c: Buffer) => (out += c.toString()));
  vite.stderr!.on("data", (c: Buffer) => (out += c.toString()));
  await until(
    "vite up",
    async () => {
      if (vite!.exitCode !== null) throw new Error(`vite exited: ${out}`);
      return fetch(`http://localhost:${CLIENT_PORT}/play.html`).then((r) => r.ok, () => false);
    },
    60_000,
  );
}

function stopVite(): void {
  vite?.kill();
}

const store = <T>(fn: string, arg?: unknown): Promise<T> =>
  page.evaluate(
    ([fn, arg]) => new Function("s", "arg", `return (${fn})(s, arg)`)((globalThis as any).laxe.game.host.items.store, arg),
    [fn, arg] as const,
  ) as Promise<T>;
const bag = (): Promise<{ money: number; bag: [number, number, number][] }> =>
  store("(s) => ({ money: s.stats.money, bag: s.bag.map((it, i) => (it ? [i, it.id, it.count] : null)).filter(Boolean) })");
const near = (s: State, x: number, y: number, d: number): boolean => !!s.self && Math.hypot(s.self.x - x, s.self.y - y) <= d;

/** The client's character jumps 60 cells without the server's leave, as with a cheat: the server must win, once, and play goes on. */
async function cheat(): Promise<void> {
  const w = worldOf(app.ctx);
  const player = [...w.viewers.values()][0]!.player;
  const was = putBacks;
  const { x, y } = player.at(w.now());
  await page.evaluate(() => {
    const { movement } = (globalThis as any).laxe.game.world.sim.me;
    movement.me.pos.x += 1500;
    movement.untold = true;
    movement.tell(true);
  });
  await until("put back", async () => putBacks > was);
  await sleep(500);
  const s = await g.state();
  assert.ok(near(s, x / 25, y / 25, 2), `put back to ${s.self?.x},${s.self?.y} instead of ${x / 25},${y / 25}`);
  await g.walkTo(s.self!.x, s.self!.y + 4, { near: 1, ms: 30_000 });
  const at = player.at(w.now());
  assert.ok(near(await g.state(), at.x / 25, at.y / 25, 2), "client and server disagree after walking on");
  assert.equal(putBacks, was + 1);
}

before(async () => {
  const { warn } = console;
  console.warn = (...args) => {
    if (String(args[0]).includes(" put back at ")) putBacks++;
    warn(...args);
  };
  process.env.LOG_UNHANDLED = "0";
  database = await openDatabase({ dataDir: "memory" });
  await database.migrate();
  await seedGameData(database.db, loadConfig().cacheDir);
  await seedAccount(database.db, ACCOUNT, PASSWORD);
  app = await startApp({ database, config: { port: 0, host: "127.0.0.1", databaseUrl: undefined, worldBossMinutes: 0, spawnFile: undefined } });
  await startVite(`ws://127.0.0.1:${app.port}`);
  process.env.LAXE_CLIENT = `http://localhost:${CLIENT_PORT}`;
  const { openGame } = await import("./drive/browser.ts");
  const { Game } = await import("./drive/game.ts");
  ({ browser, page } = await openGame());
  const shim = "globalThis.__name = (f) => f;";
  await page.addInitScript(shim);
  await page.evaluate(shim);
  g = new Game(page);
});

after(async () => {
  await browser?.close();
  stopVite();
  await app?.stop();
  await database?.close();
});

test("player script on our own server", { timeout: 900_000 }, async (t) => {
  await t.test("login and character list", async () => {
    const chars = await g.login(ACCOUNT, PASSWORD);
    assert.ok(Array.isArray(chars));
  });

  await t.test("create a character", async () => {
    const made = await g.createChar(NAME, 1);
    assert.equal(made.classId, 1);
    assert.equal(made.level, 1);
  });

  await t.test("enter the world and see NPCs and monsters", async () => {
    const s = await g.enter(NAME);
    assert.equal(s.mapId, MIODEN);
    const seen = await g.seen();
    assert.ok(seen.some((e) => e.kind === "npc"), "no NPCs in sight");
    assert.ok(seen.some((e) => e.kind === "monster"), "no monsters in sight");
    const first = page.locator(".lw-track.is-followed");
    await first.waitFor();
    assert.match(await first.innerText(), /Fighter Training/, "the first quest is followed from the start");
  });

  await t.test("walk", async () => {
    const from = (await g.state()).self!;
    const s = await g.travel(from.x, from.y - 10, 1.5);
    assert.ok(near(s, from.x, from.y - 10, 2), `stopped at ${s.self?.x},${s.self?.y}`);
  });

  await t.test("chat: what the server sends back shows in its channel", async () => {
    const lines = (kind: string): Promise<string[]> =>
      page.evaluate((k) => [...document.querySelectorAll(`.sx-chat .is-${k}`)].map((e) => e.textContent ?? ""), kind);
    const cases = [
      ["hello nearby", "normal", "hello nearby"],
      ["/s xin chào", "shout", "xin chào"],
      ["/t selling", "trade", "selling"],
      ["/w Nobody hi", "notice", "Nobody is not online."],
    ] as const;
    for (const [typed, kind, shown] of cases) {
      await g.key("Enter");
      await page.keyboard.type(typed);
      await page.keyboard.press("Enter");
      const line = await until(`"${typed}" in the chat`, async () => (await lines(kind)).find((l) => l.includes(shown)));
      if (kind !== "notice") assert.ok(line.includes(NAME), line);
    }
  });

  await t.test("kill a monster and pick up the drop", async () => {
    const me = (await g.state()).self!;
    const mob = (await g.seen())
      .filter((e) => e.kind === "monster" && !e.dead)
      .sort((a, b) => Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y))[0]!;
    assert.ok(mob, "no monster to attack");
    const hpOf = (): Promise<number | null> =>
      page.evaluate((id) => {
        const w = (globalThis as any).laxe.game.world;
        const e = w.sim.entity(id);
        if (w.sim.self.targetId !== id) w.sim.intent({ t: "select", id });
        return e && !e.dead ? e.hp : null;
      }, mob.id);
    const hp0 = await hpOf();
    for (let i = 0; i < 40 && (await hpOf()); i++) {
      await g.key("Digit1");
      await sleep(1200);
    }
    assert.equal(await hpOf(), null, `monster did not die (hp ${hp0})`);
    const money0 = (await bag()).money;
    const drop = await until("drop on the ground", () =>
      store<number | undefined>("(s) => s.ground().find((x) => x.mine)?.objectId"),
    );
    await store("(s, o) => s.pickUp(o)", drop);
    const money = await until("gold in the bag", async () => {
      const b = await bag();
      return b.money > money0 && b.money;
    });
    assert.ok(money > money0);
  });

  await t.test("pick up items: by a click, and with auto attack", async () => {
    const w = worldOf(app.ctx);
    const { player } = [...w.viewers.values()][0]!;
    const count = async (id: number): Promise<number> => (await bag()).bag.reduce((n, [, it, c]) => (it === id ? n + c : n), 0);
    const drop = async (itemId: number, cells: number): Promise<number> => {
      const { x, y } = player.at(w.now());
      const { id } = w.dropItem(player.mapId, { x: x + cells * 25, y }, itemId, 1, 0)!;
      await until("the item in sight", () => store<boolean>("(s, o) => s.groundHas(o)", id));
      return id;
    };
    const [hp, mp] = POTIONS as [number, number];
    const picked = (itemId: number, had: number, id: number, ms?: number): Promise<boolean> =>
      until(`item ${itemId} in the bag`, async () => (await count(itemId)) === had + 1 && !(await store<boolean>("(s, o) => s.groundHas(o)", id)), ms);

    const [hadHp, hadMp] = [await count(hp), await count(mp)];
    const clicked = await drop(hp, 0);
    await page.evaluate((id) => (globalThis as any).laxe.game.host.tap(id), clicked);
    await picked(hp, hadHp, clicked);

    const setLoot = (on: boolean): Promise<void> => page.evaluate((on) => void ((globalThis as any).laxe.game.host.auto.loot.on = on), on);
    await setLoot(true);
    const auto = await drop(mp, 4);
    await g.key("KeyZ");
    await picked(mp, hadMp, auto, 60_000);
    await g.key("KeyZ");
    await setLoot(false);
  });

  await t.test("the bag: five pages in one row, sorted by its button; an item and gold dropped and picked up", async () => {
    await page.keyboard.press("KeyI");
    const sort = page.locator(".it-pages .it-sort:visible");
    await sort.waitFor();
    const tabs = await page.locator(".it-pages .it-tab:visible").evaluateAll((all) => all.map((tab) => tab.getBoundingClientRect().top));
    assert.deepEqual([tabs.length, new Set(tabs).size], [5, 1]);
    const { bag: was, money } = await bag();
    await store("(s) => s.move({ place: \"bag\", slot: s.bag.findIndex(Boolean) }, { place: \"bag\", slot: 99 })");
    await until("an item on the last page", () => store<boolean>("(s) => s.bag[99] !== null"));
    await sort.click();
    await until("sorted", async () => (await bag()).bag.every(([slot], i) => slot === i));
    assert.equal((await bag()).bag.length, was.length);

    const stack = (await bag()).bag.find(([, , n]) => n > 1)!;
    await store("(s, from) => s.move({ place: \"bag\", slot: from }, { place: \"bag\", slot: 99 }, 1)", stack[0]);
    const split = await until("one of the stack on the last page", async () => (await bag()).bag.some(([slot]) => slot === 99) && (await bag()).bag);
    assert.deepEqual(split.filter(([slot]) => slot === stack[0] || slot === 99), [[stack[0], stack[1], stack[2] - 1], [99, stack[1], 1]]);
    await store("(s) => s.sort(\"bag\")");
    await until("the stack whole again", async () => (await bag()).bag.length === was.length);

    for (const set of [1, 0]) {
      await page.locator(`[aria-label="Weapon set ${set + 1}"]:visible`).click();
      await until(`weapon set ${set + 1} in hand`, () =>
        page.evaluate((set) => {
          const { host, world } = (globalThis as any).laxe.game;
          return host.items.store.weaponSet === set && world.sim.me.entity.look.weaponSet === set;
        }, set),
      );
    }
    await page.keyboard.press("KeyI");

    const [[, itemId, count]] = (await bag()).bag as [[number, number, number]];
    const lies = (item: number) => store<number | undefined>("(s, item) => s.ground().find((g) => g.itemId === item)?.objectId", item);
    await store("(s, n) => s.drop(0, n)", count);
    const pile = await until("the item on the ground", () => lies(itemId));
    await store("(s, id) => s.pickUp(id)", pile);
    await until("the item back", async () => (await bag()).bag.length === was.length);
    await store("(s, n) => s.dropMoney(n)", money);
    const gold = await until("the gold on the ground", () => lies(70000));
    assert.equal((await bag()).money, 0);
    await store("(s, id) => s.pickUp(id)", gold);
    await until("the gold back", async () => (await bag()).money === money);
  });

  await t.test("auto attack kills on its own until the player walks", async () => {
    const auto = (): Promise<{ on: boolean; target: number | null; shown: boolean }> =>
      page.evaluate(() => {
        const { controls, world } = (globalThis as any).laxe.game;
        const icon = [...document.querySelectorAll(".ef-row.is-own .ef-icon")].some((i) => i.getAttribute("aria-label")?.startsWith("Auto attack is on"));
        return { on: controls.autoAttacks, target: world.sim.self.targetId, shown: icon };
      });
    await g.startTracker();
    await g.drainTracker();
    await page.evaluate(() => (globalThis as any).laxe.game.world.sim.intent({ t: "select", id: null }));
    await g.key("KeyZ");
    await until("auto attack shown", async () => (await auto()).shown);
    const dead = new Set<number>();
    await until(
      "two monsters killed without a key",
      async () => {
        for (const e of await g.drainTracker()) if (e.e === "die" && e.it.kind === "monster") dead.add(e.it.id);
        return dead.size >= 2;
      },
      120_000,
    );
    assert.ok((await auto()).on);
    const npc = (await g.seen()).find((e) => e.kind === "npc")!;
    assert.ok(npc, "no NPC in sight");
    const select = (id: number | null): Promise<void> =>
      page.evaluate((id) => (globalThis as any).laxe.game.world.sim.intent({ t: "select", id }), id);
    await select(npc.id);
    await sleep(1500);
    assert.equal((await auto()).target, npc.id, "auto attack replaced the NPC the player selected");
    await select(null);
    await until("a monster again", async () => ((await auto()).target ?? npc.id) !== npc.id, 60_000);
    await g.key("KeyW", 300);
    await until("auto attack hidden", async () => !(await auto()).shown);
    assert.equal((await auto()).on, false, "walking did not end auto attack");
    await g.key("KeyZ");
    await g.key("KeyZ");
    assert.equal((await auto()).on, false, "the key did not end auto attack");
  });

  await t.test("an unfocused window draws nothing while auto attack goes on, and focus wakes it", async () => {
    await page.evaluate(() => {
      const w = globalThis as any;
      const { renderer } = w.laxe.game.world;
      const { drawAll } = renderer;
      w.pictures = 0;
      renderer.drawAll = function (...args: unknown[]) {
        w.pictures++;
        return drawAll.apply(this, args);
      };
    });
    const pictures = (): Promise<number> => page.evaluate(() => (globalThis as any).pictures);
    // Playwright keeps its pages focused, so the page is told otherwise.
    const focus = (on: boolean): Promise<void> =>
      page.evaluate((on) => {
        document.hasFocus = () => on;
        dispatchEvent(new Event(on ? "focus" : "blur"));
      }, on);
    await g.key("KeyZ");
    await until("pictures in focus", async () => (await pictures()) > 0);
    await focus(false);
    await g.drainTracker();
    const before = await pictures();
    await until("a monster killed asleep", async () => (await g.drainTracker()).some((e) => e.e === "die" && e.it.kind === "monster"), 90_000);
    assert.equal(await pictures(), before, "the sleeping window drew");
    await focus(true);
    await until("pictures again", async () => (await pictures()) > before);
    const { player } = [...worldOf(app.ctx).viewers.values()][0]!;
    await g.key("KeyZ");
    await sleep(1000);
    const at = player.at(worldOf(app.ctx).now());
    assert.ok(near(await g.state(), at.x / 25, at.y / 25, 2), "client and server disagree after waking");
  });

  await t.test("auto attack casts a marked skill, and only a marked one", async () => {
    const skillSlot = await page.evaluate(() => {
      const { host, data } = (globalThis as any).laxe.game;
      return host.quick().findIndex((e: any) => e && !e.attack && data.skill(e.code)?.target === "enemy");
    });
    assert.ok(skillSlot >= 0, "no skill on the quick bar");
    const slot = page.locator(".lx-quick > .lx-quick-slot").nth(skillSlot);
    const isMarked = (): Promise<boolean> => slot.evaluate((b) => b.classList.contains("is-auto"));
    await page.evaluate(() => {
      const { sim } = (globalThis as any).laxe.game.world;
      const w = globalThis as any;
      w.casts = 0;
      const { ask } = sim.me.attacks;
      sim.me.attacks.ask = function (skill: boolean, ...rest: unknown[]) {
        if (skill) w.casts++;
        return ask.call(this, skill, ...rest);
      };
    });
    const casts = (): Promise<number> => page.evaluate(() => (globalThis as any).casts);
    await g.key("KeyZ");
    await sleep(4000);
    assert.equal(await casts(), 0, "a skill without a mark was cast");
    await slot.click({ button: "right" });
    await until("the mark", isMarked);
    await until("two casts without a key", async () => (await casts()) >= 2, 90_000);
    await g.key("KeyZ");
    await sleep(1000);
    const before = await casts();
    await sleep(6500);
    assert.equal(await casts(), before, "a skill was cast while auto attack was off");
    const saved = await page.evaluate(() => localStorage.getItem("laxelore.auto"));
    const baseId = await page.evaluate((slot) => {
      const { host, data } = (globalThis as any).laxe.game;
      return data.skill(host.quick()[slot].code).baseId;
    }, skillSlot);
    assert.deepEqual(Object.values(JSON.parse(saved!)).map((c: any) => c.actives), [[baseId]]);
    await slot.click({ button: "right" });
    await until("no mark", async () => !(await isMarked()));
  });

  await t.test("talk to an NPC", async () => {
    const s = await g.travel(...PIRRO.at, 2);
    assert.ok(near(s, ...PIRRO.at, 3));
    const npc = await until("Pirro in sight", () =>
      store<number | undefined>("(s, name) => s.npcs().find((n) => n.info.name === name)?.objectId", PIRRO.name),
    );
    await page.evaluate((o) => (globalThis as any).laxe.game.host.tap(o), npc);
    const choices = await until("Pirro's dialogue", () =>
      page.evaluate(() => {
        const el = document.querySelector<HTMLElement>(".lw-dialogue");
        return el && !el.hidden ? [...el.querySelectorAll<HTMLElement>("button.lw-choice")].map((b) => b.dataset.service ?? "") : undefined;
      }),
    );
    assert.ok(choices.includes("shop"), `no Trade: ${choices}`);
    assert.ok(await store<boolean>("(s, o) => s.openTrade(o)", npc));
  });

  await t.test("buy and sell in the shop", async () => {
    const start = await bag();
    const potions = start.bag.filter(([, id]) => POTIONS.includes(id));
    assert.equal(potions.length, POTIONS.length, "missing the starting bag potions");
    for (const [slot] of potions) await store("(s, slot) => s.sell(slot)", slot);
    const sold = await until("potions sold", async () => {
      const b = await bag();
      return !b.bag.some(([, id]) => POTIONS.includes(id)) && b;
    });
    assert.ok(sold.money > start.money);
    const index = await store<number>("(s, id) => s.stock().find((g) => g.info.id === id)?.index ?? -1", BOOTS);
    assert.ok(index >= 0, "Pirro has no Trainee's Boots");
    assert.ok(await store<boolean>("(s, i) => s.buy(i, 1)", index), "purchase rejected by the client");
    const bought = await until("boots bought", async () => {
      const b = await bag();
      return b.bag.some(([, id]) => id === BOOTS) && b;
    });
    assert.ok(bought.money < sold.money);
    const slot = bought.bag.find(([, id]) => id === BOOTS)![0];
    await store("(s, slot) => s.sell(slot)", slot);
    const after = await until("boots sold", async () => {
      const b = await bag();
      return !b.bag.some(([, id]) => id === BOOTS) && b;
    });
    assert.ok(after.money > bought.money);
    await store("(s) => s.closeTrade()");
    await page.keyboard.press("Escape");
  });

  await t.test("auto-run walks to the person of a quest and talks", async () => {
    const [session] = [...worldOf(app.ctx).viewers.keys()];
    const npcs = npcOf(app.ctx);
    const all = await quests(npcs, session!, app.ctx.db);
    all.set(TO_CRIST, { state: 1, progress: [0, 0, 0, 0] });
    session!.send(book(npcs, await npcs.tables(), session!, all));
    const go = page.locator(".lw-track.is-run");
    const bar = page.locator(".rn-bar");
    const row = page.locator(".lw-track:not(.is-run)").first();
    await row.waitFor();
    if ((await row.getAttribute("aria-pressed")) !== "true") await row.click();
    await go.click();
    await until("the bar", () => bar.isVisible());
    assert.match(await bar.innerText(), /Auto-run: Crist, Mioden/);
    await go.click();
    await until("no bar", async () => !(await bar.isVisible()));
    await go.click();
    await until("a talk with Crist", () => page.locator(".lw-dialogue").isVisible(), 120_000);
    assert.equal(await bar.isVisible(), false);
    assert.ok(near(await g.state(), ...CRIST.at, 6));
    assert.equal(putBacks, 0, "auto-run was put back");
    await page.keyboard.press("Escape");
    all.delete(TO_CRIST);
    session!.send(book(npcs, await npcs.tables(), session!, all));
  });

  await t.test("auto-run to a kill quest: it fights, goes back when done and talks; Z ends it all", async () => {
    const [session] = [...worldOf(app.ctx).viewers.keys()];
    const npcs = npcOf(app.ctx);
    const all = await quests(npcs, session!, app.ctx.db);
    all.set(NIAS_TEST, { state: 1, progress: [3, 0, 0, 0] });
    session!.send(book(npcs, await npcs.tables(), session!, all));
    const go = page.locator(".lw-track.is-run");
    const bar = page.locator(".rn-bar");
    const fights = (): Promise<boolean> => page.evaluate(() => (globalThis as any).laxe.game.controls.autoAttacks);
    const row = page.locator(".lw-track:not(.is-run)").first();
    await row.waitFor();
    if ((await row.getAttribute("aria-pressed")) !== "true") await row.click();
    await go.click();
    await until("the fight", fights, 120_000);
    assert.ok(await bar.isVisible());
    await g.key("KeyZ");
    await until("no bar", async () => !(await bar.isVisible()));
    assert.equal(await fights(), false);

    await g.startTracker();
    await g.drainTracker();
    await go.click();
    await until("the fight again", fights, 60_000);
    await until("a talk with Nia", () => page.locator(".lw-dialogue").isVisible(), 120_000);
    assert.deepEqual([await bar.isVisible(), await fights()], [false, false]);
    assert.deepEqual(all.get(NIAS_TEST)?.state, 1, "handing in is left to the player");
    assert.deepEqual((await quests(npcs, session!, app.ctx.db)).get(NIAS_TEST)?.progress.slice(0, 3), [0, 0, 0]);
    assert.ok(near(await g.state(), ...NIA.at, 6));
    await page.keyboard.press("Escape");
    const now = await quests(npcs, session!, app.ctx.db);
    now.delete(NIAS_TEST);
    session!.send(book(npcs, await npcs.tables(), session!, now));
  });

  await t.test("Danvian offers the three bounties of the day, and one is accepted in the dialogue", async () => {
    const [session] = [...worldOf(app.ctx).viewers.keys()];
    await g.travel(...DANVIAN.at, 2);
    const npc = await until("Danvian in sight", () =>
      page.evaluate((id) => [...(globalThis as any).laxe.game.world.sim.byId.values()].find((e: any) => e.kind === "npc" && e.templateId === id)?.id, BOUNTY_NPC),
    );
    await page.evaluate((o) => (globalThis as any).laxe.game.host.tap(o), npc);
    const choices = page.locator(".lw-dialogue button.lw-choice");
    await choices.first().waitFor();
    const titles = await choices.locator("span").allInnerTexts();
    const { offered } = npcOf(app.ctx).session(session!).bounties!;
    assert.deepEqual([...titles].sort(), offered.map((id) => listedBounties.get(id)!.title).sort());
    await choices.first().click();
    await page.locator(".lw-dialogue button.is-main").click();
    const taken = await until("accepted", async () => [...(await quests(npcOf(app.ctx), session!, app.ctx.db))].find(([id, q]) => offered.includes(id) && q.state === 1)?.[0]);
    assert.equal(listedBounties.get(taken)!.title, titles[0]);
    await until("in the tracker", async () => (await page.locator(".lw-tracker").innerText()).includes(titles[0]!));
    await page.keyboard.press("Escape");
  });

  await t.test("get a wolf, ride it faster than on foot, and get off", async () => {
    const was = putBacks;
    const { session, player } = [...worldOf(app.ctx).viewers.values()][0]!;
    const [wolf] = MOUNTS;
    app.ctx.config.staff.push(NAME);
    assert.match((await gmCommand(app.ctx, session, `/mount ${wolf!.id}`)) ?? "", /^Wolf: Gave 1 /);
    app.ctx.config.staff.pop();
    const [slot] = await until("the wolf in the bag", async () => (await bag()).bag.find(([, id]) => id === wolf!.item));
    assert.equal(await store("(s, id) => s.tables.item(id).name", wolf!.item), wolf!.name);
    const speed = (): Promise<number> => page.evaluate(() => (globalThis as any).laxe.game.world.sim.entity((globalThis as any).laxe.game.world.sim.self.id).moveSpeed);
    const foot = await speed();
    await store("(s, slot) => s.use(slot)", slot);
    await until("riding", async () => mountsOf(app.ctx).mountOf(session.charId) === wolf && (await speed()) > foot);
    assert.equal(await speed(), player.look.moveSpeed);
    const { x, y } = (await g.state()).self!;
    await g.travel(x, y + 12, 2);
    await g.travel(x, y, 2);
    await store("(s, slot) => s.use(slot)", slot);
    await until("on foot", async () => (await speed()) === foot);
    assert.equal(putBacks, was, "honest riding was put back");
  });

  await t.test("go to the neighboring map and back", async () => {
    const gate = await g.travel(498, 310, 2);
    assert.equal(gate.mapId, MIODEN);
    await g.walkTo(510, 310, { near: 1, ms: 30_000 });
    const there = await g.waitFor("Twilight Forest", (s) => s.mapId === TWILIGHT && !!s.self, 30_000);
    assert.ok(there.self!.y < 70, `arrived at ${there.self!.x},${there.self!.y}`);
    await sleep(1500);
    assert.equal(putBacks, 0, "honest play was put back");
    assert.ok(await page.evaluate(() => (globalThis as any).laxe.game.world.onward.away), "crossed without a loading screen");
    await cheat();
    await g.walkTo(there.self!.x, 30, { near: 1, ms: 40_000 });
    const back = await g.waitFor("back to Mioden", (s) => s.mapId === MIODEN && !!s.self, 30_000);
    assert.ok(back.self!.x > 470, `came back at ${back.self!.x},${back.self!.y}`);
    await sleep(1500);
    await cheat();
    assert.equal(putBacks, 2, "honest play was put back");
  });

  await t.test("walk into Elf Passage and out again; the other new dungeons load too", async () => {
    const was = putBacks;
    await g.travel(413, 264, 2);
    const w = worldOf(app.ctx);
    const viewer = [...w.viewers.values()][0]!;
    const shown = (map: number) => g.waitFor(`map ${map}`, (s) => s.mapId === map && s.phase === "play" && !!s.self, 60_000);
    const monsters = (): Promise<number> => page.evaluate(() => [...(globalThis as any).laxe.game.world.sim.byId.values()].filter((e: any) => e.kind === "monster").length);
    await g.walkTo(418, 265, { near: 1, ms: 30_000 });
    assert.ok(near(await shown(40009), 30, 238, 3));
    await until("monsters", async () => (await monsters()) > 0);
    await g.walkTo(24, 247, { near: 1, ms: 30_000 });
    assert.ok(near(await shown(MIODEN), 413, 264, 3));
    for (const [map, x, y] of [[40010, 30, 238], [40011, 104, 450], [40005, 299, 575], [50003, 30, 238], [50004, 30, 238]] as const) {
      await w.teleport(viewer.session, map, { x: x * 25, y: y * 25 });
      assert.ok(near(await shown(map), x, y, 3), String(map));
      await until(`monsters on ${map}`, async () => (await monsters()) > 0);
    }
    await w.teleport(viewer.session, MIODEN, { x: 413 * 25, y: 264 * 25 });
    await shown(MIODEN);
    await sleep(1500);
    assert.equal(putBacks, was, "honest play was put back");
  });

  await t.test("the return points list the maps visited; choose where to rise, and travel", async () => {
    const was = putBacks;
    const shown = (map: number) => g.waitFor(`map ${map}`, (s) => s.mapId === map && s.phase === "play" && !!s.self, 60_000);
    const open = async (): Promise<string[]> => {
      await page.keyboard.press("m");
      await page.click('.lw-map [role="tab"]:has-text("Return points")');
      return page.$$eval(".lw-map .lw-point b", (names) => names.map((b) => b.textContent ?? ""));
    };
    const names = await open();
    assert.deepEqual([names[0], names.at(-1), names.length], ["Mioden", "Twilight Forest", 8]);
    await page.click('.lw-map .lw-point:has-text("Mioden") button:has-text("Rise here")');
    await page.waitForSelector('.lw-map .lw-point:has-text("you rise again here")');
    await page.click('.lw-map .lw-point:has-text("Twilight Forest") button:has-text("Travel")');
    assert.ok(near(await shown(TWILIGHT), 312, 662, 3));
    assert.deepEqual((await open()).slice(0, 2), ["Twilight Forest", "Mioden"]);
    assert.match((await page.textContent('.lw-map .lw-point[data-slot="1"]')) ?? "", /Mioden, you rise again here/);
    await page.click('.lw-map .lw-point[data-slot="1"] button:has-text("Travel")');
    assert.ok(near(await shown(MIODEN), 445, 355, 3));
    await sleep(1500);
    assert.equal(putBacks, was, "honest play was put back");
  });

  await t.test("go into the crypt through its portal, open a chest, and leave by the exit", async () => {
    const was = putBacks;
    const w = worldOf(app.ctx);
    const { session } = [...w.viewers.values()][0]!;
    const shown = (map: number) => g.waitFor(`map ${map}`, (s) => s.mapId === map && s.phase === "play" && !!s.self, 60_000);
    app.ctx.config.staff.push(NAME);
    await gmCommand(app.ctx, session, "/level 40");
    app.ctx.config.staff.pop();
    assert.ok(session.char!.level >= 25);
    await w.teleport(session, 40002, { x: 413 * 25, y: 850 * 25 });
    await shown(40002);
    // Who arrives inside the portal has to ask for its window.
    await sleep(1500);
    await page.keyboard.press("KeyF");
    await page.click('.crypt-window [data-f="act"]', { timeout: 30_000 });
    assert.ok(near(await shown(40004), 205, 266, 3));
    const run = await until("the run", async () => cryptOf(app.ctx).runOf(session));
    const inside = (): Promise<{ hud: boolean; named: string[] }> =>
      page.evaluate(() => ({
        hud: !(document.querySelector(".dg") as HTMLElement).hidden,
        named: [...(globalThis as any).laxe.game.world.sim.byId.values()].filter((e: any) => e.kind === "monster").map((e: any) => e.name),
      }));
    // The first monsters stand around the corner.
    await g.walkTo(214, 266, { near: 1, ms: 30_000 });
    await until("the crypt's own monsters", async () => (await inside()).named.some(Boolean));
    assert.ok((await inside()).hud);
    const { boss, m } = run.fight!;
    await combatOf(app.ctx).killed(session, m);
    await w.teleport(session, run.map.id, { x: (boss.chest[0] - 2) * 25, y: boss.chest[1] * 25 });
    await shown(40004);
    const gold = session.char!.money;
    await sleep(3000);
    await page.keyboard.press("KeyF");
    await until("the chest's gold", async () => session.char!.money > gold);
    await w.teleport(session, run.map.id, { x: 205 * 25, y: 264 * 25 });
    await until("at the exit", async () => near(await g.state(), 205, 264, 2));
    await sleep(1500);
    await g.walkTo(201, 263, { near: 1, ms: 30_000 });
    // The first button is to stay.
    const yes = page.locator(".dg .lx-row button:not(.is-main):visible");
    await until("asked whether to leave", async () => {
      await page.keyboard.press("KeyF");
      await sleep(1000);
      return yes.isVisible();
    });
    await yes.click();
    await shown(40002);
    await sleep(1500);
    assert.equal(putBacks, was, "honest play was put back");
    await w.teleport(session, MIODEN, { x: 413 * 25, y: 264 * 25 });
    await shown(MIODEN);
  });

  await t.test("open a shop in the market, and close it", async () => {
    const w = worldOf(app.ctx);
    const { session } = [...w.viewers.values()][0]!;
    app.ctx.config.staff.push(NAME);
    await gmCommand(app.ctx, session, `/give ${POTIONS[0]} 5`);
    app.ctx.config.staff.pop();
    const ground = new Ground((await w.map(MARKET_MAP))!.data);
    const x = Array.from({ length: 40 }, (_, i) => 240 + i).find((x) => ground.at(x, 240).why === "")!;
    await w.teleport(session, MIODEN, { x: (x + 0.5) * 25, y: 240.5 * 25 });
    await g.waitFor("at the market", (s) => s.phase === "play" && near(s, x, 240, 2), 60_000);
    await sleep(1500);
    await page.keyboard.press("KeyB");
    const stall = page.locator(".it-window.is-stall");
    await stall.locator(".mk-row.is-dim").first().click({ timeout: 30_000 });
    await stall.locator('.mk-form input[aria-label^="Price"]').fill("25");
    await stall.locator(".mk-form .is-main").click();
    const goods = await until("goods in the shop", async () => (await database.db.select().from(marketGoods))[0]);
    assert.equal(goods.price, 25);
    await stall.locator(".mk-name").fill("Fine things");
    const open = async (): Promise<boolean> => (await database.db.select().from(marketShops)).some((s) => s.closesAt !== null);
    await stall.locator(".mk-buttons .is-main").click();
    await until("the shop open", open);
    await page.locator(".mk-sign", { hasText: "Fine things" }).waitFor({ state: "attached", timeout: 30_000 });
    await stall.locator(".mk-buttons button", { hasText: "Close shop" }).click();
    await page.locator("button:visible", { hasText: "Close shop" }).last().click();
    await until("the shop closed", async () => !(await open()));
    await page.locator(".mk-sign").waitFor({ state: "detached" });
    await page.keyboard.press("KeyB");
  });

  await t.test("back to character select", async () => {
    await g.logout(true);
    const chars = await g.chars();
    assert.equal(chars.find((c) => c.name === NAME)?.mapId, MIODEN);
  });

  await t.test("quit", async () => {
    await page.click(".lx-select .lx-bar > button:nth-child(1)");
    await g.waitFor("login screen", (s) => s.phase === "start", 30_000);
  });
});
