import { Color, Vector3 } from 'three';
import { setGloom } from '../../engine/render/gloom.js';
import { cryptGloom } from '../../data/own.js';
import { mistOverride } from '../../engine/render/environment.js';
import type { MapFx } from '../../fx/map-fx.js';
import type { FxScene, FxSound } from '../../fx/types.js';
import { CryptAir, mistAt } from './crypt-air.js';
import { CryptFires, nearFires, panOf, type Fire } from './crypt-fires.js';

export const CRYPT_MAP = 40004;

const WARM = new Color('#ffa552').multiplyScalar(2.1);
const GOLD = new Color('#ffd45e').multiplyScalar(2.3);
const COLD = new Color('#8fb8d8').multiplyScalar(1.1);
const LAMP_REACH = 1.45;
const ORB_FIRE = 9;
const ORB_WARM = new Color('#ffd0a0').multiplyScalar(1.05);
const ORB_GOLD = new Color('#ffe29a').multiplyScalar(1.15);
const ORB_QUIET = 0.5;
const NEAR_ORB = 12;
const NEAR_ORB_WARM = new Color('#ffc890').multiplyScalar(1.3);
const PRISON = { x0: 118, x1: 212, y0: 420, y1: 530, reach: 0.8, power: 0.7 };
const inPrison = (x: number, y: number): boolean => x > PRISON.x0 && x < PRISON.x1 && y > PRISON.y0 && y < PRISON.y1;
const lampLook = (id: number, prison: boolean, nearOrb: boolean): { warm: Color; gold: Color; power: number } =>
  id === ORB_FIRE
    ? { warm: ORB_WARM, gold: ORB_GOLD, power: 1 }
    : nearOrb
      ? { warm: NEAR_ORB_WARM, gold: ORB_GOLD, power: 1 }
      : { warm: id ? WARM : COLD, gold: GOLD, power: prison ? PRISON.power : 1 };
const CRACKLES = [40004001, 40004002, 40004003];
const CRACKLE_ROUND: [number, number] = [0.2, 2.9501];
const CRACKLE_PART = { ogg: [0, 15406], m4a: [0, 24584] };
const LEAP_SOUND = 90023;
const LEAP_VOLUME = 0.5;
const LEAP_HEARD = 900;
const UNITS = 25;
const SOUND_EVERY_MS = 250;

function flicker(seconds: number, calm: boolean): number {
  return calm ? 0.55 : 0.6 + 0.2 * Math.sin(seconds * 5.1) + 0.14 * Math.sin(seconds * 8.3 + 1);
}

export interface Lamp {
  at: Vector3;
  color: Color;
  radius: number;
  phase: number;
  always: boolean;
  fixed: boolean;
}

interface CryptOptions {
  hook: FxScene;
  lamps?: Lamp[];
  sound: FxSound;
  calm: () => boolean;
  self: () => { x: number; y: number } | null;
}

export class Crypt {
  o: CryptOptions;
  #fx: MapFx | null = null;
  #fires: CryptFires | null = null;
  #lamps: { lamp: Lamp; id: number; as: { warm: Color; gold: Color; power: number } }[] = [];
  #nextSound = 0;
  #crackleReady = false;
  #air: CryptAir;

  constructor(options: CryptOptions) {
    this.o = options;
    this.#air = new CryptAir(options.sound);
  }

  get fires(): CryptFires | null {
    return this.#fires;
  }

