import type { Page } from "playwright-core";
import { pause, sleep } from "./browser.ts";

export interface CharSlot {
  charId: number;
  name: string;
  classId: number;
  level: number;
  mapId: number;
  slot: number;
}

export interface Seen {
  id: number;
  kind: "player" | "monster" | "npc";
  templateId: number;
  name: string;
  level: number;
  map: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  dead: boolean;
}

export interface State {
  phase: string;
  inWorld: boolean;
  mapId: number;
  self: Seen | null;
  money?: number;
}

export interface TrackEvent {
  t: number;
  e: "in" | "out" | "die";
  map: number;
  it: Seen;
}

export class Game {
  readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  state(): Promise<State> {
    return this.page.evaluate(() => {
      const g = (globalThis as any).laxe.game;
      const w = g.world;
      const s = w && g.inWorld ? w.view.sim(w.sim) : null;
      const me = s?.self ? s.entity(s.self.id) : null;
      const seen = me
        ? { id: me.id, kind: me.kind, templateId: me.templateId, name: me.name, level: me.level, map: g.mapId, x: me.pos.x / 25, y: me.pos.y / 25, hp: me.hp, maxHp: me.maxHp, dead: me.dead }
        : null;
      return { phase: g.phase, inWorld: g.inWorld, mapId: g.mapId, self: seen };
    });
  }

  async waitFor(what: string, test: (s: State) => boolean, ms = 60_000): Promise<State> {
    const end = Date.now() + ms;
    for (;;) {
      const s = await this.state();
      if (test(s)) return s;
      if (Date.now() > end) throw new Error(`timeout: ${what} (phase ${s.phase}, map ${s.mapId})`);
      await sleep(400);
    }
  }

  async login(account: string, password: string): Promise<CharSlot[]> {
    await this.page.waitForSelector("form.lx-login-frame", { timeout: 60_000 });
    await pause(400, 900);
    await this.page.evaluate(
      ([a, p]) => {
        const form = document.querySelector<HTMLFormElement>("form.lx-login-frame")!;
        const [acc, pwd] = form.querySelectorAll("input");
        acc!.value = a!;
        pwd!.value = p!;
        form.requestSubmit();
      },
      [account, password],
    );
    const end = Date.now() + 60_000;
    while (Date.now() < end) {
      const card = await this.page.$("dialog.fl .fl-card");
      if (card) {
        await pause(500, 1000);
        await card.click();
      }
      const s = await this.state();
      if (s.phase === "characters" && (await this.page.$(".lx-select"))) return this.chars();
      const error = await this.page.evaluate(() => document.querySelector(".lx-login-frame .lx-error")?.textContent ?? "");
      if (error) throw new Error(`login: ${error}`);
      await sleep(500);
    }
    throw new Error("login: timed out");
  }

  chars(): Promise<CharSlot[]> {
    return this.page.evaluate(() =>
      ((globalThis as any).laxe.game.chars as CharSlot[]).map(({ charId, name, classId, level, mapId, slot }) => ({ charId, name, classId, level, mapId, slot })),
    );
  }

  private async barButton(index: number): Promise<void> {
    await this.page.click(`.lx-select .lx-bar > button:nth-child(${index})`);
  }

  private async choose(name: string): Promise<CharSlot> {
    const char = (await this.chars()).find((c) => c.name === name);
    if (!char) throw new Error(`character ${name} does not exist`);
    await this.page.click(`.lx-slot[data-id="${char.charId}"]`);
    await pause(400, 900);
    return char;
  }

  async createChar(name: string, classIndex = 1): Promise<CharSlot> {
    if (!name.startsWith("Lxteste")) throw new Error("only Lxteste* names");
    await this.barButton(4);
    await this.page.waitForSelector("form.lx-create");
    await pause();
    await this.page.click(`form.lx-create .lx-pick:nth-child(${classIndex})`);
    await pause();
    await this.page.fill('form.lx-create input[name="character"]', name);
    await pause(500, 1000);
    await this.page.evaluate(() => document.querySelector<HTMLFormElement>("form.lx-create")!.requestSubmit());
    const end = Date.now() + 30_000;
    while (Date.now() < end) {
      const made = (await this.chars()).find((c) => c.name === name);
      if (made) return made;
      const error = await this.page.evaluate(() => document.querySelector("form.lx-create .lx-error")?.textContent ?? "");
      if (error) throw new Error(`create: ${error}`);
      await sleep(500);
    }
    throw new Error("create: timed out");
  }

