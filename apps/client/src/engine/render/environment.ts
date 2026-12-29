import { Color, DirectionalLight, Fog, HemisphereLight } from "three";
import type { PerspectiveCamera, Scene } from "three";
import { showInGate } from "./portal.js";
import type { Ground, MapScene, RenderTier, Vec3 } from "../types.js";

const DEFAULT_SKY = 0x1b1410;

export const mistOverride: { color: number | null } = { color: null };

export class Environment {
  scene: Scene;
  camera: PerspectiveCamera;
  tier: RenderTier;
  far = 3500;
  sun = new DirectionalLight(0xffe2b0, 2.3);
  sky = new HemisphereLight(0xe8ecff, 0xc09a6a, 2.2);
  fog = new Fog(DEFAULT_SKY, 100, 200);
  map: MapScene | null = null;
  mist: number | undefined;

  constructor(scene: Scene, camera: PerspectiveCamera, tier: RenderTier) {
    this.scene = scene;
    this.camera = camera;
    this.tier = tier;
    this.sun.position.set(-0.55, 0.9, 0.6);
    scene.add(this.sun, this.sky);
    showInGate(this.sun);
    showInGate(this.sky);
    scene.background = new Color(DEFAULT_SKY);
  }

  get fogRange(): { near: number; far: number } {
    return this.scene.fog ? { near: this.fog.near * 25, far: this.fog.far * 25 } : { near: this.far, far: this.far * 2 };
  }

  set(map: MapScene | null): void {
    if (this.map && this.map !== map) this.scene.remove(this.map.root);
    this.map = map;
    this.camera.fov = map?.fovDeg || 45;
    this.far = Math.min(map?.far || 3500, this.tier.far);
    this.camera.far = this.far / 25;
    this.camera.updateProjectionMatrix();
    (this.scene.background as Color).set(map?.fog?.color ?? DEFAULT_SKY);
    this.scene.fog = null;
    this.mist = map?.fog?.color;
    if (map) {
      if (map.fog) {
        const far = Math.min(map.fog.far, this.far);
        this.fog.color.set(map.fog.color);
        this.fog.near = (map.fog.near * (far / map.fog.far)) / 25;
        this.fog.far = far / 25;
        this.scene.fog = this.fog;
      }
      this.scene.add(map.root);
    }
  }

  get current(): MapScene | null {
    return this.map;
  }

  beside(map: MapScene | null): void {
    if (this.other && this.other !== map && this.other !== this.map) this.scene.remove(this.other.root);
    this.other = map;
    if (map) {
      map.root.visible = false;
      this.scene.add(map.root);
    } else if (this.map) {
      this.map.root.visible = true;
    }
  }

  other: MapScene | null = null;

  swap(): void {
    if (this.other) {
      [this.map, this.other] = [this.other, this.map];
      this.show(this.map!);
    }
  }

  end = 0;
  past = 0;

  show(map: MapScene): void {
    for (const each of [this.map, this.other]) if (each) each.root.visible = each === map;
    this.far = Math.min(map.far || 3500, this.tier.far);
    this.end = (this.far + (map.behind ?? 0)) / 25;
    this.camera.far = this.end + this.past;
    this.camera.updateProjectionMatrix();
    const color = map.fog?.color;
    this.mist = color;
    (this.scene.background as Color).set(color ?? DEFAULT_SKY);
    this.scene.fog = null;
    if (!map.fog) return;
    const far = Math.min(map.fog.far, this.far);
    this.fog.color.set(map.fog.color);
    this.fog.near = (map.fog.near * (far / map.fog.far)) / 25;
    this.fog.far = far / 25;
    this.scene.fog = this.fog;
  }

  reach(tier: RenderTier): void {
    this.tier = tier;
    this.set(this.map);
    if (this.other) this.beside(this.other);
  }

  update(focus: Vec3, ground?: Ground, gate?: Vec3): void {
    this.map?.update(focus, ground);
    if (gate) this.other?.update(gate, ground, focus);
    const mist = this.map?.fog && (mistOverride.color ?? this.map.fog.color);
    if (mist !== undefined && mist !== this.mist) {
      this.mist = mist as number;
      this.fog.color.set(mist as number);
      (this.scene.background as Color).set(mist as number);
    }
  }
}
