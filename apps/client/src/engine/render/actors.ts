import { Group, Sphere, Vector3 } from "three";
import type { Camera, Frustum } from "three";
import { jumpHeight, lerpPosition, serverToScene, turnToward } from "../../game/coords.js";
import { markOf } from "../../ui/invite-marks.js";
import { bodySwapBlend, Remains } from "../../game/bodies.js";
import { nameTitle } from "../../ui/name-title.js";
import { rayAxisDistance, rayCapsule } from "../../game/pickmath.js";
import { groundAt } from "./feet.js";
import { Actor, LABEL_LIFT, NAME_COLORS, rideNow, roleBadges, toFigureLook } from "./actor.js";
import type { ActorAsset, EntityView, PlayerFigure, PointKind } from "./actor.js";
import { fitLabels, fitTitles } from "./label-layout.js";
import type { ShaderWarmer } from "./shader-warmer.js";
import type { Decals } from "./decals.js";
import type { Sprites, LabelPart } from "./sprites.js";
import type { Rgb, Terrain, Vec3 } from "../types.js";

const TURN_SPEED = 4 * Math.PI;
const HURT_MS = 6000;
const SIT_TIME = 1;
const SIT_SINK = 11;
const ROLE_COLOR: Rgb = { r: 1, g: 0.8, b: 0.42 };
const ROLE_SIZE = 15;
const ROLE_SIZE_TARGET = 17;
const LABEL_FADE = 0.25;
const TITLE_RANGE = 0.5;
const NAME_SIZE = 18;
const NAME_SIZE_TARGET = 21;
const GLOW_COLOR: Rgb = { r: 1, g: 0.74, b: 0.25 };
const BIG_MONSTER = 30000;
const RING_COLORS: Record<"monster" | "npc" | "player", Rgb> = {
  monster: { r: 1, g: 0.27, b: 0.1 },
  npc: { r: 1, g: 1, b: 1 },
  player: { r: 0.4, g: 0.75, b: 1 },
};
const BAR_BACK: Rgb = { r: 0.09, g: 0.05, b: 0.03 };
const BAR_FRAME: Rgb = { r: 0.78, g: 0.62, b: 0.34 };
const BAR_FOE: Rgb = { r: 0.93, g: 0.2, b: 0.12 };
const BAR_FRIEND: Rgb = { r: 0.35, g: 0.82, b: 0.25 };
const BAR_SHINE: Rgb = { r: 1, g: 1, b: 1 };

const FADE_TIME = 0.3;
const FEET_RANGE = 1500;

export interface SceneTerrain extends Terrain {
  walkable(x: number, y: number): boolean;
  sight?(focus: Vec3, ray?: unknown): SceneTerrain;
  of?(land: number): SceneTerrain;
  shows?(focus: Vec3, land: number, pos: Vec3, eye: Vec3): boolean;
  sizeX: number;
  sizeY: number;
}

export const viewOf = (terrain: SceneTerrain | null | undefined, view: EntityView): SceneTerrain | null | undefined =>
  view.isSelf ? terrain : (terrain?.of?.(view.land ?? 0) ?? terrain);

const animClock = (simMs: number, alpha: number): number => simMs - 20 + alpha * 20;

export const isMoving = ({ prevPos, pos }: { prevPos: Vec3; pos: Vec3 }): boolean => Math.abs(pos.x - prevPos.x) + Math.abs(pos.y - prevPos.y) > 0.16;

const titleOf = (id: number, name: string | undefined): { text: string; tint: Rgb } | null => nameTitle(id, name as string);

export interface SimLike {
  timeMs: number;
  self?: { id: number; targetId?: number | null } | null;
  duelOpponent?: number | null;
  entities(): Iterable<EntityView>;
  entity(id: number): EntityView | undefined;
}

export interface TierLike {
  far: number;
  actorRange: number;
  labelRange: number;
  animated: number;
  roles: number;
  [key: string]: unknown;
}

export interface FrameInfo {
  sim: SimLike;
  alpha: number;
  nowMs: number;
  dt: number;
  terrain: SceneTerrain | null;
  focus: Vec3;
  tier: TierLike;
  fogNear: number;
  fogFar: number;
  targetId: number | null;
  shadows?: boolean;
  still: boolean;
  eye?: Vec3;
}

