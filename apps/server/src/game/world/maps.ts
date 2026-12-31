import type { MapData } from "./data.js";
import { monsterVitals } from "./data.js";
import {
  CELL,
  GroundObject,
  Kind,
  MonsterObject,
  NodeObject,
  NpcObject,
  unitsPerMs,
  NPC_WALK,
  type MapObject,
  type SpawnPoint,
} from "./objects.js";
import type { XY } from "./wire.js";

export const SECTOR = 30 * CELL;
export const VIEW = 2;

export const sectorOf = (v: number): number => Math.floor(v / SECTOR);
const key = (sx: number, sy: number): number => (sx + 4096) * 8192 + (sy + 4096);

const WANDER_STEP = 6;
const WANDER_MAX = 8;
const WANDER_PAUSE = [4500, 11500] as const;
const PATROL_STOP_CHANCE = 0.3;
const PATROL_STOP = [6000, 9000] as const;

const CHASE_EVERY = 500;
const LEASH = 40 * CELL;
const CALM_MS = 2000;

export interface MapEvents {
  moved(o: MapObject, now: number): void;
  removed(o: MapObject): void;
  reached(m: MonsterObject, target: MapObject, now: number): void;
  /** Whom it fights on when its target died or left. */
  nextTarget?(m: MonsterObject): MapObject | undefined;
  healed?(m: MonsterObject): void;
}

export interface Timing {
  corpseMs: number;
  respawnMs: number;
  /** How long an item or gold lies on the ground. */
  groundMs: number;
}

type Rng = () => number;
const between = (rng: Rng, [a, b]: readonly [number, number]): number => a + (b - a) * rng();

export class MapInstance {
  readonly id: number;
  readonly data: MapData;
  readonly objects = new Map<number, MapObject>();
  private readonly grid = new Map<number, Set<MapObject>>();
  private readonly respawns: { home: SpawnPoint; at: number }[] = [];
  private readonly levels: Map<number, number>;
  private readonly nextId: (kind: number) => number;
  private readonly events: MapEvents;
  private readonly timing: Timing;
  private readonly rng: Rng;

  constructor(
    data: MapData,
    opts: { levels: Map<number, number>; nextId: (kind: number) => number; events: MapEvents; timing: Timing; rng?: Rng },
  ) {
    this.id = data.id;
    this.data = data;
    this.levels = opts.levels;
    this.nextId = opts.nextId;
    this.events = opts.events;
    this.timing = opts.timing;
    this.rng = opts.rng ?? Math.random;
  }

  populate(now: number): void {
    const seen = this.data.observed;
    this.data.npcs.forEach((n, i) => {
      const npc = new NpcObject(this.nextId(Kind.npc), n.npcId, { x: n.x * CELL, y: n.y * CELL }, seen?.patrols[i]);
      if (npc.patrol) this.startPatrol(npc, now);
      this.add(npc, now);
    });
    for (const [tpl, x, y] of seen?.extraNpcs ?? []) this.add(new NpcObject(this.nextId(Kind.npc), tpl, { x: x * CELL, y: y * CELL }), now);
    const gridDone = new Set<string>();
    for (const s of this.data.spawns) {
      const grid = s.custom ? undefined : seen?.grids[s.monsterId];
      if (grid) {
        if (gridDone.has(String(s.monsterId))) continue;
        gridDone.add(String(s.monsterId));
        for (const [x, y] of grid) this.spawn({ templateId: s.monsterId, x: x * CELL, y: y * CELL, radius: 0, fixed: true }, now);
        continue;
      }
      const count = Math.max(1, Math.min(16, Math.round(s.radius / 4)));
      for (let k = 0; k < count; k++) {
        this.spawn({ templateId: s.monsterId, x: s.x * CELL, y: s.y * CELL, radius: s.radius * CELL, fixed: !!s.fixed }, now);
      }
    }
    for (const [tpl, x, y] of seen?.nodes ?? []) this.add(new NodeObject(this.nextId(Kind.node), tpl, { x: x * CELL, y: y * CELL }), now);
  }

  private spawnAt(home: SpawnPoint): XY {
    if (home.fixed || home.radius <= 0) return { x: home.x, y: home.y };
    const a = this.rng() * Math.PI * 2;
    const r = Math.sqrt(this.rng()) * home.radius;
    return { x: (Math.floor((home.x + Math.cos(a) * r) / CELL) + 0.5) * CELL, y: (Math.floor((home.y + Math.sin(a) * r) / CELL) + 0.5) * CELL };
  }

