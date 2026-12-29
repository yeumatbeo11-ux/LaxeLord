import { Matrix4, PerspectiveCamera } from "three";
import type { Camera, Vector3 } from "three";
import { applyShift, invertShift, shiftYaw, turnByShift } from "../game/shift.js";
import type { Shift } from "../game/shift.js";
import type { SceneHook, Vec3 } from "./types.js";

export const shiftMapper = (shift: Shift) => ({
  point: (p: Vec3): Vec3 => applyShift(shift, p),
  direction: (d: { x: number; y: number }): { x: number; y: number } => turnByShift(shift, d),
  angle: shiftYaw(shift),
});

export const isStill = (shift: Shift): boolean => shift.turn === 0 && shift.x === 0 && shift.y === 0 && shift.z === 0;

export function shiftMatrix(shift: Shift): Matrix4 {
  return new Matrix4().makeRotationY(shiftYaw(shift)).setPosition(shift.x / 25, shift.z / 25, -shift.y / 25);
}

type Msg = { t: string; [key: string]: unknown };

export function shiftMessage<M extends { t: string }>(msg: M, shift: Shift): M {
  if (isStill(shift)) return msg;
  const move = (p: Vec3): Vec3 => {
    const moved = applyShift(shift, { ...p });
    moved.z = p.z;
    return moved;
  };
  const m = msg as unknown as Msg;
  if (m.t === `setTargetPos`) {
    const dir = turnByShift(shift, { x: m.dirX as number, y: m.dirY as number });
    return { ...m, dest: move(m.dest as Vec3), cur: move(m.cur as Vec3), dirX: dir.x, dirY: dir.y } as unknown as M;
  }
  return m.t === `attack` ? ({ ...m, casterPos: move(m.casterPos as Vec3) } as unknown as M) : msg;
}

interface Placed {
  pos: Vec3;
  prevPos: Vec3;
  facing: number;
}

interface SimLike {
  entity(id: unknown): unknown;
  entities(): Iterable<unknown>;
}

export class ShiftedView {
  out: () => Shift;
  eye = new PerspectiveCamera();

  constructor(out: () => Shift) {
    this.out = out;
  }

  entity<E>(e: E): E {
    const shift = this.out();
    if (!e || isStill(shift)) return e;
    const back = invertShift(shift);
    const placed = e as unknown as Placed;
    const pos = applyShift(back, { ...placed.pos });
    const prevPos = applyShift(back, { ...placed.prevPos });
    const facing = placed.facing + shiftYaw(back);
    return Object.create(e as object, { pos: { value: pos }, prevPos: { value: prevPos }, facing: { value: facing } }) as E;
  }

  *entities<E>(list: Iterable<E>): Generator<E> {
    for (const e of list) yield this.entity(e);
  }

  toScene<P>(p: P): P {
    const shift = this.out();
    return isStill(shift) ? p : (applyShift(shift, { ...(p as Vec3) }) as P);
  }

  toLand<P>(p: P): P {
    const shift = this.out();
    return isStill(shift) ? p : (applyShift(invertShift(shift), { ...(p as Vec3) }) as P);
  }

  get angle(): number {
    return shiftYaw(this.out());
  }

  last: { sim: unknown; view: unknown } | null = null;

  sim<S>(sim: S): S {
    if (!sim || isStill(this.out())) return sim;
    if (this.last?.sim !== sim) {
      const real = sim as unknown as SimLike;
      const entity = (id: unknown) => this.entity(real.entity(id));
      const entities = () => this.entities(real.entities());
      this.last = {
        sim,
        view: new Proxy(sim as unknown as object, {
          get(_target, key) {
            if (key === `entity`) return entity;
            if (key === `entities`) return entities;
            const value = Reflect.get(real as object, key, real);
            return typeof value == `function` ? (value as (...a: unknown[]) => unknown).bind(real) : value;
          },
        }),
      };
    }
    return this.last.view as S;
  }

  hook(hook: SceneHook): SceneHook {
    const shifted: Partial<Record<string | symbol, unknown>> = {
      toScene: (p: Vec3, out: Vector3) => hook.toScene(this.toScene(p), out),
      heading: (a: number) => hook.heading(a + this.angle),
      groundHeight: (x: number, y: number) => {
        const shift = this.out();
        if (isStill(shift)) return hook.groundHeight(x, y);
        const at = applyShift(shift, { x, y });
        return hook.groundHeight(at.x, at.y) - shift.z;
      },
    };
    return new Proxy(hook, { get: (target, key) => shifted[key] ?? Reflect.get(target, key, target) });
  }

  still<T extends { camera: Camera }>(scene: T): T {
    return new Proxy(scene, {
      get: (target, key) => {
        const shift = this.out();
        const { eye } = this;
        if (key !== `camera` || isStill(shift)) return Reflect.get(target, key, target);
        const { camera } = target;
        eye.copy(camera as PerspectiveCamera, false);
        eye.matrixWorld.copy(shiftMatrix(shift)).invert().multiply(camera.matrixWorld);
        eye.matrixWorldInverse.copy(eye.matrixWorld).invert();
        eye.matrixWorld.decompose(eye.position, eye.quaternion, eye.scale);
        return eye;
      },
    });
  }

  picked<P extends { t: string }>(pick: P): P {
    return pick.t === `ground` ? this.toLand(pick) : pick;
  }
}