export interface GameDataLike {
  monster(id: number | undefined): { scale?: number; height?: number; modelId?: number; strong?: boolean } | undefined;
  npc(id: number | undefined): { role?: string; height?: number; modelId?: number } | undefined;
}

export interface ActorAssets {
  actor(o: { kind: string; modelId: number; sex?: number }): Promise<ActorAsset>;
}

export interface PlayersLike {
  actor(look: ReturnType<typeof toFigureLook>, o: { own?: boolean }): Promise<PlayerFigure>;
}

export interface Hit {
  id: number;
  distance: number;
  radius: number;
}

export class Actors {
  assets: ActorAssets;
  data: GameDataLike;
  players: PlayersLike | null;
  root = new Group();
  actors = new Map<number, Actor>();
  list: Actor[] = [];
  leaving = new Map<number, Actor>();
  frame = 0;
  drawn = 0;
  sphere = new Sphere();
  at = new Vector3();
  remains: Remains;
  ahead: ShaderWarmer | null = null;

  constructor(assets: ActorAssets, data: GameDataLike, players: PlayersLike | null) {
    this.assets = assets;
    this.data = data;
    this.players = players;
    this.root.name = `actors`;
    this.remains = new Remains(assets as never, (id: number) => data.monster(id) as never);
  }

  drawnPosition(view: EntityView, alpha: number, out: Vec3, simMs = 0, terrain: SceneTerrain | null = null): Vec3 {
    lerpPosition(view.prevPos, view.pos, alpha, out);
    const actor = this.actors.get(view.id);
    actor?.feet.place(out, isMoving(view), animClock(simMs, alpha), terrain);
    out.z += 1.3 * (actor?.rise ?? 0) - SIT_SINK * (actor?.low ?? 0);
    return out;
  }

  update(f: FrameInfo): void {
    this.frame++;
    this.list.length = 0;
    const fade = f.still ? 1 : f.dt / FADE_TIME;
    const turnStep = TURN_SPEED * f.dt;
    const now = animClock(f.sim.timeMs, f.alpha);
    for (const view of f.sim.entities()) {
      let actor = this.actors.get(view.id);
      actor ||= this.back(view.id) ?? this.create(view);
      actor.view = view;
      if (view.kind === `player`) {
        if (actor.asset) actor.there = Math.min(1, actor.there + fade);
        actor.veil = Math.min(1, Math.max(0, actor.veil + (view.hidden ? fade : -fade)));
      }
      if ((view.form ?? 0) !== actor.form || this.remains.of(view as never) !== actor.apart) this.transform(actor, view);
      actor.dress();
      actor.seen = this.frame;
      lerpPosition(view.prevPos, view.pos, f.alpha, actor.pos);
      const land = viewOf(f.terrain, view);
      if (view.isSelf || actor.distance < FEET_RANGE) actor.feet.place(actor.pos, isMoving(view), now, land);
      else actor.feet.rest();
      if (!view.dead) actor.facing = turnToward(actor.facing, view.facing, turnStep);
      serverToScene(actor.pos, actor.group.position);
      actor.group.position.y += jumpHeight(now - (view.jumpStartMs ?? -Infinity)) / 25;
      actor.low = Math.min(1, Math.max(0, actor.low + (view.sitting ? f.dt : -f.dt * (view.anim === `sit` ? 1 : 3)) / SIT_TIME));
      actor.fallen = actor.apart && actor.asset ? bodySwapBlend(view as never, now) : 0;
      actor.turn(land);
      rideNow()?.place(actor, f.dt, land, now);
      actor.distance = Math.hypot(actor.pos.x - f.focus.x, actor.pos.y - f.focus.y);
      this.list.push(actor);
    }
    for (const [id, actor] of this.actors) {
      if (actor.seen !== this.frame) {
        this.actors.delete(id);
        if (actor.view.kind === `player` && !actor.view.isSelf && actor.visible && !f.still) this.leaving.set(id, actor);
        else actor.dispose();
      }
    }
    for (const [id, actor] of this.leaving) {
      actor.there -= fade;
      if (!(actor.there > 0)) {
        actor.dispose();
        this.leaving.delete(id);
      }
    }
    this.list.sort((a, b) => a.distance - b.distance);
  }