  spawn(home: SpawnPoint, now: number): MonsterObject {
    const level = home.own?.level ?? this.levels.get(home.templateId) ?? 1;
    const vitals = monsterVitals(home.templateId, level);
    const m = new MonsterObject(this.nextId(Kind.monster), home, this.spawnAt(home), level, { ...vitals, hp: home.own?.hp ?? vitals.hp });
    m.next = now + this.rng() * WANDER_PAUSE[1];
    this.add(m, now);
    return m;
  }

  add(o: MapObject, now: number): void {
    o.mapId = this.id;
    this.objects.set(o.id, o);
    o.sector = Number.NaN;
    this.resector(o, now);
  }

  remove(o: MapObject): boolean {
    if (this.objects.get(o.id) !== o) return false;
    this.objects.delete(o.id);
    this.grid.get(o.sector)?.delete(o);
    o.sector = Number.NaN;
    return true;
  }

  resector(o: MapObject, now: number): void {
    const p = o.at(now);
    const k = key(sectorOf(p.x), sectorOf(p.y));
    if (k === o.sector) return;
    this.grid.get(o.sector)?.delete(o);
    let set = this.grid.get(k);
    if (!set) this.grid.set(k, (set = new Set()));
    set.add(o);
    o.sector = k;
  }

  near(p: XY): MapObject[] {
    const sx = sectorOf(p.x);
    const sy = sectorOf(p.y);
    const out: MapObject[] = [];
    for (let y = sy - VIEW; y <= sy + VIEW; y++) {
      for (let x = sx - VIEW; x <= sx + VIEW; x++) {
        const set = this.grid.get(key(x, y));
        if (set) out.push(...set);
      }
    }
    return out;
  }

  static sees(p: XY, o: MapObject, now: number): boolean {
    const q = o.at(now);
    return Math.max(Math.abs(sectorOf(q.x) - sectorOf(p.x)), Math.abs(sectorOf(q.y) - sectorOf(p.y))) <= VIEW;
  }

  inside(p: XY): boolean {
    const r = this.data.rect;
    if (!r || r.length < 4) return true;
    const margin = 50;
    return p.x / CELL >= r[0]! - margin && p.y / CELL >= r[1]! - margin && p.x / CELL <= r[2]! + margin && p.y / CELL <= r[3]! + margin;
  }

  /** On a map nobody sees, monsters stand still. */
  tick(now: number, seen = true): void {
    for (const o of this.objects.values()) {
      if (o instanceof MonsterObject) this.tickMonster(o, now, seen);
      else if (o instanceof NpcObject && o.patrol) this.tickPatrol(o, now);
      // A claimed one is being picked up; if that fails, it goes on the next tick.
      else if (o instanceof GroundObject && !o.claimed && now >= o.droppedAt + this.timing.groundMs && this.remove(o)) this.events.removed(o);
      if (o.speed > 0 && this.objects.get(o.id) === o) this.resector(o, now);
    }
    for (let i = this.respawns.length - 1; i >= 0; i--) {
      const r = this.respawns[i]!;
      if (now < r.at) continue;
      this.respawns.splice(i, 1);
      this.spawn(r.home, now);
    }
  }

  kill(m: MonsterObject, killerId: number, now: number): void {
    if (m.dead) return;
    m.dead = true;
    m.hp = 0;
    m.killerId = killerId;
    m.diedAt = now;
    m.target = undefined;
    m.hurt.clear();
    m.place(m.at(now), now);
    if (!m.home.once) this.respawns.push({ home: m.home, at: now + (this.data.respawnMs ?? this.timing.respawnMs) });
  }

  private tickMonster(m: MonsterObject, now: number, seen: boolean): void {
    if (m.dead) {
      if (now >= m.diedAt + this.timing.corpseMs && this.remove(m)) this.events.removed(m);
      return;
    }
    if (m.stunned(now) || now < m.busyUntil) return;
    if (m.target) return this.tickChase(m, m.target, now);
    if (m.rooted(now)) return;
    if (m.anchor && !m.held && !m.moving(now)) {
      const at = m.at(now);
      // Held on its way: on from there.
      if (Math.hypot(at.x - m.anchor.x, at.y - m.anchor.y) > 1) return this.walkHome(m, now);
      this.backHome(m);
    }
    if (m.held || m.home.fixed || now < m.next || m.moving(now)) return;
    if (!seen) {
      // Not all at once when somebody comes.
      m.next = now + between(this.rng, WANDER_PAUSE);
      return;
    }
    const step = this.wanderStep(m, now);
    m.next = now + between(this.rng, WANDER_PAUSE);
    if (!step) return;
    m.moveTo(step, now);
    m.next += m.arrives() - now;
    this.events.moved(m, now);
  }

