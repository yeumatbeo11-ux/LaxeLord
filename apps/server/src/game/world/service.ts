import type { Frame } from "@laxelore/protocol/framing.js";
import type { Item } from "@laxelore/protocol/item-codec.js";
import type { ServerContext } from "../../core/context.js";
import type { CharacterRow, GameSession } from "../../core/session.js";
import { Container, bySlot, loadItems } from "../../core/characters.js";
import { EQUIPMENT_SLOTS, hpMp } from "../../core/wire.js";
import type { LevelDrop } from "../monsters/index.js";
import { readSpawnOverrides, type SpawnOverrides } from "./custom-spawns.js";
import { loadMap, loadMaps, loadMonsterLevels, loadPortals, type MapData, type PortalData } from "./data.js";
import { applyShift, gateBetween, gateShift, stepGate } from "./gates.js";
import { MapInstance, type Timing } from "./maps.js";
import { CELL, GroundObject, Kind, MonsterObject, PlayerObject, unitsPerMs, type MapObject, type PlayerLook } from "./objects.js";
import { WarpKind, besideFrame, copyOf, destroyFrame, dieFrame, isCopy, moveFrame, warpFrame, type XY } from "./wire.js";

interface Known {
  obj: MapObject;
  mapId: number;
}

export class Viewer {
  readonly session: GameSession;
  readonly player: PlayerObject;
  known = new Map<number, Known>();
  link = 0;
  travel: { mapId: number; x: number; y: number } | undefined;

  constructor(session: GameSession, player: PlayerObject) {
    this.session = session;
    this.player = player;
  }
}

const FIRST_SERIAL = 100_000;
/** What the client sent before it learned it was put back is dropped quietly for this long. */
const PUT_BACK_AGAIN_MS = 1000;

export class WorldService {
  readonly ctx: ServerContext;
  readonly timing: Timing = { corpseMs: 5000, respawnMs: 10000, groundMs: 180_000 };
  readonly viewers = new Map<GameSession, Viewer>();
  private readonly loading = new Map<number, Promise<MapInstance | undefined>>();
  private readonly ready = new Map<number, MapInstance>();
  private portals: Promise<Map<number, PortalData>> | undefined;
  private levels: Promise<Map<number, number>> | undefined;
  private all: Promise<MapData[]> | undefined;
  private serial = FIRST_SERIAL;
  private copies = 0;
  /** As the file was when the server started. */
  readonly spawnOverrides: SpawnOverrides;
  /** For outcomes only. Who walks where has its own, or every step on a map would take a roll from it. */
  rng: () => number = Math.random;
  readonly onReach: ((m: MonsterObject, target: MapObject, now: number) => void)[] = [];
  nextTarget: (m: MonsterObject) => PlayerObject | undefined = () => undefined;

  constructor(ctx: ServerContext) {
    this.ctx = ctx;
    this.spawnOverrides = ctx.config.spawnFile ? readSpawnOverrides(ctx.config.spawnFile) : {};
  }

  nextId(kind: number): number {
    return ++this.serial * 10 + kind;
  }

  now(): number {
    return performance.now();
  }


  map(id: number): Promise<MapInstance | undefined> {
    // A copy is there only between openCopy and closeCopy.
    if (isCopy(id)) return Promise.resolve(this.ready.get(id));
    let p = this.loading.get(id);
    if (!p) {
      p = this.load(id);
      this.loading.set(id, p);
    }
    return p;
  }

  loaded(id: number): MapInstance | undefined {
    return this.ready.get(id);
  }

  private async load(id: number): Promise<MapInstance | undefined> {
    const data = await loadMap(this.ctx.db, id, this.spawnOverrides);
    return data && this.start(data);
  }

  /** Every map as it is in the data, to look something up without starting them all. */
  atlas(): Promise<MapData[]> {
    return (this.all ??= loadMaps(this.ctx.db, this.spawnOverrides));
  }

  /** A private copy of a map, without its gates. Its `id` is its own, so nobody in it meets anybody or anything of the map or another copy. */
  async openCopy(mapId: number, monsters = true): Promise<MapInstance | undefined> {
    const data = await loadMap(this.ctx.db, mapId, this.spawnOverrides);
    return data && this.start({ ...data, id: copyOf(mapId, ++this.copies), gates: [], spawns: monsters ? data.spawns : [] });
  }

  /** Only when nobody is in it or on the way there any more. */
  closeCopy(id: number): void {
    const m = isCopy(id) ? this.ready.get(id) : undefined;
    if (!m) return;
    this.ready.delete(id);
    for (const o of m.objects.values()) this.forget(o);
  }