  back(id: number): Actor | undefined {
    const actor = this.leaving.get(id);
    if (actor) {
      this.leaving.delete(id);
      this.actors.set(id, actor);
    }
    return actor;
  }

  forget(): void {
    for (const actor of this.leaving.values()) actor.dispose();
    this.leaving.clear();
    this.remains.forget();
  }

  animate(f: FrameInfo, frustum: Frustum, limit: number): void {
    const now = animClock(f.sim.timeMs, f.alpha);
    let animated = 0;
    this.drawn = 0;
    for (const actor of this.list) {
      const reach = (Math.max(actor.height, actor.radius * 2) * 0.75) / 25 + (actor.lift > 0 ? 1.2 : 0);
      this.sphere.center.copy(actor.group.position).y += actor.height / 2 / 25;
      this.sphere.radius = reach;
      actor.visible =
        actor.asset !== null &&
        actor.ready &&
        (!!actor.view.isSelf || actor.view.id === f.targetId || (actor.distance < f.tier.actorRange && this.drawn < limit)) &&
        frustum.intersectsSphere(this.sphere) &&
        (!!actor.view.isSelf || (f.terrain?.shows?.(f.focus, actor.view.land ?? 0, actor.pos, f.eye ?? f.focus) ?? true));
      actor.group.visible = actor.visible;
      if (actor.visible) {
        this.drawn++;
        if (animated < f.tier.animated || !actor.posed) {
          actor.animator!.update(rideNow()?.before(actor) ?? actor.view, now);
          actor.empty();
          actor.putAway(now);
          rideNow()?.after(actor, f.dt);
          actor.posed = true;
          animated++;
        }
      }
    }
  }

  rings = true;

  radius(id: number): number {
    return this.actors.get(id)?.radius ?? 0;
  }

  throwWeapon(id: number): unknown {
    return this.actors.get(id)?.throwWeapon() ?? null;
  }

  groundUnder(id: number, x: number, y: number, terrain: SceneTerrain): number {
    const actor = this.actors.get(id);
    return groundAt(actor ? viewOf(terrain, actor.view)! : terrain, x, y, actor?.walks ?? 0);
  }

  figure(id: number): Group | null {
    const actor = this.actors.get(id);
    return actor?.visible ? actor.group : null;
  }

  others(fn: (group: Group, view: EntityView, solid: number) => void): void {
    for (const actor of this.list) if (actor.visible && actor.view.kind === `player` && !actor.view.isSelf) fn(actor.group, actor.view, actor.solid);
    for (const actor of this.leaving.values()) fn(actor.group, actor.view, actor.solid);
  }

  prepare(seq: number): void {
    for (const actor of this.actors.values()) if (actor.view.isSelf) actor.asset?.clips.get(seq);
  }

  get ownSolid(): number {
    for (const actor of this.actors.values()) if (actor.view.isSelf) return actor.solid;
    return 1;
  }

  get own(): Group | null {
    for (const actor of this.actors.values()) if (actor.view.isSelf) return actor.group;
    return null;
  }

  drawDecals(decals: Decals, f: FrameInfo): void {
    let walks = 0;
    let { terrain } = f as { terrain: SceneTerrain | null | undefined };
    const ground = terrain ? (x: number, y: number) => groundAt(terrain!, x, y, walks) : () => 0;
    if (!f.shadows) rideNow()?.shadows(decals, 0.62, ground);
    for (const actor of this.list) {
      if (!actor.visible) continue;
      ({ walks } = actor);
      terrain = viewOf(f.terrain, actor.view);
      const fog = 1 - Math.min(1, Math.max(0, (actor.distance - f.fogNear) / Math.max(1, f.fogFar - f.fogNear)));
      if (!f.shadows && !rideNow()?.shadow(actor, decals, 0.62 * fog, ground))
        decals.shadow(actor.pos.x, actor.pos.y, actor.pos.z, actor.radius * 1.35, 0.62 * fog, ground);
      if (actor.view.kind === `player` && markOf(actor.view.name!).glow)
        decals.glow(actor.pos.x, actor.pos.y, actor.pos.z, actor.radius * 3, (0.6 + 0.1 * Math.sin(f.nowMs / 700)) * fog, GLOW_COLOR, ground);
      if (actor.view.id === f.targetId && this.rings)
        decals.ring(
          actor.pos.x,
          actor.pos.y,
          actor.pos.z,
          Math.min((actor.view.templateId ?? 0) >= BIG_MONSTER ? 46 : Infinity, actor.radius * 1.25 + 5),
          (f.nowMs / 2600) % (2 * Math.PI),
          RING_COLORS[actor.view.id === f.sim.duelOpponent ? `monster` : actor.view.kind],
          ground,
        );
    }
  }