  enter(mapId: number, fx: MapFx | null | undefined): void {
    const { lamps, sound } = this.o;
    for (const { lamp } of this.#lamps) {
      const index = lamps?.indexOf(lamp) ?? -1;
      if (index >= 0) lamps!.splice(index, 1);
    }
    this.#lamps = [];
    this.#fires = (cryptGloom as { fires: unknown }).fires = null;
    this.#fx = null;
    setGloom((cryptGloom.gloom = 0));
    mistOverride.color = null;
    this.#air.enter(mapId === CRYPT_MAP);
    const part = mapId === 40004 ? fx?.fires : null;
    if (!fx || !part) return;
    this.#fx = fx;
    fx.quiet.set(ORB_FIRE, ORB_QUIET);
    const numbered: { id: number; x: number; y: number }[] = [];
    const number = (i: number): number => (part.inst[i * 40 + 3]! >> 11) & 255;
    let orb = 0;
    while (orb < part.instances && number(orb) !== ORB_FIRE) orb++;
    const orbAt = orb < part.instances ? { x: part.inst[orb * 40]!, z: part.inst[orb * 40 + 2]! } : null;
    for (let i = 0; i < part.instances; i++) {
      const at = i * 40;
      const x = part.inst[at]!;
      const y = part.inst[at + 1]!;
      const z = part.inst[at + 2]!;
      const radius = Math.min(12, part.group[i * 3 + 2]!);
      const id = number(i);
      if (id) numbered.push({ id, x: x * UNITS, y: -z * UNITS });
      if (!lamps) continue;
      const prison = inPrison(x, -z);
      const look = lampLook(id, prison, id > 0 && orbAt !== null && Math.hypot(x - orbAt.x, z - orbAt.z) < NEAR_ORB);
      const lamp: Lamp = {
        at: new Vector3(x, y + 0.4, z),
        color: look.warm.clone().multiplyScalar(look.power),
        radius: radius * (prison ? PRISON.reach : LAMP_REACH),
        phase: Math.abs(x * 7.3 + z * 3.1) % 6.28,
        always: true,
        fixed: true,
      };
      lamps.push(lamp);
      this.#lamps.push({ lamp, id, as: look });
    }
    this.#fires = (cryptGloom as { fires: unknown }).fires = new CryptFires(numbered, (fire) => this.#leap(fire));
    if (this.#crackleReady) return;
    this.#crackleReady = true;
    const parts = (format: 'ogg' | 'm4a') => Object.fromEntries(CRACKLES.map((id) => [id, [...CRACKLE_PART[format]]]));
    sound.more?.('/ui/campfire/crackle', { ogg: parts('ogg'), m4a: parts('m4a') } as never);
  }

  frame(dt: number, now: number): void {
    const fx = this.#fx;
    const fires = this.#fires;
    if (!fx || !fires) return;
    const calm = this.o.calm();
    const switches = fx.switches;
    fx.calm(calm);
    setGloom(cryptGloom.gloom);
    const self = this.o.self();
    if (self) mistOverride.color = mistAt(self.x / UNITS, self.y / UNITS);
    fires.step(dt, switches, {
      calm,
      lightsOut: cryptGloom.lightsOut,
      dim: cryptGloom.warned && !cryptGloom.lightsOut ? flicker(now / 1e3, calm) : 1,
    });
    for (const { lamp, id, as } of this.#lamps) {
      if (id) lamp.color.copy(as.warm).lerp(as.gold, switches[id * 2 + 1]!).multiplyScalar(switches[id * 2]! * as.power);
    }
    if (now < this.#nextSound) return;
    this.#nextSound = now + SOUND_EVERY_MS;
    const ear = this.#ear();
    if (!ear) return;
    this.#air.frame(now, ear.self, ear.right);
    const near = nearFires(
      fires.list.filter((f) => switches[f.id * 2]! > 0.5),
      ear.self,
      ear.right,
    );
    CRACKLES.forEach((id, i) => {
      const crackle = near[i];
      if (crackle) this.o.sound.steady?.(id, crackle.volume, crackle.distance, crackle.pan, CRACKLE_ROUND);
    });
  }

  #ear(): { self: { x: number; y: number }; right: { x: number; y: number } } | null {
    const self = this.o.self();
    const m = this.o.hook.camera.matrixWorld.elements;
    return self ? { self, right: { x: m[0]!, y: -m[2]! } } : null;
  }

  #leap(fire: Fire): void {
    const ear = this.#ear();
    if (!ear) return;
    const distance = Math.hypot(fire.x - ear.self.x, fire.y - ear.self.y);
    if (distance < LEAP_HEARD) {
      this.o.sound.play(LEAP_SOUND, LEAP_VOLUME * (fire.kind === 'great' ? 1.6 : 1), distance, panOf(fire, distance, ear.self, ear.right));
    }
  }
}
