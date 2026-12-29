import { Group, Matrix4, Skeleton, type Bone, type Object3D } from "three";

export const boneName = (name: string): string => name.replace(/\s/g, "_").replace(/[[\].:/]/g, "");

export interface MadeRig {
  root: Object3D;
  main: Group;
  off: Group;
  skeleton: Skeleton;
}

export class Rig {
  template: Object3D;
  numbers = new Map<string, number>();
  rests: Matrix4[] = [];
  inverses: Matrix4[] = [];
  main: number;
  off: number;

  constructor(template: Object3D, bones: string[]) {
    this.template = template;
    template.updateMatrixWorld(true);
    for (const bone of bones) {
      const name = boneName(bone);
      const found = template.getObjectByName(name);
      if (!found) throw Error(`players: the skeleton has no ${bone}`);
      this.numbers.set(name, this.rests.length);
      this.rests.push(found.matrixWorld.clone());
      this.inverses.push(found.matrixWorld.clone().invert());
    }
    this.main = this.rests.length;
    this.off = this.main + 1;
    this.inverses.push(new Matrix4(), new Matrix4());
  }

  number(name: string): number {
    const found = this.numbers.get(name);
    if (found === undefined) throw Error(`players: a part needs the bone ${name}, which index.json does not list`);
    return found;
  }

  rest(bone: number): Matrix4 {
    return this.rests[bone]!;
  }

  make(): MadeRig {
    const root = this.template.clone(true);
    const main = new Group();
    const off = new Group();
    main.name = "weapon_main";
    off.name = "weapon_off";
    root.add(main, off);
    const bones = [...this.numbers.keys()].map((name) => root.getObjectByName(name));
    return { root, main, off, skeleton: new Skeleton([...bones, main, off] as Bone[], this.inverses) };
  }
}

const HIDDEN = 1e-4;

export interface Thrown {
  object: Group;
  land(): void;
  back(): void;
}

export function throwOut(weapon: Object3D, done: () => void): Thrown {
  const holder = new Group();
  holder.name = "thrown weapon";
  weapon.getWorldScale(holder.scale);
  holder.add(weapon);
  let out = true;
  return {
    object: holder,
    land() {
      if (out) holder.scale.setScalar(HIDDEN);
    },
    back() {
      if (out) {
        out = false;
        holder.removeFromParent();
        done();
      }
    },
  };
}