  described: Actor[] = [];
  plain: Actor[] = [];

  chooseRoles(sprites: Sprites, f: FrameInfo, camera: Camera): void {
    const { roles, labelRange } = f.tier;
    const described = this.described;
    const { plain } = this;
    const { x: w, y: h } = sprites.viewSize;
    described.length = plain.length = 0;
    for (const actor of this.list) {
      const target = actor.view.id === f.targetId;
      if (actor.role) {
        if (!actor.visible || roles === 0 || (!target && actor.distance >= labelRange * roles)) actor.roleShown = 0;
        else if (target) described.unshift(actor);
        else described.push(actor);
      } else if (actor.view.kind === `npc` && actor.visible && !target && actor.distance < labelRange) plain.push(actor);
      else actor.nameShown = 1;
    }
    const ease = (v: number, on: boolean) => Math.min(1, Math.max(0, v + (on ? 1 : -1) * (f.dt / LABEL_FADE)));
    const count = described.length;
    if (!count) {
      for (const actor of plain) actor.nameShown = ease(actor.nameShown, true);
      return;
    }
    described.push(...plain);
    const fits = fitLabels(
      described.map((a) => {
        a.lean(this.at.copy(a.group.position)).y += a.top / 25 + LABEL_LIFT;
        this.at.project(camera);
        return {
          x: (this.at.x * w) / 2,
          y: (this.at.y * h) / 2,
          w: Math.max(a.role ? sprites.labelWidth(a.role, ROLE_SIZE) : 0, sprites.labelWidth(a.view.name!, 18)),
          h: (a.role ? ROLE_SIZE : 0) + 18,
          shown: (a.role ? a.roleShown : a.nameShown) > 0,
        };
      }),
    );
    described.forEach((a, i) => {
      if (i < count) a.roleShown = ease(a.roleShown, fits[i]!);
      else a.nameShown = ease(a.nameShown, fits[i]!);
    });
  }

  named: Actor[] = [];

  chooseTitles(sprites: Sprites, f: FrameInfo, camera: Camera): void {
    const { named } = this;
    const { x: w, y: h } = sprites.viewSize;
    const near = f.tier.labelRange * TITLE_RANGE;
    named.length = 0;
    let any = false;
    for (const actor of this.list) {
      if (actor.view.kind !== `player` || !actor.visible || !actor.view.name || (actor.view.id !== f.targetId && actor.distance >= f.tier.labelRange)) actor.titleShown = 0;
      else {
        if (actor.view.id === f.targetId) named.unshift(actor);
        else named.push(actor);
        any ||= actor.titleShown > 0 || titleOf(actor.view.id, actor.view.name) !== null;
      }
    }
    if (!any) return;
    const fits = fitTitles(
      named.map((a) => {
        const target = a.view.id === f.targetId;
        const size = target ? NAME_SIZE_TARGET : NAME_SIZE;
        const title = target || a.distance < near ? titleOf(a.view.id, a.view.name) : null;
        a.lean(this.at.copy(a.group.position)).y += a.top / 25 + LABEL_LIFT;
        this.at.project(camera);
        return {
          x: (this.at.x * w) / 2,
          y: (this.at.y * h) / 2,
          w: sprites.labelWidth(a.view.name!, size) + roleBadges(a.view.name!).reduce((sum, [text]) => sum + sprites.labelWidth(text, size), 0),
          h: size,
          title: title ? sprites.labelWidth(title.text, size) : 0,
          must: target,
          shown: a.titleShown > 0,
        };
      }),
    );
    named.forEach((a, i) => {
      a.titleShown = Math.min(1, Math.max(0, a.titleShown + (fits[i] ? 1 : -1) * (f.dt / LABEL_FADE)));
    });
  }

