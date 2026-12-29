import "../../../styles/play/crypt-stage.css";

import { Vector3, type Camera, type Object3D } from "three";
import {
  attackPace,
  BOSS_HURT_SOUNDS,
  BOSS_MOVES,
  BOSS_SOUND,
  BOSS_VOICES,
  bossTiming,
  FX,
  leadMs,
  moveVoices,
  SOUND,
} from "../../../data/boss-moves.js";
import { clearBlockedAreas, cryptGloom, ownMonster, setBlockedArea } from "../../../data/own.js";
import { inPortalArea, PORTAL_SPOT } from "../../../engine/rift-portal.js";
import { cryptLabel, cryptText } from "../../../props/crypt/texts.js";
import { NpcActs } from "./acts.js";
import { ThrownBones } from "./bones.js";
import { pyreReach, type CardChest } from "./cards.js";
import { DungeonEffects, type StageAudio, type StageLamp } from "./effects.js";
import {
  DungeonRun,
  type Boss,
  type DungeonClock,
  type DungeonHello,
  type DungeonMsg,
  type Sign,
  type SignInfo,
  type Thing,
} from "./run.js";
import { SignDecals } from "./signs.js";
import { DungeonView } from "./view.js";

export interface StageScene {
  quality: "phone" | "tablet" | "desktop";
  camera: Camera;
  add(object: Object3D): void;
  remove(object: Object3D): void;
  entityBone(id: number, name: string): Object3D | null | undefined;
  entityPoint(id: number, which: string, out: Vector3): boolean;
  groundHeight(x: number, y: number): number;
  toScene(at: { x: number; y: number; z: number }, out: Vector3): Vector3;
}

interface StageEntity {
  pos: { x: number; y: number; z: number };
  facing: number;
  dead?: boolean;
  anim: string;
  templateId: number;
  name?: string;
}

interface StageSim {
  self?: { id: number; targetId?: number | null; blocks: { level: number; classId: number } } | null;
  entity(id: number): StageEntity | undefined;
  entities(): Iterable<StageEntity>;
  perform?(id: number, seq: number, ms: number, rate: number, force?: boolean): void;
  apply(event: object): void;
}

export interface StageGame {
  scene: (StageScene & { camera: Camera }) | null;
  audio: StageAudio | null;
  lamps?: StageLamp[] | null;
  sim(): StageSim | null | undefined;
  sound?: (id: number) => void;
  ui: { toast(text: string): void };
  project(id: number): { x: number; y: number } | null;
  cameraYaw?: () => number;
}

export interface DungeonHost {
  o: {
    game: StageGame;
    say(text: string): void;
    itemName(id: number): string;
    itemIcon(id: number): { url: string; x: number; y: number; size: number } | undefined;
    busy(): boolean;
    party(): { members: { name: string; level: number }[]; leads: boolean } | null | undefined;
    invite: { word(): string; ask(name: string): boolean };
    seek(text: string): void;
    mapId(): number;
  };
  clock: DungeonClock;
  hello: DungeonHello | null;
  el: HTMLElement;
  window: HTMLElement;
  extras: ((stage: Stage) => StageExtra)[];
  send(msg: object): void;
  close(): void;
  use(): void;
  tap(): void;
}

export interface StageExtra {
  show(visible: boolean): void;
  receive(msg: DungeonMsg, now: number): void;
  frame(now: number, me: Point): void;
  dispose(): void;
  holds?(): boolean;
  unopened?(): boolean | null;
  music?(boss: string): number | null | undefined;
  draws?(gate: string): boolean;
  owns?(kind: string): boolean;
  enters?(boss: string): boolean;
  nearest?(me: Point): { far: number; at: NearAt; text?: string; use(): void } | null | undefined;
}

export interface Point {
  x: number;
  y: number;
}

type NearAt = { x: number; y: number; up?: number };

export interface Nearest {
  far: number;
  thing: Thing | null;
  at: NearAt;
  text?: string;
  use?: () => void;
}

