import { strideFor } from "../../../characters/animal-figure.js";
import type { Mount } from "../../../data/mounts.js";
import { MOUNTS } from "../../../data/mounts.js";
import { rideState } from "../../../game/rides.js";
import type { Point3, RideTerrain } from "./lie.js";
import type { Leaver } from "./loose.js";
import {
  paceOf,
  RIDE_SOUND_SEQ,
  Rider,
  type AnimOverride,
  type Fling,
  type RideActor,
  type RideCall,
  type RideParts,
  type RidePlay,
  type RideShadows,
  type RideView,
  type WildPose,
} from "./rider.js";

export const RIDE_JSON_OFFSET = 12;

export type RideMsg =
  | { t: "rules" }
  | { t: "refused"; why: string }
  | { t: "cast"; who: number; mount: number; ms: number; left?: number }
  | { t: "stop"; who: number; why: string }
  | { t: "on"; who: number; mount: number }
  | { t: "off"; who: number; why: string };

export function parseRideFrame(body: Uint8Array): RideMsg | null {
  if (body.byteLength <= RIDE_JSON_OFFSET) return null;
  try {
    return JSON.parse(new TextDecoder().decode(body.subarray(RIDE_JSON_OFFSET))) as RideMsg;
  } catch {
    return null;
  }
}

export const RIDDEN_KIND_BASE = 99e4;
const RUN_SPEED = 65;
const WALK_SPEED = 18;
const STEP_SOUND = 11001;
const SOUND_FPS = 30;
const STEP_KIND = 5;
const VOICE_KIND = 8;
const LAND_KIND = 0;

const rideHide = (): ((id: number) => boolean) | null =>
  (rideState as unknown as { hide: ((id: number) => boolean) | null }).hide;

export class Riders {
  parts: RideParts;
  on = new Map<number, number>();
  calls = new Map<number, RideCall>();
  gently = new Set<number>();
  plays = new Map<number, RidePlay>();
  riders = new Map<number, Rider>();
  leavers = new Set<Leaver>();
  stepped = -1;

  constructor(parts: RideParts) {
    this.parts = parts;
  }

  clock(): number {
    return this.parts.clock?.() ?? performance.now();
  }

  mountOf(id: number): number {
    return this.on.get(id) ?? 0;
  }

  set(id: number, template: number, why = "busy"): void {
    const mount = MOUNTS.get(template);
    this.calls.delete(id);
    if (why === "wish" && !template) this.gently.add(id);
    else this.gently.delete(id);
    if (mount) {
      this.on.set(id, template);
      this.teach(mount);
    } else this.on.delete(id);
  }

  call(id: number, template: number, ms: number, left = ms): void {
    const mount = MOUNTS.get(template);
    if (!mount) return;
    this.teach(mount);
    this.calls.set(id, { mount: template, total: Math.max(1, ms), ends: this.clock() + Math.max(0, Math.min(ms, left)) });
  }

  stop(id: number): void {
    this.calls.delete(id);
  }

  wild(id: number, wild: WildPose | null): void {
    const play = this.plays.get(id);
    if (wild) {
      if (play) play.wild = wild;
      else this.plays.set(id, { wild, leap: null, fling: null });
    } else this.plays.delete(id);
  }

  keep(id: number): void {
    const play = this.plays.get(id);
    if (play) play.keeps = true;
  }

  leap(id: number, ms: number, from: Point3 | null = null): void {
    const play = this.plays.get(id);
    if (play) play.leap = { ms: Math.max(1, ms), from, start: NaN };
  }

  fling(id: number, fling: Fling): void {
    const play = this.plays.get(id);
    if (play) play.fling = fling;
  }

  prepare(template: number): void {
    const mount = MOUNTS.get(template);
    if (mount)
      this.parts.assets.actor({ kind: "monster", modelId: mount.model }).then(
        (asset) => {
          setTimeout(() => asset.release(), 6e4);
        },
        () => {},
      );
  }