  labelTop(id: number): number {
    return this.actors.get(id)?.labelTop ?? 0;
  }

  drawLabels(sprites: Sprites, f: FrameInfo, camera: Camera): void {
    this.chooseRoles(sprites, f, camera);
    this.chooseTitles(sprites, f, camera);
    const { labelRange, roles } = f.tier;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const actor = this.list[i]!;
      const view = actor.view;
      const within = (range: number) => Math.min(1, Math.max(0, (range - actor.distance) / (range * 0.2)));
      actor.labelTop = 0;
      if (!actor.visible && actor.asset) continue;
      const target = view.id === f.targetId;
      const hurt = actor.hurtUntil > f.nowMs;
      const alpha = target ? 1 : Math.max(within(labelRange), actor.roleShown && actor.roleShown * within(labelRange * roles));
      if (alpha <= 0) continue;
      actor.lean(this.at.copy(actor.group.position)).y += actor.top / 25 + LABEL_LIFT;
      let y = 2;
      if ((target || hurt) && !view.dead && view.maxHp > 0 && view.kind !== `npc`) {
        const bw = target ? 64 : 48;
        const bh = target ? 6 : 5;
        const share = Math.min(1, Math.max(0, view.hp / view.maxHp));
        const fill = Math.max(+(share > 0), share * bw);
        sprites.box(this.at, target, -bw / 2 - 2, y - 2, bw + 4, bh + 4, BAR_FRAME, alpha * 0.9);
        sprites.box(this.at, target, -bw / 2 - 1, y - 1, bw + 2, bh + 2, BAR_BACK, alpha);
        sprites.box(this.at, target, -bw / 2, y, fill, bh, view.kind === `monster` ? BAR_FOE : BAR_FRIEND, alpha);
        sprites.box(this.at, target, -bw / 2, y + bh * 0.55, fill, bh * 0.3, BAR_SHINE, alpha * 0.28);
        y += bh + 4;
      }
      if (actor.role && actor.roleShown > 0) {
        const size = target ? ROLE_SIZE_TARGET : ROLE_SIZE;
        sprites.label(this.at, target, actor.role, y, size, ROLE_COLOR, alpha * actor.roleShown);
        y += size * actor.roleShown;
      }
      const strong = view.kind === `monster` && this.data.monster(view.templateId)?.strong === true;
      if (view.name && (view.kind !== `monster` || target || hurt || strong)) {
        const size = target ? NAME_SIZE_TARGET : NAME_SIZE;
        const parts: LabelPart[] = view.kind === `player` ? roleBadges(view.name) : [];
        const title = actor.titleShown > 0 ? titleOf(view.id, view.name) : null;
        if (title) parts.unshift([title.text, title.tint, actor.titleShown]);
        sprites.label(this.at, target, view.name, y, size, view.isSelf ? NAME_COLORS.self : strong ? ROLE_COLOR : NAME_COLORS[view.kind], alpha * actor.nameShown, parts);
        y += size;
      }
      actor.labelTop = y;
    }
  }

  hurt(id: number, nowMs: number): void {
    const actor = this.actors.get(id);
    if (actor) actor.hurtUntil = nowMs + HURT_MS;
  }

  point(id: number, kind: PointKind, out: Vector3): boolean {
    const actor = this.actors.get(id);
    if (!actor) return false;
    actor.point(kind, out);
    return true;
  }

  flash(id: number, amount: number): void {
    this.actors.get(id)?.flash(amount);
  }

  bone(id: number, name: string) {
    return this.actors.get(id)?.bone(name) ?? null;
  }

  pick(ray: { origin: Vec3; dir: Vec3 }, spread: number): Hit | null {
    let best: Hit | null = null;
    let bestMiss = Infinity;
    for (const actor of this.list) {
      const dead = actor.view.dead;
      if (actor.view.isSelf || (dead && actor.view.kind !== `player`) || !actor.visible) continue;
      const far = Math.hypot(actor.pos.x - ray.origin.x, actor.pos.y - ray.origin.y, actor.pos.z - ray.origin.z);
      const radius = dead ? actor.height * 0.4 : actor.radius * (actor.lift > 0 ? 1.6 : 0.8);
      const tall = dead ? 0 : actor.top;
      const loose = spread * far;
      let hitRadius = radius;
      let miss = 0;
      let distance = rayCapsule(ray as never, actor.pos, radius, Math.max(tall, radius * 2));
      if (distance === null && loose > radius) {
        const height = Math.max(tall, loose * 2);
        hitRadius = loose;
        miss = Math.max(1e-9, (rayAxisDistance(ray as never, actor.pos, tall) - radius) / far);
        distance = rayCapsule(ray as never, { x: actor.pos.x, y: actor.pos.y, z: actor.pos.z - (height - tall) / 2 }, loose, height);
      }
      if (distance !== null && (miss < bestMiss || (miss === bestMiss && distance < best!.distance))) {
        bestMiss = miss;
        best = { id: actor.view.id, distance, radius: hitRadius };
      }
    }
    return best;
  }

  transform(actor: Actor, view: EntityView): void {
    const form = (actor.form = view.form ?? 0);
    const apart = (actor.apart = this.remains.of(view as never));
    this.load(actor, view, () => !actor.gone && actor.form === form && actor.apart === apart, (scale, height) => actor.unload(scale, height));
  }

  create(view: EntityView): Actor {
    const monster = view.kind === `monster` ? this.data.monster(view.templateId) : undefined;
    const npc = view.kind === `npc` ? this.data.npc(view.templateId) : undefined;
    const actor = new Actor(view, monster?.scale || 1, (monster ?? npc)?.height ?? 0, npc?.role ? `<${npc.role}>` : null);
    if (view.sitting) actor.low = 1;
    if (view.kind === `player`) {
      actor.there = +!!view.isSelf;
      actor.veil = +!!view.hidden;
    }
    this.actors.set(view.id, actor);
    this.root.add(actor.group);
    const form = (actor.form = view.form ?? 0);
    const apart = (actor.apart = this.remains.of(view as never));
    this.load(
      actor,
      view,
      () => !actor.gone && actor.form === form && actor.apart === apart,
      form ? (scale, height) => actor.unload(scale, height) : undefined,
    );
    this.remains.expect(view as never);
    return actor;
  }

  load(actor: Actor, view: EntityView, current: () => boolean, swap?: (scale: number, height: number) => void): void {
    const formId = actor.form || (view.kind === `monster` ? view.templateId! : 0);
    const monster = formId ? this.data.monster(formId) : undefined;
    const npc = view.kind === `npc` ? this.data.npc(view.templateId) : undefined;
    const model: { kind: string; modelId: number; sex?: number } =
      view.kind === `player` && !monster
        ? { kind: `pc`, modelId: 0, sex: view.sex }
        : { kind: view.kind === `npc` ? `npc` : `monster`, modelId: actor.apart || ((monster ?? npc)?.modelId ?? 0) };
    const take = (asset: ActorAsset): boolean => {
      if (!current() || (actor.apart && actor.asset && asset.clips.size === 0)) {
        asset.release();
        return false;
      }
      swap?.(monster?.scale || 1, (monster ?? npc)?.height ?? 0);
      actor.load(asset, `${model.kind} ${model.modelId} ${model.sex ?? ``}`);
      const warming = view.isSelf || swap ? null : this.ahead?.make(asset.scene);
      actor.ready = !warming;
      warming?.then(() => {
        actor.ready = true;
      });
      return true;
    };
    const plain = () =>
      this.assets.actor(model).then(take, (error) => console.warn(`no model for ${model.kind} ${model.modelId}`, error));
    const { look } = view;
    if (!look || monster || !this.players) plain();
    else
      this.players.actor(toFigureLook(look), { own: view.isSelf }).then(
        (figure) => {
          if (take(figure)) actor.dressed(figure, look);
        },
        (error) => {
          console.warn(`no figure for a player`, error);
          if (current()) plain();
        },
      );
  }
}