  private async start(data: MapData): Promise<MapInstance> {
    const levels = await (this.levels ??= loadMonsterLevels(this.ctx.db));
    const m = new MapInstance(data, {
      levels,
      nextId: (k) => this.nextId(k),
      timing: this.timing,
      events: {
        moved: (o, now) => this.emitMove(o, now),
        removed: (o) => this.forget(o),
        reached: (m, t, now) => {
          for (const fn of this.onReach) fn(m, t, now);
        },
        nextTarget: (m) => this.nextTarget(m),
        healed: (m) => this.emit(m, hpMp(m.id, m.hp, m.mp, m.maxHp, m.maxMp)),
      },
    });
    m.populate(this.now());
    this.ready.set(data.id, m);
    return m;
  }

  portal(id: number): Promise<PortalData | undefined> {
    return (this.portals ??= loadPortals(this.ctx.db)).then((all) => all.get(id));
  }

  object(id: number): MapObject | undefined {
    for (const m of this.ready.values()) {
      const o = m.objects.get(id);
      if (o) return o;
    }
    return undefined;
  }

  viewer(s: GameSession): Viewer | undefined {
    return this.viewers.get(s);
  }


  private wrap(v: Viewer, mapId: number, f: Frame): Frame {
    return mapId === v.player.mapId ? f : besideFrame(mapId, f);
  }

  emit(o: MapObject, f: Frame | Frame[], opts: { except?: GameSession; self?: boolean } = {}): void {
    const frames = Array.isArray(f) ? f : [f];
    for (const v of this.viewers.values()) {
      if (v.session === opts.except) continue;
      const k = v.known.get(o.id);
      if (k) v.session.sendAll(frames.map((x) => this.wrap(v, k.mapId, x)));
      else if (opts.self && v.player === o) v.session.sendAll(frames);
    }
  }

  private emitMove(o: MapObject, now: number): void {
    this.emit(o, moveFrame(o.id, o.to, o.at(now), 0));
  }

  forget(o: MapObject): void {
    const f = destroyFrame(o.id);
    for (const v of this.viewers.values()) if (v.known.delete(o.id)) v.session.send(f);
  }


  private wanted(v: Viewer, now: number): Map<number, Known> {
    const want = new Map<number, Known>();
    const p = v.player;
    const here = this.ready.get(p.mapId);
    if (!here || v.travel) return want;
    const at = p.at(now);
    for (const o of here.near(at)) if (o !== p) want.set(o.id, { obj: o, mapId: here.id });
    const there = v.link ? this.ready.get(v.link) : undefined;
    const gate = there && gateBetween(here.id, there.id);
    const shift = gate && gateShift(gate);
    if (there && shift) {
      const q = applyShift(shift, at.x, at.y);
      for (const o of there.near(q)) if (o !== p && !want.has(o.id)) want.set(o.id, { obj: o, mapId: there.id });
    }
    return want;
  }

  refresh(v: Viewer, now: number, present = false): Frame[] {
    const want = this.wanted(v, now);
    const out: Frame[] = [];
    for (const [id, k] of v.known) {
      const w = want.get(id);
      if (w && w.mapId === k.mapId && w.obj === k.obj) continue;
      v.known.delete(id);
      out.push(destroyFrame(id));
    }
    for (const [id, w] of want) {
      if (v.known.has(id)) continue;
      v.known.set(id, w);
      const o = w.obj;
      const beside = w.mapId !== v.player.mapId;
      out.push(this.wrap(v, w.mapId, o.create(present || beside, now, this.ctx.enc)));
      if (o instanceof PlayerObject) out.push(...[...o.also.values()].map((f) => this.wrap(v, w.mapId, f)));
      if (o.moving(now)) out.push(this.wrap(v, w.mapId, moveFrame(o.id, o.to, o.at(now), o.kind === Kind.player ? 1 : 0)));
    }
    return out;
  }

  snapshot(v: Viewer, now: number): Frame[] {
    v.known.clear();
    return this.refresh(v, now, true);
  }