  private tickChase(m: MonsterObject, t: MapObject, now: number): void {
    if (now - m.lastChase < CHASE_EVERY) return;
    m.lastChase = now;
    const p = m.at(now);
    const q = t.at(now);
    // Not from m.home: spawn circles are wider than the leash, and monsters wander all over them.
    const anchor = (m.anchor ??= p);
    const gone = this.objects.get(t.id) !== t || (t instanceof MonsterObject && t.dead);
    if (gone) return this.release(m, now);
    if (Math.hypot(p.x - anchor.x, p.y - anchor.y) > LEASH) return this.giveUp(m, now);
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d <= m.reach) {
      if (m.moving(now)) {
        m.place(p, now);
        this.events.moved(m, now);
      }
      this.events.reached(m, t, now);
      return;
    }
    if (m.rooted(now)) return;
    const k = (d - m.reach * 0.8) / d;
    const to = { x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k };
    if (Math.hypot(to.x - m.to.x, to.y - m.to.y) < CELL / 2 && m.moving(now)) return;
    m.moveTo(to, now, p);
    this.events.moved(m, now);
  }

  /** Its target is out of the fight: on to another who hurt it, or home. */
  release(m: MonsterObject, now: number): void {
    const next = m.dead ? undefined : this.events.nextTarget?.(m);
    if (next) m.target = next;
    else this.giveUp(m, now);
  }

  /** Whole again, or it could be killed without danger by leading it past its leash over and over. */
  private backHome(m: MonsterObject): void {
    m.anchor = undefined;
    m.hurt.clear();
    if (m.hp === m.maxHp) return;
    m.hp = m.maxHp;
    this.events.healed?.(m);
  }

  giveUp(m: MonsterObject, now: number): void {
    m.target = undefined;
    m.held = false;
    m.hurt.clear();
    m.calmUntil = now + CALM_MS;
    if (!m.dead && !m.rooted(now)) this.walkHome(m, now);
  }

  private walkHome(m: MonsterObject, now: number): void {
    m.moveTo(m.anchor ?? m.at(now), now);
    m.next = m.arrives() + between(this.rng, WANDER_PAUSE);
    this.events.moved(m, now);
  }

  private wanderStep(m: MonsterObject, now: number): XY | undefined {
    const p = m.at(now);
    for (let tries = 0; tries < 6; tries++) {
      const dx = Math.round((this.rng() * 2 - 1) * WANDER_STEP);
      const dy = Math.round((this.rng() * 2 - 1) * WANDER_STEP);
      if ((dx === 0 && dy === 0) || Math.hypot(dx, dy) > WANDER_MAX) continue;
      const to = { x: p.x + dx * CELL, y: p.y + dy * CELL };
      if (Math.hypot(to.x - m.home.x, to.y - m.home.y) <= Math.max(m.home.radius, 2 * CELL)) return to;
    }
    const d = Math.hypot(m.home.x - p.x, m.home.y - p.y);
    if (d <= CELL) return undefined;
    const k = Math.min(1, (WANDER_STEP * CELL) / d);
    return { x: (Math.floor((p.x + (m.home.x - p.x) * k) / CELL) + 0.5) * CELL, y: (Math.floor((p.y + (m.home.y - p.y) * k) / CELL) + 0.5) * CELL };
  }

  private startPatrol(n: NpcObject, now: number): void {
    const pts = n.patrol!.points;
    let best = 0;
    pts.forEach((p, i) => {
      const b = pts[best]!;
      if (Math.hypot(p[0] * CELL - n.from.x, p[1] * CELL - n.from.y) < Math.hypot(b[0] * CELL - n.from.x, b[1] * CELL - n.from.y)) best = i;
    });
    n.point = best;
    n.place({ x: pts[best]![0] * CELL, y: pts[best]![1] * CELL }, now);
    n.speed = unitsPerMs(NPC_WALK);
    n.next = now + this.rng() * 3000;
  }

  private tickPatrol(n: NpcObject, now: number): void {
    if (now < n.next || n.moving(now)) return;
    const { points, links } = n.patrol!;
    const options = links.flatMap(([a, b]) => (a === n.point ? [b] : b === n.point ? [a] : []));
    const next = options.length ? options[Math.floor(this.rng() * options.length)]! : (n.point + 1) % points.length;
    n.point = next;
    n.moveTo({ x: points[next]![0] * CELL, y: points[next]![1] * CELL }, now);
    n.next = n.arrives() + (this.rng() < PATROL_STOP_CHANCE ? between(this.rng, PATROL_STOP) : 0);
    this.events.moved(n, now);
  }
}