  teach(mount: Mount): void {
    const kind = RIDDEN_KIND_BASE + mount.template;
    if (this.parts.kinds.knows(kind)) return;
    const frame = (seconds: number): number => Math.round(seconds * SOUND_FPS);
    const step = (at: number, volume: number, type = STEP_KIND): number[] => [frame(at), type, 1, volume, 8, STEP_SOUND, 0, 100];
    const voice = (at: number, volume: number, chance: number, [first, second] = mount.voice.idle): number[] => [
      frame(at),
      VOICE_KIND,
      1,
      volume,
      10,
      first!,
      second!,
      chance,
    ];
    const run = mount.runLength / strideFor(mount, "run", paceOf(RUN_SPEED * (1 + mount.percent / 100))).rate;
    const walk = mount.walkLength / strideFor(mount, "walk", paceOf(WALK_SPEED)).rate;
    const runSteps = (seconds: number, volume: (at: number) => number): number[][] =>
      Array.from({ length: Math.ceil(seconds / mount.runLength) }, (_, n) =>
        mount.runSteps.map((at: number, i: number) =>
          step((n + at) * mount.runLength, volume((n + at) * mount.runLength) * (i % 2 ? 0.7 : 1)),
        ),
      )
        .flat()
        .filter((sound) => sound[0]! < frame(seconds));
    this.parts.kinds.learn([kind], {
      material: 1,
      ridden: true,
      anims: {
        [mount.idle]: { len: 1.3333, snd: [voice(0, 45, 9)] },
        [mount.walk]: {
          len: walk,
          snd: [...mount.walkSteps.map((at: number, i: number) => step(walk * at, i % 2 ? 22 : 30)), voice(0, 45, 3)],
        },
        [mount.run]: {
          len: run,
          snd: [...mount.runSteps.map((at: number, i: number) => step(run * at, i % 2 ? 40 : 58)), voice(0, 45, 2)],
        },
        [RIDE_SOUND_SEQ.comes]: { snd: runSteps(0.95, (at) => 18 + 45 * at) },
        [RIDE_SOUND_SEQ.lands]: {
          snd: [step(0, 95, LAND_KIND), step(0.07, 60, LAND_KIND), voice(0.07, 62, 100, [mount.voice.land, 0])],
        },
        [RIDE_SOUND_SEQ.goes]: { snd: [step(0.02, 60), ...runSteps(0.8, (at) => 50 * (1 - at))] },
      },
    });
  }

  place(actor: RideActor, dt: number, terrain: RideTerrain | null, now: number): void {
    if (now !== this.stepped) {
      this.stepped = now;
      for (const leaver of this.leavers)
        if (!leaver.step(dt, terrain)) {
          leaver.animal.dispose();
          this.leavers.delete(leaver);
        }
    }
    const { id } = actor.view;
    const hidden = rideHide()?.(id) === true;
    const mount = hidden ? 0 : (this.on.get(id) ?? 0);
    const call = hidden ? null : (this.calls.get(id) ?? null);
    const play = this.plays.get(id) ?? null;
    let rider = this.riders.get(id);
    if (!rider) {
      if (!mount && !call && !play) return;
      this.riders.set(id, (rider = new Rider(this.parts, this.leavers)));
    }
    rider.place(actor, dt, terrain, now, mount, call, this.gently.has(id), play);
    if (rider.over && !mount && !call && !play) {
      rider.dispose(actor);
      this.riders.delete(id);
    }
  }

  before(actor: RideActor): AnimOverride | null {
    return this.riders.get(actor.view.id)?.before(actor) ?? null;
  }

  after(actor: RideActor, dt: number): void {
    this.riders.get(actor.view.id)?.after(actor, dt);
  }

  shadow(actor: RideActor, shadows: RideShadows, alpha: number, extra: unknown): boolean {
    return this.riders.get(actor.view.id)?.shadow(actor, shadows, alpha, extra) ?? false;
  }

  shadows(shadows: RideShadows, alpha: number, extra: unknown): void {
    for (const leaver of this.leavers) leaver.shadow(shadows, alpha, extra);
  }

  left(actor: RideActor, gone: boolean): void {
    const { id, isSelf } = actor.view;
    this.riders.get(id)?.dispose(actor);
    this.riders.delete(id);
    if (gone) {
      this.on.delete(id);
      this.calls.delete(id);
      this.gently.delete(id);
      this.plays.delete(id);
      if (isSelf) {
        for (const leaver of this.leavers) leaver.animal.dispose();
        this.leavers.clear();
      }
    }
  }

  heard<T extends RideView>(view: T): T {
    return this.riders.get(view.id)?.heard(view, (mount) => RIDDEN_KIND_BASE + mount.template) ?? view;
  }
}