  tick(now: number): void {
    const seen = new Set<number>();
    for (const v of this.viewers.values()) if (!v.travel) seen.add(v.player.mapId).add(v.link);
    for (const m of this.ready.values()) m.tick(now, seen.has(m.id));
    for (const v of this.viewers.values()) {
      if (v.travel) continue;
      this.savePosition(v, now);
      const here = this.ready.get(v.player.mapId);
      here?.resector(v.player, now);
      const at = v.player.at(now);
      const gate = here && (v.session.char?.hp ?? 0) > 0 && stepGate(here.data.gates, here.id, at.x / CELL, at.y / CELL);
      if (gate) {
        const to = { x: (gate.toX + 0.5) * CELL, y: (gate.toY + 0.5) * CELL };
        this.teleport(v.session, gate.toMap, to).catch((e: unknown) => console.error(`[world] gate from ${here.id} to ${gate.toMap}:`, e));
      }
      const frames = this.refresh(v, now);
      if (frames.length) v.session.sendAll(frames);
    }
  }


  async look(s: GameSession): Promise<PlayerLook> {
    const c = s.char!;
    const d = this.ctx.rules.deriveStats(c);
    const equip = await loadItems(this.ctx.db, c.id, Container.equipment);
    return {
      name: c.name,
      classId: c.classId,
      level: c.level,
      gender: c.gender,
      face: c.face,
      faceVariant: c.faceVariant,
      hairStyle: c.hairStyle,
      hairColor: c.hairColor,
      state: 0,
      pk: c.tendency,
      hp: Math.min(c.hp, d.maxHp),
      mp: Math.min(c.mp, d.maxMp),
      maxHp: d.maxHp,
      maxMp: d.maxMp,
      moveSpeed: d.moveSpeed,
      attackSpeed: d.attackSpeed,
      equipment: bySlot(equip, EQUIPMENT_SLOTS),
    };
  }

  async enter(s: GameSession): Promise<void> {
    const c = s.char;
    if (!c) return;
    const here = await this.map(c.mapId);
    if (!here) return;
    const now = this.now();
    const p = new PlayerObject(s, { x: c.x, y: c.y }, await this.look(s), this.ctx.config.moveSlack);
    const v = new Viewer(s, p);
    this.viewers.set(s, v);
    here.add(p, now);
    s.sendAll(this.snapshot(v, now));
  }

  leave(s: GameSession): void {
    const v = this.viewers.get(s);
    if (!v) return;
    this.viewers.delete(s);
    if (!v.travel) this.savePosition(v, this.now());
    this.detach(v.player);
  }

  savePosition(v: Viewer, now: number): void {
    const c = v.session.char;
    if (!c || v.travel) return;
    this.stay(c, v.player.mapId, v.player.at(now));
  }

  /** In a copy the character keeps the place it came from: the copy is gone when it logs in again. */
  private stay(c: CharacterRow, mapId: number, { x, y }: XY): void {
    if (!isCopy(mapId)) Object.assign(c, { mapId, x, y });
  }

  detach(p: PlayerObject): void {
    this.ready.get(p.mapId)?.remove(p);
    this.forget(p);
  }

  async attach(v: Viewer, mapId: number, at: XY, now: number): Promise<MapInstance | undefined> {
    const there = await this.map(mapId);
    if (!there) return undefined;
    v.player.place(at, now);
    v.player.arrivedAt = now;
    there.add(v.player, now);
    this.ctx.world.join(v.session, mapId);
    const c = v.session.char;
    if (c) this.stay(c, mapId, at);
    return there;
  }


  killMonster(m: MonsterObject, killerId: number, now = this.now()): void {
    const here = this.ready.get(m.mapId);
    if (!here || m.dead) return;
    here.kill(m, killerId, now);
    this.emit(m, dieFrame(m.id, killerId));
  }

  /** One monster near the player that does not come back; undefined for an unknown template or a player on no map. */
  async spawnOnce(s: GameSession, templateId: number): Promise<MonsterObject | undefined> {
    const p = this.playerOf(s);
    return p && this.spawnOnceAt(p.mapId, p.at(this.now()), templateId);
  }

  /** The same at a place of any map; undefined for an unknown template or map. */
  async spawnOnceAt(mapId: number, at: XY, templateId: number, loot?: readonly LevelDrop[]): Promise<MonsterObject | undefined> {
    const here = await this.map(mapId);
    const levels = await (this.levels ??= loadMonsterLevels(this.ctx.db));
    if (!here || !levels.has(templateId)) return undefined;
    return here.spawn({ templateId, x: at.x, y: at.y, radius: 2 * CELL, fixed: false, once: true, loot }, this.now());
  }