  async deleteChar(name: string, password: string): Promise<void> {
    if (!name.startsWith("Lxteste") || name === "Lxteste1") throw new Error("only deletes Lxteste* created here");
    await this.choose(name);
    await this.barButton(2);
    await pause();
    await this.page.fill('.lx-select .lx-shade input[name="password"]', password);
    await this.page.click(".lx-select .lx-shade .is-danger");
    const end = Date.now() + 30_000;
    while (Date.now() < end) {
      if (!(await this.chars()).some((c) => c.name === name)) return;
      await sleep(500);
    }
    throw new Error("delete: timed out");
  }

  async enter(name: string): Promise<State> {
    await this.choose(name);
    await this.barButton(3);
    const s = await this.waitFor("enter the world", (s) => s.phase === "play" && s.inWorld && !!s.self, 180_000);
    await pause(1500, 2500);
    return s;
  }

  async logout(toCharSelect = false): Promise<void> {
    await this.page.click(".lx-menu-toggle");
    await pause(500, 900);
    await this.page.click(`.lx-menu > button:nth-last-child(${toCharSelect ? 2 : 1})`);
    if (toCharSelect) await this.waitFor("character select", (s) => s.phase === "characters", 30_000);
    else await this.waitFor("login screen", (s) => s.phase === "start", 30_000);
  }

  async key(code: string, holdMs = 80): Promise<void> {
    await this.page.keyboard.down(code);
    await sleep(holdMs);
    await this.page.keyboard.up(code);
  }

  jump(): Promise<void> {
    return this.key("Space");
  }

  async moveTo(x: number, y: number): Promise<void> {
    await this.page.evaluate(
      ([x, y]) => {
        const w = (globalThis as any).laxe.game.world;
        w.sim.intent(w.view.toScene({ t: "moveTo", x: x! * 25, y: y! * 25 }));
      },
      [x, y],
    );
  }

  async walkTo(x: number, y: number, { near = 2, ms = 120_000, step = 40 } = {}): Promise<State> {
    const end = Date.now() + ms;
    const startMap = (await this.state()).mapId;
    let last = { x: NaN, y: NaN };
    let still = 0;
    for (;;) {
      const s = await this.state();
      if (!s.self || s.self.dead || s.mapId !== startMap || s.phase !== "play") return s;
      const d = Math.hypot(s.self.x - x, s.self.y - y);
      if (d <= near) return s;
      if (Date.now() > end) return s;
      still = Math.hypot(s.self.x - last.x, s.self.y - last.y) < 0.3 ? still + 1 : 0;
      if (still >= 6) return s;
      last = { x: s.self.x, y: s.self.y };
      const k = Math.min(1, step / d);
      await this.moveTo(s.self.x + (x - s.self.x) * k, s.self.y + (y - s.self.y) * k);
      await sleep(1200);
    }
  }

