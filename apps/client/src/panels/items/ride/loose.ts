import type { Object3D } from "three";
import { gaitFor, smoothstep, type AnimalFigure } from "../../../characters/animal-figure.js";
import { groundAt } from "../../../engine/render/feet.js";
import { headingVector } from "../../../fx/ride-path.js";
import { serverToScene } from "../../../game/coords.js";
import { Lie, tmpTurn, tmpVec, wrapAngle, type Point3, type RideTerrain } from "./lie.js";
import { castShadow, type RideShadows } from "./rider.js";

export class LooseAnimal {
  animal: AnimalFigure;
  ground: Object3D;
  at: Point3 = { x: 0, y: 0, z: 0 };
  lie = new Lie();
  pace = 0;

  constructor(animal: AnimalFigure, ground: Object3D) {
    this.animal = animal;
    this.ground = ground;
  }

  put(x: number, y: number, z: number, yaw: number, pace: number, dt: number, terrain: RideTerrain | null): void {
    this.at.x = x;
    this.at.y = y;
    const even = smoothstep(pace / 3);
    const floor = terrain ? groundAt(terrain, x, y, even) : z;
    this.at.z = Math.abs(floor - z) < 75 ? floor : z;
    this.pace = pace;
    this.lie.follow(this.at, yaw, dt, terrain, Math.min(1, pace / 4), even);
    serverToScene(this.at, tmpVec).y += this.lie.raised;
    this.animal.stand(this.ground, tmpVec, this.lie.turned(1, tmpTurn));
    this.animal.go(gaitFor(this.animal.mount, pace), pace, dt);
  }
}

export class Leaver {
  loose: LooseAnimal;
  yaw: number | null;
  pace: number;
  straight: number;
  fades: number;
  from: number;
  time = 0;

  constructor(loose: LooseAnimal, yaw: number | null, pace: number, straight: number, fades: number, from: number) {
    this.loose = loose;
    this.yaw = yaw;
    this.pace = pace;
    this.straight = straight;
    this.fades = fades;
    this.from = from;
  }

  get animal(): AnimalFigure {
    return this.loose.animal;
  }

  get at(): Point3 {
    return this.loose.at;
  }

  get lie(): Lie {
    return this.loose.lie;
  }

  shadow(shadows: RideShadows, alpha: number, extra: unknown): void {
    castShadow(this.animal, this.at, this.lie.yaw, shadows, alpha, extra);
  }

  step(dt: number, terrain: RideTerrain | null): boolean {
    const { loose, animal } = this;
    const { at, lie } = loose;
    this.time += dt;
    const wanted = this.yaw === null ? 0 : this.pace;
    const pace = loose.pace + Math.max(-24 * dt, Math.min(26 * dt, wanted - loose.pace));
    const yaw = this.yaw !== null && this.time > this.straight ? this.yaw : lie.yaw;
    const [hx, hy] = headingVector(lie.yaw);
    const x = at.x + hx * pace * 25 * dt;
    const y = at.y + hy * pace * 25 * dt;
    const free = !terrain || terrain.walkable(x, y);
    loose.put(
      free ? x : at.x,
      free ? y : at.y,
      at.z,
      lie.yaw + Math.max(-9 * dt, Math.min(9 * dt, wrapAngle(yaw - lie.yaw))),
      pace,
      dt,
      terrain,
    );
    if (!free) this.time += 2 * dt;
    animal.shown = Math.min(animal.shown, 1 - smoothstep((this.time / this.fades - this.from) / (1 - this.from)));
    return this.time < this.fades;
  }
}