  dropItem(mapId: number, at: XY, itemId: number, count: number, ownerId: number, now = this.now(), partyId = 0, item?: Item): GroundObject | undefined {
    const here = this.ready.get(mapId);
    if (!here) return undefined;
    const g = new GroundObject(this.nextId(Kind.ground), itemId, count, at, ownerId, now, partyId, item);
    here.add(g, now);
    for (const v of this.viewers.values()) {
      const w = this.wanted(v, now).get(g.id);
      if (!w) continue;
      v.known.set(g.id, w);
      v.session.send(this.wrap(v, w.mapId, g.frame(true, now)));
    }
    return g;
  }

  removeObject(o: MapObject): void {
    this.ready.get(o.mapId)?.remove(o);
    this.forget(o);
  }

  moveObject(o: MapObject, to: XY, now = this.now()): void {
    if (o instanceof MonsterObject) {
      o.held = true;
      o.target = undefined;
    }
    o.moveTo(to, now);
    this.emitMove(o, now);
  }

  halt(o: MapObject, now: number): void {
    if (!o.moving(now)) return;
    o.moveTo(o.at(now), now);
    this.emitMove(o, now);
  }

  chase(m: MonsterObject, target: MapObject, reach = 1.5 * CELL): void {
    if (m.dead || m.mapId !== target.mapId) return;
    m.target = target;
    m.reach = reach;
    m.held = true;
    m.lastChase = 0;
  }

  release(m: MonsterObject, now = this.now()): void {
    this.ready.get(m.mapId)?.release(m, now);
  }

  async teleport(s: GameSession, mapId: number, at: XY, before: Frame[] = [], kind: number = WarpKind.portal): Promise<boolean> {
    const v = this.viewers.get(s);
    const c = s.char;
    if (!v || !c || v.travel || !(await this.map(mapId))) return false;
    // While the map was read it may have left, or gone through a gate.
    if (v.travel || this.viewers.get(s) !== v) return false;
    const gone = [...v.known.keys()];
    this.detach(v.player);
    v.known.clear();
    v.link = 0;
    v.travel = { mapId, x: at.x, y: at.y };
    this.stay(c, mapId, at);
    this.ctx.saves.saveSoon(c);
    s.sendAll([...before, ...gone.map(destroyFrame), warpFrame(v.player.id, Math.floor(at.x / CELL), Math.floor(at.y / CELL), kind, mapId)]);
    return true;
  }

  /** Puts a player whose client told a place out of reach back to where the server has it, with the warp frame that loads no map. */
  putBack(v: Viewer, told: XY, now: number): void {
    const p = v.player;
    if (p.putBackAt !== undefined && now - p.putBackAt < PUT_BACK_AGAIN_MS) return;
    const at = p.at(now);
    const [tileX, tileY] = [Math.floor(at.x / CELL), Math.floor(at.y / CELL)];
    const off = Math.round(Math.hypot(told.x - at.x, told.y - at.y));
    console.warn(`[world] ${p.look.name} put back at ${tileX},${tileY} on map ${p.mapId}: its client was ${off} units away`);
    p.putBack({ x: tileX * CELL, y: tileY * CELL }, now);
    this.emitMove(p, now);
    v.session.send(warpFrame(p.id, tileX, tileY, WarpKind.loaded, p.mapId));
  }

  async relook(s: GameSession, now = this.now()): Promise<void> {
    const v = this.viewers.get(s);
    if (!v) return;
    const look = await this.look(s);
    v.player.moveTo(v.player.to, now);
    v.player.look = look;
    v.player.speed = unitsPerMs(v.player.look.moveSpeed);
    this.emit(v.player, [destroyFrame(v.player.id), v.player.create(true, now, this.ctx.enc), ...v.player.also.values()]);
  }

  playerOf(s: GameSession): PlayerObject | undefined {
    return this.viewers.get(s)?.player;
  }

  /** The player on its map; undefined between two maps, where `player` still has the place it left. */
  standing(s: GameSession): PlayerObject | undefined {
    const v = this.viewers.get(s);
    return v?.travel ? undefined : v?.player;
  }

  /** The map it is on or on its way to; undefined when it is not in the world. */
  whereabouts(s: GameSession): number | undefined {
    const v = this.viewers.get(s);
    return v?.travel?.mapId ?? v?.player.mapId;
  }

  watchers(o: MapObject): GameSession[] {
    return [...this.viewers.values()].filter((v) => v.known.has(o.id)).map((v) => v.session);
  }
}

const services = new WeakMap<ServerContext, WorldService>();

export function worldOf(ctx: ServerContext): WorldService {
  let w = services.get(ctx);
  if (!w) services.set(ctx, (w = new WorldService(ctx)));
  return w;
}