export interface MapMark {
  mapId: number;
  x: number;
  y: number;
  kind: "portal";
  label: string;
}

export type DungeonLook = { objectId: number; light: boolean; title: string };

interface Pose {
  at: number;
  run: () => void;
}

const BOSS_VOLUME = 0.5;
const NEAR_SOUND = 220;
const CALL_LEAD_MS = 1e3;
const CALL_MIN_MS = 700;
const WON_DELAY_MS = 1100;
const THROW_RATE = 1.5;
const UNIT = 25;
const HEAR_FAR = 900;
const CARD_FAR = 1e6;
const PORTAL_REACH = 1125;
const RISE_MS: Record<number, number> = {
  51102100: 3e3,
  51102110: 3e3,
  51102120: 3e3,
  51103500: 2e3,
  51104100: 1333,
  51104200: 1333,
};
const HEALER_CLASS = 8;

const modelOf = (templateId: number): number => (ownMonster(templateId)?.modelId as number | undefined) ?? 0;

export const baseClass = (classId: number): number => ((classId - 1) % 8) + 1;

export class Stage {
  d: DungeonHost;
  run: DungeonRun;
  scene: DungeonEffects | null;
  signs: SignDecals | null;
  bones: ThrownBones | null;
  view: DungeonView;
  extras: StageExtra[];
  acts: NpcActs;
  less = matchMedia("(prefers-reduced-motion: reduce)");
  looks = new Map<number, DungeonLook>();
  poses: Pose[] = [];
  heard = new Map<number, number>();
  point = new Vector3();
  last = 0;
  music = 0;
  visible = false;
  changed = true;
  arrived = false;

  constructor(dungeon: DungeonHost) {
    this.d = dungeon;
    const { game } = dungeon.o;
    this.run = new DungeonRun(dungeon.clock);
    this.scene =
      game.scene && game.audio
        ? new DungeonEffects({
            hook: game.scene,
            sound: game.audio,
            lamps: game.lamps ?? null,
            calm: () => this.less.matches,
            entities: () => game.sim()?.entities() ?? [],
          })
        : null;
    this.signs = game.scene ? new SignDecals(game.scene, dungeon.clock, () => this.less.matches) : null;
    this.bones = game.scene ? new ThrownBones(game.scene, () => this.less.matches) : null;
    this.view = new DungeonView(this);
    this.acts = new NpcActs({
      now: () => performance.now(),
      calm: () => this.less.matches,
      dust: (id) => this.scene?.on(FX.dust, id, 0, 0.5),
      clips: (id) => {
        const entity = game.sim()?.entity(id);
        return entity && !entity.dead && (entity.anim === "idle" || entity.anim === "skill")
          ? bossTiming(modelOf(entity.templateId))
          : null;
      },
      play: (id, seq, ms, rate) => game.sim()?.perform?.(id, seq, ms, rate, true),
    });
    this.extras = dungeon.extras.map((make) => make(this));
  }

  get me(): number {
    return this.d.o.game.sim()?.self?.id ?? 0;
  }

  get myClass(): number {
    return baseClass(this.d.o.game.sim()?.self?.blocks.classId ?? 1);
  }

  get calm(): boolean {
    return this.less.matches;
  }

  name(id: number): string {
    return this.run.players.find((player) => player.objectId === id)?.name ?? this.d.o.game.sim()?.entity(id)?.name ?? "";
  }

  show(visible: boolean): void {
    this.visible = this.arrived = visible;
    if (!visible) {
      this.signs?.clear();
      this.bones?.clear();
      this.view.hide();
    }
    for (const extra of this.extras) extra.show(visible);
  }

  says(ask: (extra: StageExtra) => boolean | undefined): boolean {
    return this.extras.some((extra) => ask(extra) === true);
  }

  get waits(): boolean {
    return this.says((extra) => extra.holds?.());
  }

