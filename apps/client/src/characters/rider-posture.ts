import { Matrix4, Quaternion, Vector3, type BufferGeometry, type Object3D, type SkinnedMesh } from "three";

export interface Seat {
  at: Vector3;
  hold: Vector3;
  pitch: number;
  roll: number;
  latePitch: number;
  lateRoll: number;
  speed: number;
  knee: number;
  foot: number;
  rump: number;
  slope: number;
  place: number;
  trunk: number;
  legs: number;
  arms: number;
  arc: number;
  sway: number;
  fore: number;
  loose: number;
}

export const createSeat = (knee: number, foot: number): Seat => ({
  at: new Vector3(),
  hold: new Vector3(),
  pitch: 0,
  roll: 0,
  latePitch: 0,
  lateRoll: 0,
  speed: 0,
  knee,
  foot,
  rump: 0,
  slope: 0,
  place: 1,
  trunk: 1,
  legs: 1,
  arms: 1,
  arc: 0,
  sway: 0,
  fore: 0,
  loose: 0,
});

const DOWN = new Vector3(0, -1, 0);
const FORWARD = new Vector3(0, 0, 1);
const BACKWARD = new Vector3(0, 0, -1);
const SIDE = new Vector3(1, 0, 0);
const AHEAD = new Vector3(0, 0, 1);
const TRUNK = ["Pelvis", "Spine", "Spine1", "Neck", "Head"];
const axisX = new Vector3();
const axisY = new Vector3();
const axisZ = new Vector3();
const cross = new Vector3();
const basisMatrix = new Matrix4();
const chain = new Matrix4();
const turnA = new Quaternion();
const turnB = new Quaternion();
const turnC = new Quaternion();
const root = new Vector3();
const elbow = new Vector3();
const end = new Vector3();
const way = new Vector3();
const bend = new Vector3();
const side = new Vector3();
const work = new Vector3();
const spare = new Vector3();

export function matrixUpTo(node: Object3D | null | undefined, top: Object3D, out: Matrix4): Matrix4 {
  out.identity();
  for (let each = node; each && each !== top; each = each.parent) {
    each.updateMatrix();
    out.premultiply(each.matrix);
  }
  return out;
}

export function turnUpTo(node: Object3D | null | undefined, top: Object3D, out: Quaternion): Quaternion {
  out.identity();
  for (let each = node; each && each !== top; each = each.parent) out.premultiply(each.quaternion);
  return out;
}

function basis(along: Vector3, toward: Vector3, out: Quaternion): Quaternion {
  axisY.copy(along).normalize();
  axisX.copy(toward).addScaledVector(axisY, -toward.dot(axisY)).normalize();
  return out.setFromRotationMatrix(basisMatrix.makeBasis(axisX, axisY, axisZ.crossVectors(axisX, axisY)));
}

interface PostureBone {
  node: Object3D;
  turned: Quaternion;
  at: Vector3;
  before: Quaternion;
}

interface Hook extends PostureBone {
  hip: number;
}

export class RiderPosture {
  scene: Object3D;
  top: Object3D;
  bones = new Map<string, PostureBone>();
  home = new Vector3();
  touched: PostureBone[] = [];
  seat = new Vector3();
  hips = new Vector3();
  held = false;
  hooks: Hook[] = [];
  mesh: SkinnedMesh | null = null;
  weapons = new Map<Object3D, [Vector3, Vector3]>();
  measured = "";
  ok: boolean;

