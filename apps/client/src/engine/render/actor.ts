import { Box3, Group, Mesh, MeshLambertMaterial, Quaternion, Vector3 } from "three";
import type { AnimationClip, Object3D } from "three";
import { facingToYaw, serverToScene } from "../../game/coords.js";
import { GM_TAG, isStaff } from "../../ui/staff-list.js";
import { markOf } from "../../ui/invite-marks.js";
import { rideState } from "../../game/rides.js";
import { dressSeam } from "../../app/seam.js";
import { Animator } from "./animator.js";
import type { AnimRequest } from "./animator.js";
import { Feet } from "./feet.js";
import { MEDAL_MARK } from "./label-atlas.js";
import type { LabelPart } from "./sprites.js";
import type { Rgb, Terrain, Vec3 } from "../types.js";

const FLASH_BRIGHT = 0.7;
const FLASH_GLOW = 0.03;
const SIT_DROP = 0.54;
const SIT_LEAN = 0.5;
const MAX_SLOPE = 0.7;
const SLOPE_STEP = 12;
const FALLEN_STEP = 30;
const UP = new Vector3(0, 1, 0);
const tilt = new Vector3();
const tiltTo = new Quaternion();
const tiltPart = new Quaternion();
const HAND_BONES = [`Bip01 R fixed`, `Bip01 R Hand`];

export const LABEL_LIFT = 0.2;

export const NAME_COLORS: Record<"self" | "player" | "npc" | "monster" | "staff", Rgb> = {
  self: { r: 1, g: 0.93, b: 0.66 },
  player: { r: 1, g: 1, b: 1 },
  npc: { r: 0.62, g: 0.95, b: 0.6 },
  monster: { r: 1, g: 0.82, b: 0.72 },
  staff: { r: 1, g: 0.66, b: 0.18 },
};

export function roleBadges(name: string): LabelPart[] {
  const { step } = markOf(name);
  const parts: LabelPart[] = isStaff(name) ? [[GM_TAG, NAME_COLORS.staff]] : [];
  if (step > 0) parts.push([MEDAL_MARK + step, NAME_COLORS.player]);
  return parts;
}

export interface PlayerLook {
  classId: number;
  sex: number;
  face: number;
  hairStyle: number;
  hairColor: number;
  eye: number;
  bodySize: number;
  equip: number[];
  weaponSet: number;
  costume?: unknown;
}

export interface FigureLook {
  classId: number;
  sex: 1 | 2;
  face: number;
  hair: number;
  colours: { hair: number; eyes: number };
  bodySize: number;
  equip: number[];
  weaponSet: number;
  costume?: unknown;
}

export const toFigureLook = ({ classId, sex, face, hairStyle, hairColor, eye, bodySize, equip, weaponSet, costume }: PlayerLook): FigureLook => ({
  classId,
  sex: sex === 2 ? 2 : 1,
  face,
  hair: hairStyle,
  colours: { hair: hairColor, eyes: eye },
  bodySize,
  equip: [...equip],
  weaponSet,
  ...(costume ? { costume } : {}),
});

const SHEATHE_SEQ = 1111;
const SHEATHE_MS = 120000;

const boneName = (name: string): string => name.replace(/\s/g, `_`).replace(/[[\].:/]/g, ``);

const radii = new Map<string, number>();

export interface RideHooks {
  left(actor: Actor, gone: boolean): void;
  place(actor: Actor, dt: number, terrain: Terrain | null | undefined, nowMs: number): void;
  before(actor: Actor): AnimRequest | undefined;
  after(actor: Actor, dt: number): void;
  shadows(decals: unknown, alpha: number, ground: (x: number, y: number) => number): void;
  shadow(actor: Actor, decals: unknown, alpha: number, ground: (x: number, y: number) => number): boolean;
}

export const rideNow = (): RideHooks | null => rideState.now as unknown as RideHooks | null;

export const VEIL_SOLID = 0.5;