  get unopened(): boolean | null {
    const extra = this.extras.find((other) => other.unopened);
    return extra ? extra.unopened!() : false;
  }

  sound(id: number, x?: number, y?: number, gain = 1, far = HEAR_FAR * 0.6): void {
    const { game } = this.d.o;
    const now = performance.now();
    if (now - (this.heard.get(id) ?? -1 / 0) < 250) return;
    this.heard.set(id, now);
    const me = this.me ? game.sim()?.entity(this.me) : void 0;
    let distance = 0;
    let pan = 0;
    if (me && x !== void 0 && y !== void 0) {
      distance = Math.min(far, Math.hypot(x - me.pos.x, y - me.pos.y) * gain);
      const angle = Math.atan2(y - me.pos.y, x - me.pos.x) - (game.cameraYaw?.() ?? 0);
      pan = Math.hypot(x - me.pos.x, y - me.pos.y) < 40 ? 0 : -Math.sin(angle) * 0.7;
    }
    game.audio?.play(id, 1, distance, pan);
  }

  call(id: number, sign: Sign | SignInfo): void {
    const [x = sign.x, y = sign.y] = this.at(sign.bossId);
    const boss = this.run.bosses.has(sign.bossId);
    this.sound(id, x, y, boss ? BOSS_VOLUME : 1, sign.on.includes(this.me) ? NEAR_SOUND : boss ? HEAR_FAR * 0.6 : HEAR_FAR);
  }

  retune(): void {
    this.tune();
  }

  tune(): void {
    const boss = this.run.boss;
    const music =
      (this.run.inside
        ? this.extras.reduce<number | null>((found, extra) => found ?? extra.music?.(boss?.key ?? "") ?? null, null)
        : null) ?? (boss ? ((BOSS_HURT_SOUNDS as Record<string, number>)[boss.key] ?? 0) : 0);
    if (music !== this.music) {
      this.music = music;
      this.d.o.game.audio?.music(music || this.d.o.mapId());
    }
  }

