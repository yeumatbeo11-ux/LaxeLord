import { Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, Texture, Vector3, Vector4 } from "three";
import type { Camera, Material, Object3D, PerspectiveCamera, Plane } from "three";
import type { MapScene } from "../types.js";

const GATE_LAYER = 7;

export interface Gate {
  at: Vector3;
  out: Vector3;
  lands: [MapScene, MapScene];
  window: { at: number; wide: number; low: number; high: number };
  open(): number;
}

export function soloInGate(object: Object3D, camera: Camera): () => void {
  const mask = object.layers.mask;
  const { visible } = object;
  const cameraMask = camera.layers.mask;
  object.layers.set(GATE_LAYER);
  object.visible = true;
  camera.layers.set(GATE_LAYER);
  return () => {
    object.layers.mask = mask;
    object.visible = visible;
    camera.layers.mask = cameraMask;
  };
}

export const showInGate = (object: Object3D): void => {
  object.layers.enable(GATE_LAYER);
};

export const looksOf = (mesh: Mesh): Material[] =>
  (mesh.userData.looks as Material[] | undefined) ?? [mesh.material as Material];

export const texturesOf = (mesh: Mesh): Texture[] => [
  ...new Set(
    looksOf(mesh)
      .flat()
      .flatMap((material) =>
        Object.values(material).filter(
          (value): value is Texture => value instanceof Texture && !(value as Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture,
        ),
      ),
  ),
];

const INSET = 0.35;
const NEAR_PAD = 0.2;
const MIN_W = 0.05;
const FLOOR_OUT = 20;
const WIDE_PAD = 2;
const DEEP = 24;
const AWAY = 30;

export class GateWindow {
  gate: Gate;
  side = 0;
  mine = 0;
  feet: Vector3 | null = null;
  window = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ colorWrite: false, side: 2, fog: false }));
  oblique = new Matrix4();
  piece = new Matrix4();
  part = new Vector4();
  plane = new Vector4();
  corners = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
  v = new Vector4();
  n = new Vector3();
  p = new Vector3();
  floors: [number, number];

  constructor(gate: Gate, eye: Vector3, ground?: (x: number, z: number) => number) {
    this.gate = gate;
    const { at, out } = gate;
    const floor = (d: number): number => ground?.(at.x + out.x * d, at.z + out.z * d) ?? at.y;
    this.floors = [floor(-20), floor(FLOOR_OUT)];
    this.side = +(this.along(eye) > 0);
    this.window.name = `gate-window`;
    this.window.renderOrder = -2000;
    this.window.frustumCulled = false;
    this.window.visible = false;
  }

  beyond(land: MapScene, plane: Plane): Plane {
    const { at, out, lands } = this.gate;
    plane.normal.copy(out).multiplyScalar(land === lands[0] ? 1 : -1);
    plane.constant = -plane.normal.dot(at);
    return plane;
  }

  along(p: Vector3): number {
    return this.n.copy(p).sub(this.gate.at).dot(this.gate.out);
  }

  aside(p: { x: number; z: number }): number {
    const { at, out } = this.gate;
    return (p.x - at.x) * out.z - (p.z - at.z) * out.x;
  }

  through(from: Vector3, to: Vector3): boolean {
    const sign = this.mine === 0 ? 1 : -1;
    const a = this.along(from) * sign;
    const b = this.along(to) * sign;
    const wide = this.gate.window.wide + WIDE_PAD;
    const side = this.aside(from);
    if (b <= 0) return false;
    return a > 0 ? a <= DEEP && Math.abs(side) <= wide : Math.abs(side + ((this.aside(to) - side) * a) / (a - b)) <= wide;
  }

  get away(): boolean {
    const { feet } = this;
    if (!feet) return false;
    const side = Math.abs(this.aside(feet));
    const along = this.along(feet) * (this.mine === 0 ? 1 : -1);
    return side > AWAY || (along > 0 && (along > DEEP || side > this.gate.window.wide + WIDE_PAD));
  }

  aim(camera: PerspectiveCamera): boolean {
    const { gate, feet, mine } = this;
    const { at, wide, low, high } = gate.window;
    const along = this.along(camera.position);
    const inside = Math.abs(along) <= at - INSET && (!feet || Math.abs(this.aside(camera.position)) <= wide + WIDE_PAD);
    if (!inside) this.side = +(feet ? this.through(feet, camera.position) !== (mine === 1) : along > 0);
    const sign = this.side === 0 ? 1 : -1;
    const { window } = this;
    window.position.copy(gate.at).addScaledVector(gate.out, at * sign).setY(gate.at.y + (high + low) / 2);
    window.scale.set(wide * 2, high - low, 1);
    window.rotation.set(0, Math.atan2(gate.out.x, gate.out.z), 0);
    window.updateMatrixWorld();
    if (gate.open() <= 0 || (!inside && along * sign > 0)) return false;
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    let behind = 0;
    this.corners.forEach((corner, i) => {
      corner.set(i & 1 ? 0.5 : -0.5, i & 2 ? 0.5 : -0.5, 0).applyMatrix4(window.matrixWorld);
      const clip = this.v.set(corner.x, corner.y, corner.z, 1).applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
      if (clip.w < MIN_W) behind++;
      else {
        x0 = Math.min(x0, clip.x / clip.w);
        x1 = Math.max(x1, clip.x / clip.w);
        y0 = Math.min(y0, clip.y / clip.w);
        y1 = Math.max(y1, clip.y / clip.w);
      }
    });
    if (behind === 4) return false;
    if (behind) {
      x0 = y0 = -1;
      x1 = y1 = 1;
    }
    x0 = Math.max(-1, x0);
    y0 = Math.max(-1, y0);
    x1 = Math.min(1, x1);
    y1 = Math.min(1, y1);
    if (x1 - x0 < 2e-3 || y1 - y0 < 2e-3) return false;
    this.part.set((x0 + 1) / 2, (y0 + 1) / 2, (x1 - x0) / 2, (y1 - y0) / 2);
    const sx = 2 / (x1 - x0);
    const sy = 2 / (y1 - y0);
    const normal = this.n.copy(gate.out).multiplyScalar(sign);
    const point = this.p.copy(window.position).applyMatrix4(camera.matrixWorldInverse);
    normal.transformDirection(camera.matrixWorldInverse);
    const clipPlane = this.plane.set(normal.x, normal.y, normal.z, -normal.dot(point));
    const e = this.oblique.copy(camera.projectionMatrix).elements;
    const qx = (Math.sign(clipPlane.x) + e[8]!) / e[0]!;
    const qy = (Math.sign(clipPlane.y) + e[9]!) / e[5]!;
    const qw = (1 + e[10]!) / e[14]!;
    const w = clipPlane.w + NEAR_PAD;
    const scale = 2 / (clipPlane.x * qx + clipPlane.y * qy - clipPlane.z + w * qw);
    e[2] = clipPlane.x * scale;
    e[6] = clipPlane.y * scale;
    e[10] = clipPlane.z * scale + 1;
    e[14] = w * scale;
    this.piece
      .set(sx, 0, 0, (-sx * (x0 + x1)) / 2, 0, sy, 0, (-sy * (y0 + y1)) / 2, 0, 0, 1, 0, 0, 0, 0, 1)
      .multiply(this.oblique);
    return true;
  }

  lift(camera: PerspectiveCamera, height: number): { slope: number; unit: number } {
    const above = Math.max(0.5, camera.position.y - this.floors[+(this.side === 0)]!);
    const level = Math.hypot(camera.matrixWorld.elements[8]!, camera.matrixWorld.elements[10]!);
    const depth = Math.abs(this.oblique.elements[14]!);
    return {
      slope: ((depth * level) / (above * height * camera.projectionMatrix.elements[5]!)) * 2 ** 24,
      unit: depth / Math.abs(camera.projectionMatrix.elements[14]!),
    };
  }

  get near(): MapScene {
    return this.gate.lands[this.side as 0 | 1];
  }

  get far(): MapScene {
    return this.gate.lands[(1 - this.side) as 0 | 1];
  }

  dispose(): void {
    this.window.removeFromParent();
    this.window.geometry.dispose();
    this.window.material.dispose();
  }
}

const PAST_PAD = 1.5;

export const farPast = (past: number): number => Math.min(900, past + PAST_PAD + past * 0.02);
