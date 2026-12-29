/* eslint-disable @typescript-eslint/no-explicit-any */
import { Color } from 'three';
import { cryptGloom } from '../../data/own.js';
import { el, setText, setVar } from '../../ui/dom.js';
import { rayCapsule, type Ray } from '../../game/pickmath.js';
import { FX } from '../../data/boss-moves.js';
import { cryptLabel } from './texts.js';
import {
  GORDON_THROW,
  hash01,
  isLying,
  loadThings,
  mulQuat,
  placeOf,
  rotateByQuat,
  shardAt,
  shardFlightMs,
  shardName,
  shardPath,
  shardTurn,
  type ThingPlaces,
  type ThingShapes,
  type Vec3,
} from './shapes.js';
import { ThingMeshes } from './thing-meshes.js';
import { ThingShadows, type ShadowPatch } from './thing-shadows.js';
import { facingToYaw } from '../../game/coords.js';
import { isPickId, pickId, pickIndex, setPicker } from '../../game/pick.js';
import { CATCH_REACH, Cage, WRECK_SIZE, rectDistance, type CagePlace } from './cage.js';
import type { CryptStage, CryptThing, Point } from './stage.js';

const UNITS = 25;
const FOLDER = '/ui/cryptthings/';
const LOOK_MS = 200;
const URN_SHOWN = 62;
const BROKEN_SHOWN = 30;
const CAGE_SHOWN = 95;
const BOSS_NEAR = 5;
const CREAK_MS = 2300;
const THROW_AIM = -0.93;
const THROW_REACH = 2.7;
const SOUNDS = { burst: [90401, 90402, 90403], chain: 90404, crash: 90405, creak: 90406, thrown: 90407 };
const PEG_PICKS = 200;
const ARMED = new Color('#5a9dff').multiplyScalar(2.6);

interface Urn {
  id: string;
  row: number[];
  index: number;
  x: number;
  y: number;
  r: number;
  high: number;
  broken: boolean;
  burstAt: number;
  whole: number;
  shards: number[];
  shadow: ShadowPatch;
  lit: number;
}

interface CageSlot {
  cage: Cage;
  id: string;
  peg: string;
  body: number;
  shape: string;
  rope: number;
  stand: number;
  links: number[];
  shadow: ShadowPatch;
  under: ShadowPatch;
  laid: number;
  lit: number;
  creaked: number;
}

interface Using {
  by: number;
  id: string;
  startedAt: number;
  endsAt: number;
}

type CryptEvent = { t: string; [key: string]: any };