  receive(msg: DungeonMsg, now: number): void {
    const { run, scene, view, d } = this;
    const sim = d.o.game.sim();
    const wasInside = run.inside;
    const oldBoss = msg.t === "boss" ? run.bosses.get(msg.boss.objectId) : void 0;
    const oldThing = msg.t === "object" ? run.things.get(msg.object.id) : void 0;
    const oldGate = msg.t === "gate" ? run.gates.get(msg.gate.id) : void 0;
    run.receive(msg, now);
    this.changed = true;
    switch (msg.t) {
      case "hello":
        view.refresh();
        break;
      case "offer":
        if (msg.leader !== this.me) d.o.game.sound?.(BOSS_SOUND);
        break;
      case "state":
        this.load();
        for (const gate of msg.state.gates) setBlockedArea(gate.id, gate.open ? null : gate);
        this.poses.length = 0;
        this.bones?.clear();
        for (const cast of msg.state.casts) this.pose(cast.objectId, cast.move, cast.startedAt, cast.endsAt);
        for (const sign of msg.state.signs) this.toss(sign);
        this.acts.clear();
        for (const act of msg.state.acts) this.acts.set([act.objectId], act.act);
        break;
      case "gate":
        setBlockedArea(msg.gate.id, msg.gate.open ? null : msg.gate);
        if (msg.gate.open && oldGate && !oldGate.open && !this.says((extra) => extra.draws?.(msg.gate.id)))
          this.sound(SOUND.gate, (msg.gate.x1 + msg.gate.x2) / 2, (msg.gate.y1 + msg.gate.y2) / 2);
        break;
      case "object":
        if (msg.object.state !== oldThing?.state && !this.owned(msg.object)) {
          if (msg.object.state === "lit") {
            this.sound(SOUND.flame, msg.object.x, msg.object.y);
            scene?.at(FX.souls, msg.object.x, msg.object.y, 1.2);
          }
          if (msg.object.kind === "chest" && !oldThing) scene?.at(FX.column, msg.object.x, msg.object.y, 1.2);
        }
        break;
      case "mark":
        if (msg.mark.kind === "flame" && !wasInside) break;
        if (msg.mark.kind === "flame") this.sound(SOUND.flame, ...this.at(msg.mark.objectId));
        if (msg.mark.kind === "brand" && msg.mark.healed === 0) this.sound(SOUND.brand, ...this.at(msg.mark.objectId));
        if (msg.mark.kind === "strong") scene?.on(FX.casts, msg.mark.objectId, 0, 1.6);
        break;
      case "markEnd":
        if (msg.kind === "brand" && msg.why === "healed") {
          scene?.on(FX.mended, msg.objectId);
          this.sound(SOUND.mended, ...this.at(msg.objectId));
        }
        break;
      case "point": {
        const point = run.points.find((other) => other.id === msg.id);
        view.banner(cryptText("ui.checkpoint"), "");
        if (point) scene?.at(FX.rest, point.x, point.y, 1.4);
        this.sound(SOUND.flame);
        break;
      }
      case "sign":
        {
          const [first, second] = moveVoices(msg.sign)!;
          const warnAt = d.clock.local(msg.sign.hitAt) - CALL_LEAD_MS;
          this.call(first!, msg.sign);
          if (warnAt - now > CALL_MIN_MS)
            this.poses.push({
              at: warnAt,
              run: () => {
                const sign = run.signs.get(msg.sign.id);
                if (sign && sign.blownAt === 1 / 0) this.call(second!, sign);
              },
            });
        }
        this.toss(msg.sign);
        if (msg.sign.kind === "light")
          this.poses.push({
            at: d.clock.local(msg.sign.hitAt),
            run: () => {
              scene?.at(FX.lightComes, msg.sign.x, msg.sign.y, 1.6);
            },
          });
        break;
      case "boss":
        if (msg.boss.state === "fighting") {
          if (oldBoss) {
            if (oldBoss.phase !== msg.boss.phase) {
              scene?.on(FX.casts, msg.boss.objectId, 0, 2.4);
              this.cry(msg.boss);
            }
          } else {
            if (!this.says((extra) => extra.enters?.(msg.boss.key))) {
              view.banner(cryptLabel("boss", msg.boss.key), "");
              this.cry(msg.boss);
            }
            scene?.on(FX.casts, msg.boss.objectId, 0, 2.4);
          }
        } else if (msg.boss.state === "dead") {
          this.poses.push({ at: now + WON_DELAY_MS, run: () => this.sound(SOUND.won) });
          if (sim?.entity(msg.boss.objectId)) scene?.on(FX.column, msg.boss.objectId, 0, 2);
        }
        break;
      case "act":
        this.acts.set(msg.objectIds, msg.act);
        break;
      case "rise":
        this.climb(msg.objectIds, msg.endsAt, msg.x, msg.y);
        break;
      case "cast":
        this.pose(msg.cast.objectId, msg.cast.move, msg.cast.startedAt, msg.cast.endsAt);
        break;
      case "castEnd": {
        const move = BOSS_MOVES[msg.move];
        if (msg.interrupted) {
          sim?.apply({ t: "attack", error: 0, skill: false, casterId: msg.objectId, code: 0, targets: [] });
          break;
        }
        if (move?.done && !move.done.sound) scene?.on(move.done.fx, msg.objectId, sim?.entity(msg.objectId)?.facing, move.done.scale);
        break;
      }
      case "pulse": {
        const [x, y] = this.at(msg.bossId);
        this.sound(SOUND.pulse);
        if (x !== void 0) scene?.at(FX.orb, x, y!, 2);
        break;
      }
      case "say": {
        const text = cryptLabel("say", msg.key, msg.args);
        const boss = msg.key.endsWith("-start") ? msg.key.slice(0, -6) : "";
        if (text) {
          if (!(boss && this.says((extra) => extra.enters?.(boss)))) view.banner("", text);
          d.o.say(text);
        }
        break;
      }
      case "refused": {
        const text =
          msg.op === "potion" && msg.readyAt
            ? cryptText("ui.potion", { n: Math.max(1, Math.ceil((d.clock.local(msg.readyAt) - now) / 1e3)) })
            : cryptLabel("refused", msg.why);
        if (text) d.o.game.ui.toast(text);
        break;
      }
      case "invite":
        if (msg.open) d.o.say(cryptText("ui.partyOpen"));
        break;
      case "look":
        if (msg.light || msg.title) this.looks.set(msg.objectId, msg);
        else this.looks.delete(msg.objectId);
        break;
      case "left":
        this.acts.clear();
        scene?.clear();
        this.signs?.clear();
        this.bones?.clear();
        this.poses.length = 0;
        clearBlockedAreas();
    }
    view.receive(msg);
    for (const extra of this.extras) extra.receive(msg, now);
    this.tune();
  }