  constructor(scene: Object3D, top: Object3D) {
    this.scene = scene;
    this.top = top;
    scene.traverse((child) => {
      const { skeleton } = child as SkinnedMesh;
      if (skeleton && !this.bones.size) {
        this.mesh = child as SkinnedMesh;
        skeleton.bones.forEach((bone, i) => {
          const entry: PostureBone = { node: bone, turned: new Quaternion(), at: new Vector3(), before: new Quaternion() };
          chain.copy(skeleton.boneInverses[i]!).invert().decompose(entry.at, entry.turned, spare);
          this.bones.set(bone.name.replace(/^Bip01_/, ""), entry);
        });
      }
    });
    scene.traverse((child) => {
      const hip = child.name.includes("SL_Sidefixed") ? 1 : child.name.includes("SR_Sidefixed") ? -1 : 0;
      if (hip || child.name.includes("B_backfixed")) this.hooks.push({ node: child, hip, turned: new Quaternion(), at: new Vector3(), before: new Quaternion() });
    });
    this.home.copy(scene.position);
    this.ok = [...TRUNK, "L_Thigh", "R_Thigh", "L_Calf", "R_Calf", "L_Foot", "R_Foot", "L_UpperArm", "R_UpperArm", "L_Forearm", "R_Forearm", "L_Hand", "R_Hand"].every((name) =>
      this.bones.has(name),
    );
  }

  release(): void {
    if (!this.held) return;
    this.held = false;
    for (const bone of this.touched) bone.node.quaternion.copy(bone.before);
    this.touched.length = 0;
    this.scene.position.copy(this.home);
  }

  apply(seat: Seat): void {
    if (!this.ok) return;
    this.release();
    this.held = true;
    const { speed, sway, fore } = seat;
    const slope = seat.slope;
    const trunk = seat.trunk;
    this.lean("Pelvis", 0.06 + 0.2 * speed + seat.pitch * 0.55 + slope * 0.35 + fore * 0.12, seat.roll * 0.7 - sway * 0.34, trunk);
    this.lean("Spine", 0.12 + 0.34 * speed + seat.latePitch * 0.2 + slope * 0.6 + fore * 0.3, seat.lateRoll * 0.3 - sway * 0.5, trunk);
    this.lean("Spine1", 0.17 + 0.42 * speed - seat.latePitch * 0.18 + slope * 0.75 + fore * 0.5, -seat.lateRoll * 0.15 - sway * 0.65, trunk);
    this.lean("Neck", 0.13 + 0.26 * speed - seat.latePitch * 0.12 + slope * 0.8 + fore * 0.3, -sway * 0.45, trunk);
    this.lean("Head", 0.03 + 0.05 * speed - seat.latePitch * 0.05 + slope * 0.8, -sway * 0.3, trunk);
    work.setFromMatrixPosition(matrixUpTo(this.bones.get("Pelvis")!.node, this.top, chain));
    this.seat.set(-sway * 0.15 - seat.loose * Math.sign(sway || 1) * 0.12, -Math.abs(sway) * 0.05 - seat.loose * 0.1, 0).add(seat.at);
    this.hips.copy(work).lerp(this.seat, seat.place).y += seat.arc;
    this.scene.position.add(work.subVectors(this.hips, work));
    const size = this.size();
    this.point("fskirt01", DOWN, way.set(0, -0.35, 1), SIDE, SIDE, trunk);
    this.point("fskirt02", DOWN, way.set(0, -0.12, 1), SIDE, SIDE, trunk);
    this.point("Tail", DOWN, way.set(0, -0.62, -1), SIDE, SIDE, trunk);
    this.point("Tail1", DOWN, way.set(0, -0.2, -1), SIDE, SIDE, trunk);
    if (trunk > 0) {
      this.measure();
      for (const hook of this.hooks) this.hang(hook, seat, trunk);
    }
    const mantle = this.bones.get("mantle01");
    if (mantle) this.lift(mantle, (0.1 + 0.3 * speed + seat.latePitch * 0.5) * trunk);
    for (const hand of [1, -1]) {
      this.leg(seat, hand, size);
      this.arm(seat, hand, size);
    }
  }