export interface EntityView extends AnimRequest {
  id: number;
  kind: "player" | "npc" | "monster";
  pos: Vec3;
  prevPos: Vec3;
  facing: number;
  isSelf?: boolean;
  templateId?: number;
  name?: string;
  look?: PlayerLook | null;
  sex?: number;
  hp: number;
  maxHp: number;
  dead?: boolean;
  hidden?: boolean;
  sitting?: boolean;
  form?: number;
  land?: number;
  jumpStartMs?: number;
  protected?: boolean;
  [key: string]: unknown;
}

export interface ActorAsset {
  scene: Object3D;
  clips: Map<number, AnimationClip>;
  heightUnits: number;
  release(): void;
}

export interface PlayerFigure extends ActorAsset {
  wear(look: FigureLook): Promise<unknown>;
  throwWeapon(): unknown;
  setBare(bare: boolean): void;
  setSheathed(sheathed: boolean): void;
}

export type PointKind = "hand" | "head" | "feet" | "center" | string;

export class Actor {
  scale: number;
  tableHeight: number;
  role: string | null;
  group = new Group();
  pos: Vec3 = { x: 0, y: 0, z: 0 };
  feet = new Feet();
  view: EntityView;
  facing: number;
  height: number;
  radius = 14;
  distance = 0;
  seen = 0;
  hurtUntil = 0;
  visible = false;
  ready = true;
  labelTop = 0;
  low = 0;
  lift = 0;
  rise = 0;
  hop = 0;
  roleShown = 0;
  nameShown = 1;
  titleShown = 0;
  asset: ActorAsset | null = null;
  player: PlayerFigure | null = null;
  look: PlayerLook | null = null;
  animator: Animator | null = null;
  posed = false;
  gone = false;
  there = 1;
  veil = 0;

  get solid(): number {
    return this.there * (1 - (1 - VEIL_SOLID) * this.veil);
  }

  hand: Object3D | null = null;
  flashing: { mesh: Mesh; shared: MeshLambertMaterial; own: MeshLambertMaterial }[] = [];
  bones = new Map<string, Object3D | null>();
  form = 0;
  apart = 0;
  fallen = 0;

  constructor(view: EntityView, scale: number, tableHeight: number, role: string | null) {
    this.scale = scale;
    this.tableHeight = tableHeight;
    this.role = role;
    this.view = view;
    this.facing = view.facing;
    this.height = tableHeight || 45;
    this.group.scale.setScalar(scale);
    this.group.name = `actor ${view.id}`;
  }

  load(asset: ActorAsset, key: string): void {
    this.asset = asset;
    const scene = asset.scene;
    if (!radii.has(key)) {
      const size = new Box3().setFromObject(scene).getSize(new Vector3());
      radii.set(key, (Math.min(size.x, size.z) * 25) / 2);
    }
    this.group.add(scene);
    this.height = asset.heightUnits > 0 ? asset.heightUnits * this.scale : this.tableHeight || 45;
    this.radius = Math.min(80, Math.max(12, radii.get(key)! * this.scale));
    dressSeam.patch?.dress(scene);
    scene.traverse((child) => {
      child.frustumCulled = false;
    });
    this.animator = new Animator(scene, asset.clips);
    this.hand = HAND_BONES.map((name) => this.bone(name)).find((bone) => bone !== null) ?? null;
  }

  unload(scale: number, tableHeight: number): void {
    rideNow()?.left(this, false);
    this.flash(0);
    this.animator?.dispose();
    if (this.asset) this.group.remove(this.asset.scene);
    this.asset?.release();
    this.asset = this.animator = this.player = this.look = this.hand = null;
    this.bones.clear();
    [this.posed, this.bare, this.scale, this.tableHeight] = [false, false, scale, tableHeight];
    this.group.scale.setScalar(scale);
  }

  dressed(player: PlayerFigure, look: PlayerLook): void {
    this.player = player;
    this.look = look;
  }

  dress(): void {
    const { look } = this.view;
    if (this.player && look && look !== this.look) {
      this.look = look;
      this.player.wear(toFigureLook(look)).catch((error) => console.warn(`no new look`, error));
    }
  }

  throwWeapon(): unknown {
    return this.visible ? (this.player?.throwWeapon() ?? null) : null;
  }

  bare = false;