  load(): void {
    this.bones?.load();
    this.scene?.load().then(
      () => {
        this.changed = true;
      },
      (error) => console.warn("dungeon: no effects", error),
    );
  }

  cry(boss: Boss): void {
    const voice = (BOSS_VOICES as Record<string, number>)[boss.key];
    if (voice) this.sound(voice, ...this.at(boss.objectId), BOSS_VOLUME);
  }

  at(id: number): [number, number] | [] {
    const pos = this.d.o.game.sim()?.entity(id)?.pos;
    return pos ? [pos.x, pos.y] : [];
  }

  pose(id: number, move: string, startedAt: number, endsAt: number): void {
    const { clock } = this.d;
    const sim = this.d.o.game.sim();
    const info = BOSS_MOVES[move];
    const entity = sim?.entity(id);
    const start = clock.local(startedAt);
    const end = clock.due(endsAt);
    const ms = end - start;
    const timing = bossTiming(modelOf(entity?.templateId ?? 0));
    const still = (): boolean => {
      const cast = this.run.casts.get(id);
      return cast?.move === move && cast.endsAt === endsAt;
    };
    if (info?.cast) {
      const { fx, scale } = info.cast;
      this.poses.push({
        at: start,
        run: () => {
          if (still()) this.scene?.on(fx, id, entity?.facing, scale);
        },
      });
    }
    if (timing && ms > 300 && !info?.own) {
      const { after, rate } = attackPace(timing, ms - (info?.throws?.ms ?? 0));
      this.poses.push({
        at: start + after,
        run: () => {
          if (still()) this.d.o.game.sim()?.perform?.(id, timing.seq, timing.length / rate, rate);
        },
      });
    }
    if (info?.done?.sound) {
      const { fx, scale, sound } = info.done;
      this.poses.push({
        at: end,
        run: () => {
          if (still()) {
            this.scene?.on(fx, id, this.d.o.game.sim()?.entity(id)?.facing, scale);
            this.sound(sound, ...this.at(id));
          }
        },
      });
    }
  }

  toss(sign: SignInfo): void {
    const throws = BOSS_MOVES[sign.move]?.throws;
    const { clock } = this.d;
    const sim = this.d.o.game.sim();
    if (!throws || !this.bones) return;
    const { signs, casts } = this.run;
    const order = [...signs.values()]
      .filter((other) => other.bossId === sign.bossId && other.move === sign.move && other.hitAt === sign.hitAt)
      .map((other) => other.id)
      .sort((a, b) => a - b)
      .indexOf(sign.id);
    const lands = (): number => clock.due(sign.hitAt);
    const leaves = lands() - leadMs(throws, order);
    this.bones.throw({
      id: sign.id,
      by: sign.bossId,
      x: sign.x,
      y: sign.y,
      size: throws.size,
      leaves,
      lands,
      holds: () => {
        const held = signs.get(sign.id);
        return !!held && !held.cancelled;
      },
    });
    const timing =
      order || casts.get(sign.bossId)?.endsAt === sign.hitAt
        ? null
        : bossTiming(modelOf(sim?.entity(sign.bossId)?.templateId ?? 0));
    if (timing)
      this.poses.push({
        at: leaves - timing.hit / THROW_RATE,
        run: () => {
          const boss = this.d.o.game.sim()?.entity(sign.bossId);
          if (boss && !boss.dead && (boss.anim === "idle" || boss.anim === "skill"))
            this.d.o.game.sim()?.perform?.(sign.bossId, timing.seq, timing.length / THROW_RATE, THROW_RATE, true);
        },
      });
  }