  route(x: number, y: number): Promise<{ x: number; y: number }[] | null> {
    return this.page.evaluate(
      ([gx, gy]) => {
        const g = (globalThis as any).laxe.game;
        const t = g.terrain;
        const w = g.world;
        const me = w.sim.entity(w.sim.self.id);
        const target = w.view.toScene({ x: gx! * 25, y: gy! * 25, z: 0 });
        const start = [Math.floor(me.pos.x / 25), Math.floor(me.pos.y / 25)] as const;
        let goal = [Math.floor(target.x / 25), Math.floor(target.y / 25)] as const;
        if (!t.cells.free(...goal))
          search: for (let r = 1; r <= 12; r++)
            for (let dy = -r; dy <= r; dy++)
              for (let dx = -r; dx <= r; dx++)
                if (Math.max(Math.abs(dx), Math.abs(dy)) === r && t.cells.free(goal[0] + dx, goal[1] + dy)) {
                  goal = [goal[0] + dx, goal[1] + dy];
                  break search;
                }
        const PAD = 300;
        const x0 = Math.min(start[0], goal[0]) - PAD;
        const y0 = Math.min(start[1], goal[1]) - PAD;
        const W = Math.max(start[0], goal[0]) + PAD - x0;
        const H = Math.max(start[1], goal[1]) + PAD - y0;
        const from = new Int32Array(W * H).fill(-1);
        const k = (cx: number, cy: number): number => (cy - y0) * W + (cx - x0);
        const cellOf = (at: number): [number, number] => [(at % W) + x0, Math.floor(at / W) + y0];
        from[k(...start)] = k(...start);
        const queue = [k(...start)];
        let found = -1;
        for (let i = 0; i < queue.length && found < 0; i++) {
          const at = queue[i]!;
          const [cx, cy] = cellOf(at);
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              const nx = cx + dx;
              const ny = cy + dy;
              if ((!dx && !dy) || nx < x0 || ny < y0 || nx >= x0 + W || ny >= y0 + H) continue;
              const n = k(nx, ny);
              if (from[n]! >= 0 || !t.cells.free(nx, ny) || !t.cells.level(cx, cy, nx, ny)) continue;
              if (dx && dy && !(t.cells.free(cx + dx, cy) && t.cells.free(cx, cy + dy))) continue;
              from[n] = at;
              if (nx === goal[0] && ny === goal[1]) found = n;
              queue.push(n);
            }
        }
        if (found < 0) return null;
        const cells: { x: number; y: number }[] = [];
        for (let at = found; ; at = from[at]!) {
          const [cx, cy] = cellOf(at);
          cells.unshift({ x: cx * 25 + 12.5, y: cy * 25 + 12.5 });
          if (at === from[at]) break;
        }
        const out: { x: number; y: number }[] = [];
        for (let i = 0; i < cells.length - 1; ) {
          let j = Math.min(cells.length - 1, i + 60);
          while (j > i + 1) {
            const end = t.lastWalkable(cells[i], cells[j]);
            if (Math.hypot(end.x - cells[j]!.x, end.y - cells[j]!.y) < 1) break;
            j--;
          }
          out.push(cells[j]!);
          i = j;
        }
        return out.map((p) => {
          const land = w.view.toLand({ ...p, z: 0 });
          return { x: land.x / 25, y: land.y / 25 };
        });
      },
      [x, y],
    );
  }

  async travel(x: number, y: number, near = 2): Promise<State> {
    const startMap = (await this.state()).mapId;
    const way = await this.route(x, y);
    if (!way) throw new Error(`no path to ${x},${y}`);
    let s = await this.state();
    for (const [i, p] of way.entries()) {
      const last = i === way.length - 1;
      s = await this.walkTo(last ? x : p.x, last ? y : p.y, { near: last ? near : 1.5 });
      if (s.mapId !== startMap || !s.self || s.self.dead) return s;
    }
    return s;
  }

  seen(): Promise<Seen[]> {
    return this.page.evaluate(() => {
      const g = (globalThis as any).laxe.game;
      const w = g.world;
      if (!w || !g.inWorld) return [];
      return (w.sim.all as any[]).map((raw) => {
        const e = w.view.entity(raw);
        return { id: e.id, kind: e.kind, templateId: e.templateId, name: e.name, level: e.level, map: e.land ?? g.mapId, x: e.pos.x / 25, y: e.pos.y / 25, hp: e.hp, maxHp: e.maxHp, dead: e.dead };
      });
    });
  }

  startTracker(): Promise<void> {
    return this.page.evaluate(() => {
      const root = globalThis as any;
      if (root.__track) return;
      const known = new Map<number, any>();
      const events: any[] = (root.__track = []);
      setInterval(() => {
        const g = root.laxe.game;
        const w = g.world;
        if (!w || !g.inWorld) {
          for (const [id, it] of known) events.push({ t: Date.now(), e: "out", map: it.map, it, why: "leave" }), known.delete(id);
          return;
        }
        const now = new Map<number, any>();
        for (const raw of w.sim.all as any[]) {
          if (raw.isSelf) continue;
          const e = w.view.entity(raw);
          now.set(e.id, { id: e.id, kind: e.kind, templateId: e.templateId, name: e.name, level: e.level, map: e.land ?? g.mapId, x: +(e.pos.x / 25).toFixed(1), y: +(e.pos.y / 25).toFixed(1), hp: e.hp, maxHp: e.maxHp, dead: e.dead });
        }
        for (const [id, it] of now) {
          const was = known.get(id);
          if (!was) events.push({ t: Date.now(), e: "in", map: it.map, it });
          else if (it.dead && !was.dead) events.push({ t: Date.now(), e: "die", map: it.map, it });
          known.set(id, it);
        }
        for (const [id, it] of known) if (!now.has(id)) events.push({ t: Date.now(), e: "out", map: it.map, it }), known.delete(id);
      }, 500);
    });
  }

  drainTracker(): Promise<TrackEvent[]> {
    return this.page.evaluate(() => ((globalThis as any).__track as TrackEvent[] | undefined)?.splice(0) ?? []);
  }

  async nextTarget(): Promise<Seen | null> {
    await this.key("Tab");
    await sleep(300);
    return this.page.evaluate(() => {
      const w = (globalThis as any).laxe.game.world;
      const id = w?.sim.self?.targetId;
      const e = id ? w.view.entity(w.sim.entity(id)) : null;
      return e ? { id: e.id, kind: e.kind, templateId: e.templateId, name: e.name, level: e.level, map: e.land ?? 0, x: e.pos.x / 25, y: e.pos.y / 25, hp: e.hp, maxHp: e.maxHp, dead: e.dead } : null;
    });
  }
}
