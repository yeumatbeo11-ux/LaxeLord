import { Vector3, type Object3D } from 'three';
import type { FxScene, FxWorld } from './types.js';

export interface ThrownWeapon {
  object: Object3D;
  land(): void;
  back(): void;
}

interface Throw {
  thrown: ThrownWeapon;
  by: number;
  swing: number;
  landed: boolean;
}

const DOWN = new Vector3(0, 0, -1);
const heading = new Vector3();

export class ThrownWeapons {
  scene: FxScene;
  world: FxWorld;
  list: Throw[] = [];

  constructor(scene: FxScene, world: FxWorld) {
    this.scene = scene;
    this.world = world;
  }

  empty(by: number): ThrownWeapon | null {
    const thrown = (this.scene.throwWeapon as ((id: number) => ThrownWeapon | null) | undefined)?.(by) ?? null;
    if (!thrown) return null;
    this.scene.add(thrown.object);
    this.list.push({ thrown, by, swing: this.world.entity(by)?.animStartMs ?? 0, landed: false });
    return thrown;
  }

  place({ object }: ThrownWeapon, at: Float32Array, dx: number, dy: number, dz: number): void {
    object.position.set(at[0]! / 25, at[2]! / 25, -at[1]! / 25);
    object.quaternion.setFromUnitVectors(DOWN, heading.set(dx, dz, -dy).normalize());
  }

  land(thrown: ThrownWeapon): void {
    thrown.land();
    for (const t of this.list) if (t.thrown === thrown) t.landed = true;
  }

  frame(): void {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const t = this.list[i]!;
      const by = this.world.entity(t.by);
      if (!t.landed || (by && by.animStartMs === t.swing)) continue;
      t.thrown.back();
      this.list.splice(i, 1);
    }
  }

  clear(): void {
    for (const t of this.list) t.thrown.back();
    this.list.length = 0;
  }
}