  climb(ids: number[], endsAt: number, x: number, y: number): void {
    const end = this.d.clock.local(endsAt);
    const now = performance.now();
    const ms = Math.max(400, end - now);
    this.sound(SOUND.slam, x, y, 1, NEAR_SOUND * 1.5);
    for (const [i, id] of ids.entries())
      this.poses.push({
        at: now + 30 + i * 70,
        run: () => {
          const sim = this.d.o.game.sim();
          const clip = RISE_MS[modelOf(sim?.entity(id)?.templateId ?? 0)] ?? 2e3;
          sim?.perform?.(id, 50, ms, clip / ms, true);
          this.scene?.on(FX.dust, id, 0, 1.2);
        },
      });
  }

  struck = (sign: Sign): void => {
    const blow = BOSS_MOVES[sign.move]?.blow;
    if (blow) {
      for (const fx of blow.fx) this.scene?.at(fx, sign.x, sign.y, blow.scale);
      this.sound(blow.sound, sign.x, sign.y);
    }
  };

  frame(now: number, me: Point): void {
    const { run, scene, d } = this;
    const dt = Math.min(0.1, (now - this.last) / 1e3);
    const sim = d.o.game.sim();
    this.last = now;
    if (this.arrived) {
      this.arrived = false;
      if (this.music) d.o.game.audio?.music(this.music);
    }
    for (let i = this.poses.length - 1; i >= 0; i--)
      if (now >= this.poses[i]!.at) {
        const [pose] = this.poses.splice(i, 1);
        if (now - pose!.at < 400) pose!.run();
      }
    for (const sign of run.signs.values())
      if (sign.follows) {
        const entity = sim?.entity(sign.follows);
        if (entity) {
          sign.x = entity.pos.x;
          sign.y = entity.pos.y;
        }
      }
    run.tidy(now, this.struck);
    if (this.visible) this.acts.frame();
    if (this.changed) {
      this.changed = false;
      if (run.inside) {
        scene?.gates(
          [...run.gates.values()].filter((gate) => !this.says((extra) => extra.draws?.(gate.id))),
          now,
        );
        scene?.things([...run.things.values()].filter((thing) => !this.owned(thing)));
      }
      scene?.marks(run.marks.values(), new Set([...this.looks].filter(([, look]) => look.light).map(([id]) => id)));
      if ([...this.looks.values()].some((look) => look.light)) this.load();
    }
    cryptGloom.warned = cryptGloom.lightsOut = false;
    for (const sign of run.signs.values())
      if (sign.kind === "light") {
        if (now < d.clock.due(sign.hitAt)) cryptGloom.warned = true;
        else cryptGloom.lightsOut = true;
      }
    this.signs?.frame(run.signs, now);
    this.bones?.frame(now, (bone, held) => {
      if (!held) scene?.at(FX.bones, bone.x, bone.y, bone.size * 0.45);
    });
    scene?.frame(dt, now);
    if (this.visible) this.view.frame(now, me, run.advice(me, now));
    for (const extra of this.extras) extra.frame(now, me);
  }

  sign(me: Point): Nearest | null {
    return !this.run.inside &&
      this.d.hello?.entrance.map === 40002 &&
      this.d.o.mapId() === 40002 &&
      Math.hypot(me.x - PORTAL_SPOT.x, me.y - PORTAL_SPOT.y) < PORTAL_REACH
      ? { far: 0, thing: null, at: PORTAL_SPOT }
      : null;
  }