  measure(): void {
    const { mesh } = this;
    const geometry = mesh?.geometry as BufferGeometry | undefined;
    if (!geometry || this.measured === geometry.uuid) return;
    this.measured = geometry.uuid;
    this.weapons.clear();
    const position = geometry.getAttribute("position");
    const skinIndex = geometry.getAttribute("skinIndex");
    if (!position || !skinIndex) return;
    mesh!.skeleton.bones.forEach((bone, i) => {
      if (!bone.name.startsWith("weapon_")) return;
      const points: Vector3[] = [];
      const middle = new Vector3();
      for (let v = 0; v < position.count; v++) {
        if (skinIndex.getX(v) === i) {
          const point = new Vector3().fromBufferAttribute(position, v).applyMatrix4(mesh!.skeleton.boneInverses[i]!);
          points.push(point);
          middle.add(point);
        }
      }
      if (points.length < 3) return;
      const farthest = (from: Vector3) => points.reduce((best, point) => (point.distanceToSquared(from) > best.distanceToSquared(from) ? point : best));
      const tip = farthest(middle.divideScalar(points.length));
      this.weapons.set(bone, [tip, farthest(tip)]);
    });
  }

  hang(hook: Hook, seat: Seat, amount: number): void {
    const holder = hook.node.children.find((child) => this.weapons.has(child));
    const ends = holder && this.weapons.get(holder);
    if (!ends) return;
    holder.updateMatrix();
    matrixUpTo(hook.node, this.top, chain);
    root.setFromMatrixPosition(chain);
    chain.multiply(holder.matrix);
    const [a, b] = [elbow.copy(ends[0]).applyMatrix4(chain).sub(root), end.copy(ends[1]).applyMatrix4(chain).sub(root)];
    const blade = (hook.hip ? a.lengthSq() > b.lengthSq() : a.y < b.y) ? a : b;
    const length = blade.length();
    if (length < 0.2) return;
    blade.divideScalar(length);
    if (hook.hip) way.set(hook.hip * 0.34, Math.max(-0.25, Math.min(0.2, (seat.rump + 0.04 - root.y) / length)), -1).normalize();
    else {
      const down = Math.max(blade.y, Math.min(0.3, (seat.rump + 0.1 - root.y) / length));
      const aside = blade.x * 0.8;
      way.set(aside, down, -Math.sqrt(Math.max(0, 1 - aside * aside - down * down))).normalize();
    }
    hook.before.copy(hook.node.quaternion);
    this.touched.push(hook);
    turnUpTo(hook.node.parent, this.top, turnB);
    hook.node.quaternion.premultiply(turnB).premultiply(turnC.identity().slerp(turnA.setFromUnitVectors(blade, way), amount)).premultiply(turnB.invert());
  }

  size(): number {
    return spare.setFromMatrixScale(matrixUpTo(this.bones.get("Pelvis")!.node, this.top, chain)).x;
  }

  take(name: string): PostureBone | undefined {
    const bone = this.bones.get(name);
    if (bone && !this.touched.includes(bone)) {
      bone.before.copy(bone.node.quaternion);
      this.touched.push(bone);
    }
    return bone;
  }

  turn(bone: PostureBone, turn: Quaternion, amount: number): void {
    bone.node.quaternion.copy(turnUpTo(bone.node.parent, this.top, turnB).invert()).multiply(turn).multiply(bone.turned);
    if (amount < 1) bone.node.quaternion.copy(turnA.copy(bone.before).slerp(bone.node.quaternion, amount));
  }

  lean(name: string, pitch: number, roll: number, amount: number): void {
    const bone = this.take(name);
    if (bone) this.turn(bone, turnC.setFromAxisAngle(SIDE, pitch).multiply(turnA.setFromAxisAngle(AHEAD, -roll)), amount);
  }

  lift(bone: PostureBone, angle: number): void {
    bone.before.copy(bone.node.quaternion);
    this.touched.push(bone);
    turnUpTo(bone.node.parent, this.top, turnB);
    bone.node.quaternion.premultiply(turnB).premultiply(turnC.setFromAxisAngle(SIDE, angle)).premultiply(turnB.invert());
  }

  point(name: string, along: Vector3, toward: Vector3, sideFrom: Vector3, sideTo: Vector3 = sideFrom, amount = 1): void {
    const bone = this.take(name);
    if (bone) this.turn(bone, basis(toward, sideTo, new Quaternion()).multiply(basis(along, sideFrom, turnC).invert()), amount);
  }