export class Things {
  stage: CryptStage;
  batch: ThingMeshes | null = null;
  shadows: ThingShadows | null = null;
  shapes: ThingShapes | null = null;
  urns: Urn[] = [];
  named = new Map<string, Urn>();
  cages: CageSlot[] = [];
  usings = new Map<number, Using>();
  what = el('strong');
  left = el('span');
  bar = el('div', 'cr-bar', { attrs: { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' } }, el('i'));
  box = el('div', 'cr-gather ct-using', { hidden: true }, el('div', 'cr-gather-words', {}, this.what, this.left), this.bar);
  visible = false;
  disposed = false;
  looked = 0;
  last = 0;
  me = { x: 0, y: 0 };

  constructor(stage: CryptStage) {
    this.stage = stage;
    stage.d.el.append(this.box);
    const { audio } = stage.d.o.game;
    if (audio?.more) {
      fetch(`${FOLDER}sound.json`)
        .then((r) => r.json())
        .then((parts) => {
          audio.more(`${FOLDER}sound`, parts);
        })
        .catch((error) => {
          console.warn('crypt: no sounds of the things', error);
        });
    }
    if (stage.d.o.game.scene) {
      loadThings(FOLDER).then(
        ({ shapes, places, picture }) => {
          if (this.disposed) picture.close();
          else this.build(shapes, places as any, picture);
        },
        (error) => {
          console.warn('crypt: no things', error);
        },
      );
    }
  }

  build(
    shapes: ThingShapes,
    places: ThingPlaces & { urns: Record<string, number[]>; old: number[][]; cages: Record<string, CagePlace> },
    picture: ImageBitmap,
  ): void {
    const batch = (this.batch = new ThingMeshes(shapes.geometry, picture));
    const shadows = (this.shadows = new ThingShadows());
    const scene = this.stage.d.o.game.scene;
    this.shapes = shapes;
    const addUrn = (id: string, row: number[], broken: boolean): void => {
      const { wide, high } = shapes.urns[row[0]!] as { wide: number; high: number };
      const size = row[1]!;
      const radius = wide * size;
      const { q } = placeOf(row);
      const lying = isLying(row);
      const [ox, , oz] = rotateByQuat(q, [0, lying ? (high * size) / 2 : 0, 0]);
      const half = lying ? high * size * 0.72 : radius * 1.45;
      const rest: [number, number, number, number] = [row[11]!, row[12]!, row[13]!, row[14]!];
      const heights = [
        [-half, half],
        [half, half],
        [-half, -half],
        [half, -half],
      ].map(([a, b]) => row[6]! + rotateByQuat(rest, [a!, 0, b!])[1]);
      const urn: Urn = {
        id,
        row,
        index: this.urns.length,
        x: (row[3]! + ox) * UNITS,
        y: (row[4]! - oz) * UNITS,
        r: lying ? high * size * 0.45 : radius,
        high: lying ? radius * 2 : high * size,
        broken,
        burstAt: -Infinity,
        whole: -1,
        shards: [],
        shadow: shadows.add(row[3]! + ox, oz - row[4]!, half, heights, false),
        lit: -1,
      };
      this.urns.push(urn);
      this.named.set(id, urn);
    };
    for (const [id, row] of Object.entries(places.urns)) addUrn(id, row, false);
    places.old.forEach((row, i) => {
      addUrn(`old-${i}`, row, true);
    });
    Object.entries(places.cages).forEach(([id, place], n) => {
      this.cages.push({
        cage: new Cage(n, place, shapes.trap as any, (shapes.peg as any).top),
        id,
        peg: place.peg,
        body: -1,
        shape: 'trap',
        rope: -1,
        stand: -1,
        links: [],
        shadow: shadows.add(place.at[0], -place.at[1], 4.4, place.ground, true),
        under: shadows.add(place.at[0], -place.at[1], 1, Array(49).fill(-500), true),
        laid: -1,
        lit: -1,
        creaked: -Infinity,
      });
    });
    shadows.close();
    scene.add(batch.mesh);
    scene.add(shadows.mesh);
    setPicker({
      pick: (ray, extra) => this.pick(ray, extra as number),
      part: (id) => this.part(id),
      tap: (id) => {
        this.tap(id);
      },
    });
    this.state();
  }

  state(): void {
    const { run, d } = this.stage;
    const now = performance.now();
    for (const urn of this.urns) {
      const thing = run.things.get(urn.id);
      if (thing && urn.broken !== (thing.state === 'broken')) {
        this.clear(urn);
        urn.broken = thing.state === 'broken';
        urn.burstAt = -Infinity;
      }
    }
    for (const slot of this.cages) {
      const thing = run.things.get(slot.id);
      if (thing) slot.cage.set(thing.state as any, now, thing.state === 'falling' && thing.endsAt ? d.clock.local(thing.endsAt) : undefined);
    }
    this.looked = 0;
  }

  receive(message: CryptEvent, at: number): void {
    switch (message.t) {
      case 'state':
        this.usings.clear();
        for (const using of message.state.using) this.usings.set(using.by, using);
        this.state();
        break;
      case 'object':
        this.changed(message.object, at);
        break;
      case 'using':
        this.usings.set(message.using.by, message.using);
        this.pose(message.using.by, true, message.using.id);
        break;
      case 'usingEnd':
        if (this.usings.get(message.by)?.id === message.id) {
          this.usings.delete(message.by);
          this.pose(message.by, false, message.id);
        }
        break;
      case 'moment':
        if (message.id !== 'cage-hit' && message.id !== 'cage-missed') break;
        {
          const slot = message.place && this.closest(message.place);
          const victim = message.id === 'cage-hit' ? this.feet(message.objectId) : null;
          if (slot) slot.cage.judged(at, victim, this.faces(message.objectId), this.eye);
        }
        break;
      case 'left':
        this.usings.clear();
    }
  }

  closest(at: Point): CageSlot | null {
    let best: CageSlot | null = null;
    let far = 4;
    for (const slot of this.cages) {
      const d = Math.hypot(slot.cage.home[0] - at.x / UNITS, -slot.cage.home[2] - at.y / UNITS);
      if (d < far) {
        best = slot;
        far = d;
      }
    }
    return best;
  }

  feet(id: number): Vec3 | null {
    const pos = this.stage.d.o.game.sim()?.entity(id)?.pos;
    const scene = this.stage.d.o.game.scene;
    return pos && scene ? [pos.x / UNITS, scene.groundHeight(pos.x, pos.y) / UNITS, -pos.y / UNITS] : null;
  }

  get eye(): { x: number; y: number; z: number } | null {
    return this.stage.d.o.game.scene?.camera?.position ?? null;
  }

  faces(id: number): number {
    return facingToYaw(this.stage.d.o.game.sim()?.entity(id)?.facing ?? 0);
  }

  lies(cage: Cage, victim: Vec3 | null, facing: number): number {
    const from = victim ?? cage.home;
    const players = [...(this.stage.d.o.game.sim()?.entities() ?? [])].filter((e: any) => e.kind === 'player');
    const { long, wide } = this.shapes!.wreck as { long: number; wide: number };
    const scores = cage.place.rests.map(
      (rest) =>
        Math.hypot(from[0] - rest[0]!, from[2] + rest[1]!) +
        (victim
          ? 1e3 *
            Math.max(
              0,
              CATCH_REACH +
                THROW_REACH * Math.max(0, Math.cos(facing + THROW_AIM - Math.atan2(from[2] + rest[1]!, rest[0]! - from[0]))) -
                rectDistance(rest, (cage.high / 2) * WRECK_SIZE, (cage.wide / 2) * WRECK_SIZE, from[0], from[2]),
            )
          : 0) +
        players.reduce(
          (sum: number, p: any) => sum + 100 * Math.max(0, 1.3 - rectDistance(rest, long / 2, wide / 2, p.pos.x / UNITS, -p.pos.y / UNITS)),
          0,
        ),
    );
    return scores.indexOf(Math.min(...scores));
  }

  changed(object: CryptThing & { by?: number }, at: number): void {
    const { d } = this.stage;
    const urn = this.named.get(object.id);
    const slot = this.cages.find((c) => c.id === object.id);
    if (urn) {
      const broken = object.state === 'broken';
      if (broken === urn.broken) return;
      this.clear(urn);
      urn.broken = broken;
      urn.burstAt = broken ? at : -Infinity;
      if (broken) this.burst(urn, object.by);
      this.looked = 0;
    } else if (slot) {
      slot.cage.set(object.state as any, at, object.state === 'falling' && object.endsAt ? d.clock.local(object.endsAt) : undefined);
      this.looked = 0;
    }
  }

  pose(by: number, on: boolean, id: string): void {
    const thing = this.stage.run.things.get(id);
    this.stage.d.o.game.sim()?.gather(by, on, thing ? { x: thing.x, y: thing.y } : undefined);
  }

  burst(urn: Urn, by: number | undefined): void {
    const { stage } = this;
    const sim = stage.d.o.game.sim();
    if (Math.hypot(urn.x - this.me.x, urn.y - this.me.y) > 1550) urn.burstAt = -Infinity;
    else {
      stage.sound(SOUNDS.burst[Math.floor(hash01(urn.index) * 3) % 3]!, urn.x, urn.y);
      stage.scene?.at(28, urn.x, urn.y, 0.22 + urn.r * 0.2);
      if (by) sim?.apply({ t: 'pickedUp', objectId: by });
    }
  }

  show(visible: boolean): void {
    this.visible = visible;
    if (!visible) {
      this.box.hidden = true;
      this.usings.clear();
      for (const urn of this.urns) this.clear(urn);
      for (const slot of this.cages) this.drop(slot);
    }
    if (this.batch) this.batch.mesh.visible = this.shadows!.mesh.visible = visible;
    this.looked = 0;
  }

  frame(now: number, me: Point): void {
    this.me.x = me.x;
    this.me.y = me.y;
    const dt = Math.min(0.1, (now - this.last) / 1e3);
    this.last = now;
    if (!this.visible) return;
    this.drawBar(now);
    if (!this.batch) return;
    if (now - this.looked >= LOOK_MS) {
      this.looked = now;
      this.look();
    }
    for (const urn of this.urns) if (urn.burstAt > -Infinity && urn.shards.length) this.fly(urn, now);
    for (const slot of this.cages) if (slot.body >= 0) this.move(slot, now, dt);
  }

  look(): void {
    const batch = this.batch!;
    const shadows = this.shadows!;
    const { x, y } = this.me;
    for (const urn of this.urns) {
      if (Math.hypot(urn.x - x, urn.y - y) / UNITS > (urn.broken ? BROKEN_SHOWN : URN_SHOWN) + (urn.whole >= 0 || urn.shards.length ? 3 : 0)) {
        this.clear(urn);
        continue;
      }
      if (urn.broken && !urn.shards.length) this.lay(urn);
      else if (!urn.broken && urn.whole < 0) {
        const place = placeOf(urn.row);
        urn.whole = batch.take(`u${urn.row[0]}`);
        batch.put(urn.whole, place.at, place.q, place.size);
        urn.lit = -1;
      }
      shadows.set(urn.shadow, urn.broken ? 0.3 : 0.62);
      const [r, g, b, level] = this.light(urn.x, urn.y, urn.row[15]!, urn.row[16]!, urn.row[17]!);
      if (level !== urn.lit) {
        urn.lit = level;
        for (const instance of urn.whole >= 0 ? [urn.whole] : urn.shards) batch.light(instance, r, g, b);
      }
    }
    for (const slot of this.cages) {
      const { cage } = slot;
      if (Math.hypot(cage.home[0] * UNITS - x, -cage.home[2] * UNITS - y) / UNITS > CAGE_SHOWN) {
        this.drop(slot);
        continue;
      }
      if (slot.body < 0) {
        slot.shape = 'trap';
        slot.body = batch.take(slot.shape);
        slot.rope = batch.take(cage.place.top > 170 ? 'rope40' : 'rope8');
        slot.stand = batch.take('peg');
        for (let i = 0; i < Cage.LINKS; i++) slot.links.push(batch.take('link'));
        batch.put(slot.stand, [cage.hook[0], cage.place.pegAt[2], cage.hook[2]], [0, 0, 0, 1]);
        slot.lit = -1;
      }
      const up = cage.state === 'up';
      const { light, pegLight } = cage.place;
      const lit = this.light(cage.home[0] * UNITS, -cage.home[2] * UNITS, ...light);
      if (lit[3] + (up ? 0.5 : 0) !== slot.lit) {
        slot.lit = lit[3] + (up ? 0.5 : 0);
        batch.light(slot.body, lit[0] * (up ? 1.05 : 1), lit[1] * (up ? 1.12 : 1), lit[2] * (up ? 1.3 : 1));
        batch.light(slot.rope, lit[0], lit[1], lit[2]);
        for (const instance of [slot.stand, ...slot.links]) batch.light(instance, ...pegLight);
      }
      this.signs(slot, up);
    }
  }

  signs(slot: CageSlot, up: boolean): void {
    const { scene, run } = this.stage;
    const key = `ct ${slot.id}`;
    const { home, place, hook } = slot.cage;
    const x = home[0] * UNITS;
    const y = -home[2] * UNITS;
    const z = (home[1] + place.hangs + 1.6) * UNITS;
    const peg = run.things.get(slot.peg);
    if (up) {
      scene?.hold(key, FX.blueFlame, 1.7, { x, y, z });
      scene?.lamp(key, x, y, z, ARMED, 11);
    } else {
      scene?.release(key);
      scene?.dropLamp(key);
    }
    if (peg?.usable) scene?.ring(`ct ${slot.peg}`, hook[0] * UNITS, -hook[2] * UNITS, 1.5, '#ffc860', true);
    else scene?.dropRing(`ct ${slot.peg}`);
  }

  light(x: number, y: number, r: number, g: number, b: number): [number, number, number, number] {
    const fires = cryptGloom.fires as { lightAt(x: number, y: number): number } | null;
    const level = (Math.round((fires?.lightAt(x, y) ?? 0) * 20) / 20) * 0.9;
    return [r * (1 + level), g * (1 + level * 0.65), b * (1 + level * 0.33), level];
  }

  rows(urn: Urn): number[][] {
    return (this.shapes!.urns[urn.row[0]!] as { breaks: number[][][] }).breaks[urn.row[2]!]!;
  }

  lay(urn: Urn): void {
    this.rows(urn).forEach((_, piece) => {
      urn.shards.push(this.batch!.take(shardName(urn.row[0]!, urn.row[2]!, piece)));
    });
    urn.lit = -1;
    if (urn.burstAt === -Infinity || this.stage.calm) {
      urn.burstAt = -Infinity;
      this.place(urn, Infinity);
    } else this.place(urn, 0);
  }

  place(urn: Urn, ms: number): void {
    const rows = this.rows(urn);
    const size = urn.row[1]!;
    urn.shards.forEach((instance, i) => {
      const path = shardPath(urn.row, rows, i, rotateByQuat, mulQuat);
      if (ms >= shardFlightMs(i) + 200) this.batch!.put(instance, path.to, path.q1, size);
      else this.batch!.put(instance, shardAt(i, ms, path.from, path.to), shardTurn(i, ms, path.q0, path.q1), size);
    });
  }

  fly(urn: Urn, now: number): void {
    const ms = now - urn.burstAt;
    this.place(urn, ms);
    if (ms > 900) urn.burstAt = -Infinity;
  }

  clear(urn: Urn): void {
    if (!this.batch) return;
    if (urn.whole >= 0) {
      this.batch.give(urn.whole);
      urn.whole = -1;
    }
    for (const instance of urn.shards) this.batch.give(instance);
    urn.shards.length = 0;
    this.shadows!.set(urn.shadow, 0);
  }

  drop(slot: CageSlot): void {
    if (slot.body < 0) return;
    for (const instance of [slot.body, slot.rope, slot.stand, ...slot.links]) this.batch!.give(instance);
    slot.body = -1;
    slot.links.length = 0;
    this.shadows!.set(slot.shadow, 0);
    this.shadows!.set(slot.under, 0);
    const { scene } = this.stage;
    scene?.release(`ct ${slot.id}`);
    scene?.dropLamp(`ct ${slot.id}`);
    scene?.dropRing(`ct ${slot.peg}`);
  }

  move(slot: CageSlot, now: number, dt: number): void {
    const { stage } = this;
    const batch = this.batch!;
    const { cage } = slot;
    const { calm } = stage;
    const boss = stage.run.boss?.key === 'gordon' ? stage.run.boss : null;
    const bossAt = boss ? this.feet(boss.objectId) : null;
    const [hx, hy, hz] = cage.home;
    const x = hx * UNITS;
    const y = -hz * UNITS;
    const close = bossAt !== null && cage.state === 'up' && Math.hypot(bossAt[0] - hx, bossAt[2] - hz) < BOSS_NEAR;
    cage.near(close, dt);
    if (close && now - slot.creaked > CREAK_MS) {
      slot.creaked = now;
      stage.sound(SOUNDS.creak, x, y);
    }
    if (cage.state === 'falling' && bossAt && now > cage.released + 700 && now < cage.lands) {
      cage.catches(Math.hypot(bossAt[0] - hx, bossAt[2] - hz) < 3.4 ? bossAt : null, this.faces(boss!.objectId), this.eye);
    }
    for (const beat of cage.beats(now, boss !== null)) {
      const [sx, , sz] = cage.stood;
      const rest = cage.place.rests[cage.rest]!;
      if (beat === 'rattles') stage.sound(SOUNDS.chain, cage.hook[0] * UNITS, -cage.hook[2] * UNITS, 0.6);
      else if (beat === 'lands') {
        stage.sound(SOUNDS.crash, sx * UNITS, -sz * UNITS, 0.5);
        stage.scene?.at(28, sx * UNITS, -sz * UNITS, 1.2);
      } else if (beat === 'moves') {
        cage.rest = this.lies(cage, cage.victim, boss ? this.faces(boss.objectId) : 0);
        if (cage.victim && boss && !calm) stage.d.o.game.sim()?.perform?.(boss.objectId, GORDON_THROW.seq, GORDON_THROW.ms, GORDON_THROW.rate, true);
        else stage.sound(SOUNDS.creak, sx * UNITS, -sz * UNITS);
      } else if (beat === 'knocked') stage.sound(SOUNDS.crash, sx * UNITS, -sz * UNITS, 0.3);
      else if (beat === 'thrown') {
        if (boss) stage.sound(SOUNDS.thrown, sx * UNITS, -sz * UNITS, 0.5);
      } else {
        if (!(cage.victim && boss)) stage.sound(SOUNDS.crash, rest[0]! * UNITS, rest[1]! * UNITS, 0.4);
        stage.scene?.at(28, rest[0]! * UNITS, rest[1]! * UNITS, 1.2);
      }
    }
    const pose = cage.pose(now, calm);
    const raised = Math.min(1, Math.max(0, (pose.at[1] - hy) / cage.place.hangs));
    const top = rotateByQuat(pose.q, [0, cage.high + 0.1, 0]);
    const ropeLength = cage.place.top > 170 ? 44 : 14;
    const shape = pose.wreck ? 'wreck' : 'trap';
    const gone = Math.max(0, now - cage.leaves);
    if (shape !== slot.shape) {
      batch.give(slot.body);
      slot.body = batch.take(shape);
      slot.shape = shape;
      slot.lit = -1;
      this.look();
    }
    batch.put(slot.body, pose.at, pose.q, pose.size, pose.size, pose.flat);
    if (pose.wreck && slot.laid !== cage.rest) {
      const [rx, ry] = cage.place.rests[cage.rest]!;
      const [turn, ...heights] = cage.place.under[cage.rest]!;
      const { long, wide } = this.shapes!.wreck as { long: number; wide: number };
      slot.laid = cage.rest;
      this.shadows!.lay(slot.under, [rx!, -ry!], turn!, [long / 2 + 0.55, wide / 2 + 0.55], heights);
    }
    this.shadows!.set(slot.under, pose.wreck ? 0.85 : 0);
    this.shadows!.set(
      slot.shadow,
      pose.wreck ? 0 : cage.state !== 'up' && gone > 0 ? 0.85 * Math.max(0, 1 - gone / 400) : 0.5 + 0.35 * (1 - raised),
      pose.at[0] - hx,
      pose.at[2] - hz,
    );
    const loose = cage.state !== 'up' && gone > 0;
    const back = loose ? Math.min(1, gone / 700) : 0;
    const [sx, , sz] = cage.stood;
    const end: Vec3 = loose
      ? [sx + (hx - sx) * back, hy + cage.high + 0.3, sz + (hz - sz) * back]
      : [pose.at[0] + top[0], pose.at[1] + top[1], pose.at[2] + top[2]];
    const lean = (end[0] - hx) / ropeLength;
    batch.put(slot.rope, [end[0] - lean * ropeLength, end[1] + ropeLength, loose ? hz : end[2]], [0, 0, 0, 1]);
    const links = cage.chain(now, calm);
    slot.links.forEach((instance, i) => {
      const link = links[i];
      if (link) batch.put(instance, link.at, link.q, 1, cage.length / Cage.LINKS / 2);
      else batch.put(instance, [hx, -500, hz], [0, 0, 0, 1], 1e-3);
    });
  }

  drawBar(now: number): void {
    const using = this.usings.get(this.stage.me!);
    this.box.hidden = !using;
    if (!using) return;
    const { clock } = this.stage.d;
    const start = clock.local(using.startedAt);
    const end = clock.local(using.endsAt);
    const done = Math.min(1, Math.max(0, (now - start) / Math.max(1, end - start)));
    const kind = this.stage.run.things.get(using.id)?.kind ?? '';
    const label = cryptLabel('object', kind);
    setText(this.what, label);
    setText(this.left, '');
    if (this.bar.getAttribute('aria-label') !== label) this.bar.setAttribute('aria-label', label);
    setVar(this.bar, '--f', done.toFixed(3));
    this.bar.setAttribute('aria-valuenow', String(Math.round(done * 100)));
  }

  mine(thing: CryptThing | undefined): thing is CryptThing {
    return thing !== undefined && !!thing.usable && (thing.kind === 'urn' || thing.kind === 'winch');
  }

  use(id: string): void {
    if (!this.usings.has(this.stage.me!)) this.stage.d.send({ op: 'use', id });
  }

  nearest(me: Point): { far: number; at: Point; text: string; use: () => void } | null {
    if (this.usings.has(this.stage.me!)) return null;
    let best: CryptThing | null = null;
    let far = Infinity;
    for (const thing of this.stage.run.things.values()) {
      if (!this.mine(thing)) continue;
      const d = Math.hypot(thing.x - me.x, thing.y - me.y);
      if (d <= thing.radius && d < far) {
        best = thing;
        far = d;
      }
    }
    const found = best;
    return (
      found && {
        far,
        at: { x: found.x, y: found.y },
        text: cryptLabel('object', found.kind),
        use: () => {
          this.use(found.id);
        },
      }
    );
  }

  pick(ray: Ray, spread: number): { id: number; distance: number; radius: number } | null {
    if (!this.visible || !this.stage.run.inside) return null;
    let best: { id: number; distance: number; radius: number } | null = null;
    const { things } = this.stage.run;
    const test = (id: number, x: number, y: number, z: number, radius: number, height: number): void => {
      const far = Math.hypot(x - ray.origin.x, y - ray.origin.y);
      const r = Math.max(radius, spread * far * 0.6);
      const distance = rayCapsule(ray, { x, y, z }, r, Math.max(height, r * 2));
      if (distance !== null && (!best || distance < best.distance)) best = { id, distance, radius: Math.max(16, r) };
    };
    for (const urn of this.urns) {
      if (urn.whole >= 0 && Math.hypot(urn.x - this.me.x, urn.y - this.me.y) < 850 && this.mine(things.get(urn.id))) {
        test(pickId(urn.index), urn.x, urn.y, urn.row[6]! * UNITS, urn.r * UNITS, urn.high * UNITS);
      }
    }
    this.cages.forEach((slot, i) => {
      const [px, py, pz] = slot.cage.place.pegAt;
      if (slot.stand >= 0 && this.mine(things.get(slot.peg))) test(pickId(PEG_PICKS + i), px * UNITS, py * UNITS, pz * UNITS, 14, 46);
    });
    return best;
  }

  idOf(id: number): { id: string; inst: number } | null {
    if (!isPickId(id)) return null;
    const index = pickIndex(id);
    const urn = this.urns[index];
    const slot = this.cages[index - PEG_PICKS];
    return index >= PEG_PICKS ? (slot ? { id: slot.peg, inst: slot.stand } : null) : urn ? { id: urn.id, inst: urn.whole } : null;
  }

  part(id: number): { mesh: ThingMeshes['mesh']; instance: number } | null {
    const found = this.idOf(id);
    return found && found.inst >= 0 && this.batch ? { mesh: this.batch.mesh, instance: found.inst } : null;
  }

  tap(id: number): void {
    const thing = this.stage.run.things.get(this.idOf(id)?.id ?? '');
    if (!this.mine(thing)) return;
    if (Math.hypot(thing.x - this.me.x, thing.y - this.me.y) <= thing.radius) this.use(thing.id);
    else {
      this.stage.d.o.walkTo({ x: thing.x, y: thing.y }, thing.radius * 0.85, () => {
        this.use(thing.id);
      });
    }
  }

  info(): { instances: number; whole: number; lying: number; cages: string[] } {
    return {
      instances: this.batch?.used ?? 0,
      whole: this.urns.filter((u) => u.whole >= 0).length,
      lying: this.urns.filter((u) => u.shards.length).length,
      cages: this.cages.map((c) => c.cage.state),
    };
  }

  dispose(): void {
    this.show(false);
    this.disposed = true;
    setPicker(null);
    this.box.remove();
    const scene = this.stage.d.o.game.scene;
    if (this.batch) {
      scene?.remove(this.batch.mesh);
      this.batch.dispose();
      this.batch = null;
    }
    if (this.shadows) {
      scene?.remove(this.shadows.mesh);
      this.shadows.dispose();
      this.shadows = null;
    }
  }
}