  owned(thing: Thing): boolean {
    return this.says((extra) => extra.owns?.(thing.kind));
  }

  nearest(me: Point): Nearest | null {
    if (!this.run.inside) {
      const entrance = this.d.hello?.entrance;
      if (!entrance || this.d.o.mapId() !== entrance.map) return null;
      if (entrance.map === 40002)
        return inPortalArea(me, true)
          ? { far: Math.hypot(me.x - PORTAL_SPOT.x, me.y - PORTAL_SPOT.y), thing: null, at: PORTAL_SPOT }
          : null;
      const far = Math.hypot(me.x - entrance.x, me.y - entrance.y);
      return far <= entrance.radius ? { far, thing: null, at: entrance } : null;
    }
    let best: Nearest | null = null;
    for (const extra of this.extras) {
      const near = extra.nearest?.(me);
      if (near && (!best || near.far < best.far))
        best = {
          far: near.far,
          at: near.at,
          text: near.text,
          thing: null,
          use: () => {
            near.use();
          },
        };
    }
    for (const thing of this.run.things.values()) {
      const far = Math.hypot(me.x - thing.x, me.y - thing.y);
      if (
        !thing.usable ||
        thing.kind === "campfire" ||
        far > thing.radius ||
        (best && best.far <= far) ||
        this.owned(thing) ||
        (thing.kind === "pyre" && this.run.flameOf(this.me))
      )
        continue;
      best = { far, thing, at: thing };
    }
    const { cards } = this.view;
    const held: CardChest | null = best ? null : cards.held;
    return held
      ? {
          far: CARD_FAR,
          thing: null,
          at: held.at,
          text: held.text,
          use: () => {
            cards.open();
          },
        }
      : best;
  }

  gold(me: Point): ((p: Point) => boolean) | null {
    const thing = this.nearest(me)?.thing;
    return thing?.kind === "pyre" ? (p) => pyreReach(me, p, thing) : null;
  }

  use(me: Point): void {
    const near = this.nearest(me);
    if (!near) return;
    if (near.use) near.use();
    else if (near.thing) {
      if (near.thing.kind === "exit") this.view.askLeave();
      else this.d.send({ op: "use", id: near.thing.id });
    } else this.view.openEntrance();
  }

  project(x: number, y: number, up: number): { x: number; y: number } | null {
    const scene = this.d.o.game.scene;
    const { clientWidth: width, clientHeight: height } = this.d.el;
    if (!scene) return null;
    scene.toScene({ x, y, z: scene.groundHeight(x, y) + up }, this.point).project(scene.camera);
    const { x: px, y: py, z: pz } = this.point;
    return pz > 1 || Math.abs(px) > 1.05 || Math.abs(py) > 1.05 ? null : { x: ((px + 1) / 2) * width, y: ((1 - py) / 2) * height };
  }

  marks(mapId: number): MapMark[] {
    const marks: MapMark[] = [];
    for (const thing of this.run.things.values())
      if (thing.usable && thing.kind !== "secret" && !this.owned(thing))
        marks.push({ mapId, x: thing.x / UNIT, y: thing.y / UNIT, kind: "portal", label: cryptLabel("object", thing.kind) });
    return marks;
  }

  get healer(): boolean {
    return this.myClass === HEALER_CLASS;
  }

  look(id: number): DungeonLook | undefined {
    return this.looks.get(id);
  }

  dispose(): void {
    cryptGloom.warned = cryptGloom.lightsOut = false;
    for (const extra of this.extras) extra.dispose();
    this.scene?.dispose();
    this.signs?.dispose();
    this.bones?.dispose();
    this.view.dispose();
    if (this.music) this.d.o.game.audio?.music(this.d.o.mapId());
  }
}