  along(from: string, to: string, out: Vector3): Vector3 {
    return out.subVectors(this.bones.get(to)!.at, this.bones.get(from)!.at);
  }

  reach(first: string, middle: string, last: string, target: Vector3, size: number): void {
    root.setFromMatrixPosition(matrixUpTo(this.bones.get(first)!.node, this.top, chain));
    const upper = this.along(first, middle, axisX).length() * size;
    const lower = this.along(middle, last, axisX).length() * size;
    way.subVectors(target, root);
    const distance = Math.min(way.length(), (upper + lower) * 0.985);
    way.normalize();
    side.copy(bend).addScaledVector(way, -bend.dot(way)).normalize();
    const cos = Math.min(1, Math.max(-1, (upper * upper + distance * distance - lower * lower) / (2 * upper * distance)));
    elbow.copy(root).addScaledVector(way, upper * cos).addScaledVector(side, upper * Math.sqrt(1 - cos * cos));
    end.copy(root).addScaledVector(way, distance);
  }

  leg(seat: Seat, hand: number, size: number): void {
    const prefix = hand > 0 ? "L_" : "R_";
    const { speed } = seat;
    const amount = seat.legs * (1 - seat.loose * 0.7);
    if (amount <= 0) return;
    end.set(hand * seat.foot, -0.6 * size + 0.07 * speed, 0.06 - 0.16 * speed);
    end.z += seat.pitch * 0.25;
    end.add(work.copy(this.hips).lerp(seat.at, +(seat.place >= 1)));
    bend.set(hand * (seat.knee / 0.3) * 0.9, 0.35, 1);
    this.reach(`${prefix}Thigh`, `${prefix}Calf`, `${prefix}Foot`, spare.copy(end), size);
    const out = new Vector3().crossVectors(way, side).normalize();
    this.point(`${prefix}Thigh`, this.along(`${prefix}Thigh`, `${prefix}Calf`, new Vector3()), work.subVectors(elbow, root).clone(), cross.crossVectors(DOWN, FORWARD).clone(), out, amount);
    this.point(`${prefix}Calf`, this.along(`${prefix}Calf`, `${prefix}Foot`, new Vector3()), work.subVectors(end, elbow).clone(), cross.crossVectors(DOWN, FORWARD).clone(), out, amount);
    this.point(`${prefix}Foot`, FORWARD, way.set(hand * 0.3, -0.28 - 0.25 * speed, 1).clone(), SIDE, cross.set(1, 0, -hand * 0.3).clone(), amount);
  }

  arm(seat: Seat, hand: number, size: number): void {
    const prefix = hand > 0 ? "L_" : "R_";
    const amount = seat.arms * (1 - seat.loose * 0.8);
    if (amount <= 0) return;
    end.set(hand * 0.13 * size, 0.05, 0).add(seat.hold);
    bend.set(hand * 0.75, -0.35, -0.8);
    this.reach(`${prefix}UpperArm`, `${prefix}Forearm`, `${prefix}Hand`, spare.copy(end), size);
    const out = new Vector3().crossVectors(way, side).normalize();
    const flat = cross.crossVectors(DOWN, BACKWARD).clone();
    this.point(`${prefix}UpperArm`, this.along(`${prefix}UpperArm`, `${prefix}Forearm`, new Vector3()), work.subVectors(elbow, root).clone(), flat, out, amount);
    this.point(`${prefix}Forearm`, this.along(`${prefix}Forearm`, `${prefix}Hand`, new Vector3()), work.subVectors(end, elbow).clone(), flat, out, amount);
    const finger = this.bones.has(`${prefix}Finger1`) ? this.along(`${prefix}Hand`, `${prefix}Finger1`, new Vector3()) : new Vector3(0, -1, 0);
    this.point(`${prefix}Hand`, finger, way.set(-hand * 0.25, -0.5, 0.8).clone(), FORWARD, cross.set(-hand, 0.15, 0).clone(), amount);
  }
}