  empty(): void {
    const bare = this.view.anim === `emote` && !!this.asset?.clips.has(this.view.animSeq);
    if (bare !== this.bare) {
      this.bare = bare;
      this.player?.setBare(bare);
    }
  }

  away: PlayerFigure | null = null;

  putAway(nowMs: number): void {
    const { anim, animSeq, animStartMs } = this.view;
    const sheathe = this.lift > 0 || (anim === `idle` && (animSeq >= SHEATHE_SEQ || nowMs - animStartMs >= SHEATHE_MS));
    if (this.player && sheathe !== (this.away === this.player)) {
      this.away = sheathe ? this.player : null;
      this.player.setSheathed(sheathe);
    }
  }

  get walks(): number {
    return this.feet.walks;
  }

  get top(): number {
    return this.height * (1 - SIT_DROP * this.low * this.low * (3 - 2 * this.low)) + this.rise + this.hop;
  }

  lean<P extends { x: number; z: number }>(p: P): P {
    if (this.low === 0) return p;
    const d = SIT_LEAN * this.low;
    const yaw = facingToYaw(this.facing);
    p.x -= Math.sin(yaw) * d;
    p.z -= Math.cos(yaw) * d;
    return p;
  }

  turn(terrain: Terrain | null | undefined): void {
    const { rotation, quaternion } = this.group;
    rotation.set(0, facingToYaw(this.facing), 0);
    const amount = Math.max(this.low, this.fallen);
    if (amount === 0 || !terrain) return;
    const { x, y } = this.pos;
    const step = this.fallen ? FALLEN_STEP : SLOPE_STEP;
    const sx = (terrain.heightAt(x + step, y) - terrain.heightAt(x - step, y)) / (2 * step);
    const sy = (terrain.heightAt(x, y + step) - terrain.heightAt(x, y - step)) / (2 * step);
    if (Math.hypot(sx, sy) > MAX_SLOPE) return;
    tiltTo.setFromUnitVectors(UP, tilt.set(-sx, 1, sy).normalize());
    quaternion.premultiply(tiltPart.identity().slerp(tiltTo, amount));
  }

  bone(name: string): Object3D | null {
    if (!this.asset) return null;
    let bone = this.bones.get(name);
    if (bone === undefined) {
      bone = this.asset.scene.getObjectByName(boneName(name)) ?? this.asset.scene.getObjectByName(name) ?? null;
      this.bones.set(name, bone);
    }
    return bone;
  }

  point(kind: PointKind, out: Vector3): void {
    if (kind === `hand` && this.hand && this.visible) {
      this.hand.updateWorldMatrix(true, false);
      out.setFromMatrixPosition(this.hand.matrixWorld);
    } else {
      serverToScene(this.pos, out);
      out.y += ((kind === `feet` ? 0 : kind === `head` ? 1 : kind === `center` ? 0.5 : 0.6) * this.top) / 25;
      if (kind === `head`) this.lean(out);
    }
  }

  flash(amount: number): void {
    if (!this.asset) return;
    if (amount <= 0) {
      for (const { mesh, shared, own } of this.flashing) {
        mesh.material = shared;
        own.dispose();
      }
      this.flashing.length = 0;
      return;
    }
    if (this.flashing.length === 0) {
      this.asset.scene.traverse((child) => {
        if (!(child instanceof Mesh) || !(child.material instanceof MeshLambertMaterial)) return;
        const shared = child.material;
        const own = shared.clone();
        child.material = own;
        this.flashing.push({ mesh: child, shared, own });
        dressSeam.patch?.dress(child);
      });
    }
    const t = Math.min(1, amount);
    for (const { shared, own } of this.flashing) {
      own.color.copy(shared.color).multiplyScalar(1 + t * FLASH_BRIGHT);
      own.emissive.setScalar(t * FLASH_GLOW);
    }
  }

  dispose(): void {
    rideNow()?.left(this, true);
    this.flash(0);
    this.gone = true;
    this.group.removeFromParent();
    this.animator?.dispose();
    this.asset?.release();
    this.asset = this.animator = this.player = null;
  }
}
