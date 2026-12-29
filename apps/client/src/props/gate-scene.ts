import {
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  RepeatWrapping,
  SRGBColorSpace,
  TextureLoader,
  Vector3,
  type Texture,
} from 'three';
import { CIRCLE_URL } from '../engine/circle.js';
import type { FxScene } from '../fx/types.js';

const BAND_URL = `data:image/webp;base64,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`;
const DARK_URL = `/ui/dark.webp`;
const RUNE_URL = `/ui/rune.webp`;
const UNITS = 25;
const CIRCLE_LIFT = 4;
const LIGHT_UP_MS = 900;
const MAX_EFFECTS = 4;
const BURST_MS = 1300;
const FADE_MS = 300;
const RUNE_SIZE = 3.2;
const BURST_HEIGHT = 4.5;
const BAND_RISE = 1.9;
const easeOut = (t: number): number => 1 - (1 - t) ** 3;

export interface Gate {
  map: number;
  at: [number, number];
  turn: number;
  radius: number;
}

interface GateHook extends FxScene {
  groundHeight(x: number, y: number): number;
  toScene(at: { x: number; y: number; z: number }, out: Vector3): Vector3;
  onFrame(callback: (dt: number, now: number) => void): () => void;
  entityPoint(id: number, point: string, out: Vector3): boolean;
}

type GlowMesh = Mesh<PlaneGeometry | CylinderGeometry, MeshBasicMaterial>;

interface GateEffect {
  group: Group;
  rune: GlowMesh;
  band: GlowMesh;
  light: GlowMesh;
  who: number;
  since: number;
  ms: number;
  kind: 'cast' | 'burst';
  endsAt: number;
}

export class GateScene {
  hook: GateHook;
  load = new TextureLoader();
  plane = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  tube = new CylinderGeometry(1, 1, 1, 20, 1, true).translate(0, 0.5, 0);
  column = new CylinderGeometry(1, 1, 1, 20, 1, true).translate(0, 0.5, 0);
  pictures: { circle: Texture; dark: Texture; rune: Texture; band: Texture };
  circle: Mesh<PlaneGeometry, MeshLambertMaterial>;
  effects: GateEffect[] = [];
  off: () => void;
  at = new Vector3();
  still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  gate: Gate | null = null;
  lit = false;
  litSince = 0;

  constructor(hook: FxScene) {
    this.hook = hook as GateHook;
    const picture = (url: string): Texture => {
      const texture = this.load.load(url);
      texture.colorSpace = SRGBColorSpace;
      return texture;
    };
    this.pictures = { circle: picture(CIRCLE_URL), dark: picture(DARK_URL), rune: picture(RUNE_URL), band: picture(BAND_URL) };
    this.pictures.band.wrapS = RepeatWrapping;
    this.pictures.band.repeat.set(2, 1);
    const position = this.column.getAttribute('position');
    this.column.setAttribute(
      'color',
      new Float32BufferAttribute(
        Array.from({ length: position.count }, (_, i) => (position.getY(i) > 0.5 ? [0, 0, 0] : [1, 0.72, 0.25])).flat(),
        3,
      ),
    );
    this.circle = new Mesh(
      this.plane,
      new MeshLambertMaterial({
        map: this.pictures.dark,
        emissiveMap: this.pictures.circle,
        emissive: 16777215,
        emissiveIntensity: 0,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -6,
      }),
    );
    this.circle.name = 'gate-circle';
    this.circle.renderOrder = 0.5;
    this.off = this.hook.onFrame((_dt, now) => this.frame(now));
  }

  show(gate: Gate | null, lit: boolean): void {
    if (lit !== this.lit) {
      this.lit = lit;
      this.litSince = gate?.map === this.gate?.map ? performance.now() : -900;
    }
    if (gate?.map === this.gate?.map) return;
    this.gate = gate;
    this.hook.remove(this.circle);
    if (!gate) return;
    const x = gate.at[0] * UNITS;
    const y = gate.at[1] * UNITS;
    this.hook.toScene({ x, y, z: this.hook.groundHeight(x, y) + CIRCLE_LIFT }, this.circle.position);
    this.circle.rotation.y = (gate.turn * Math.PI) / 180;
    this.circle.scale.setScalar(gate.radius * 2);
    this.hook.add(this.circle);
  }

  cast(who: number, ms: number, now: number): void {
    this.stop(who, now);
    if (this.hook.entityPoint(who, 'feet', this.at)) this.add('cast', who, ms, now);
  }

  stop(who: number, now: number): void {
    for (const effect of this.effects) {
      if (effect.who === who && effect.kind === 'cast') effect.endsAt = Math.min(effect.endsAt, now + FADE_MS);
    }
  }

  burst(x: number, y: number, now: number): void {
    this.hook.toScene({ x, y, z: this.hook.groundHeight(x, y) }, this.at);
    this.add('burst', 0, BURST_MS, now);
  }

  clear(): void {
    for (const effect of this.effects.splice(0)) this.drop(effect);
  }

  dispose(): void {
    this.clear();
    this.off();
    this.hook.remove(this.circle);
    this.circle.material.dispose();
    this.plane.dispose();
    this.tube.dispose();
    this.column.dispose();
    for (const picture of Object.values(this.pictures)) picture.dispose();
  }

  material(map: Texture | null): MeshBasicMaterial {
    return new MeshBasicMaterial({
      map,
      vertexColors: !map,
      blending: 2,
      transparent: true,
      depthWrite: false,
      side: 2,
      forceSinglePass: true,
      toneMapped: false,
      fog: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -6,
    });
  }

  add(kind: 'cast' | 'burst', who: number, ms: number, now: number): void {
    if (this.effects.length >= MAX_EFFECTS) this.drop(this.effects.shift()!);
    const group = new Group();
    const rune = new Mesh(this.plane, this.material(this.pictures.rune));
    const band = new Mesh(this.tube, this.material(this.pictures.band));
    const light = new Mesh(this.column, this.material(null));
    rune.renderOrder = band.renderOrder = light.renderOrder = 702;
    rune.position.y = 8 / UNITS;
    group.name = 'gate-effect';
    group.position.copy(this.at);
    group.add(rune, band, light);
    this.hook.add(group);
    const effect: GateEffect = { group, rune, band, light, who, since: now, ms, kind, endsAt: now + ms + (kind === 'cast' ? FADE_MS : 0) };
    this.effects.push(effect);
    this.draw(effect, now);
  }

  drop(effect: GateEffect): void {
    this.hook.remove(effect.group);
    for (const mesh of [effect.rune, effect.band, effect.light]) mesh.material.dispose();
  }

  draw(effect: GateEffect, now: number): void {
    const t = Math.min(1, (now - effect.since) / effect.ms);
    const fade = Math.min(1, Math.max(0, (effect.endsAt - now) / FADE_MS));
    const spin = this.still ? 0 : (now - effect.since) / 700;
    effect.rune.rotation.y = spin;
    effect.band.rotation.y = -spin;
    if (effect.kind === 'cast') {
      effect.rune.scale.setScalar(RUNE_SIZE * (0.4 + 0.6 * easeOut(t)));
      effect.rune.material.opacity = fade * Math.min(1, t * 4);
      effect.band.scale.set(1.15, 0.45, 1.15);
      effect.band.position.y = 0.1 + t * BAND_RISE;
      effect.band.material.opacity = fade * Math.min(1, t * 4);
      effect.light.scale.set(0.95, 0.4 + 2.6 * t * t, 0.95);
      effect.light.material.opacity = fade * 0.6 * t;
    } else {
      effect.rune.scale.setScalar(RUNE_SIZE * (1 + 0.5 * easeOut(t)));
      effect.rune.material.opacity = 1 - t;
      effect.band.scale.set(1.15 + easeOut(t), 0.5, 1.15 + easeOut(t));
      effect.band.position.y = BAND_RISE * (1 - t);
      effect.band.material.opacity = 1 - t;
      effect.light.scale.set(0.95 - 0.6 * t, BURST_HEIGHT * easeOut(Math.min(1, t * 2.5)), 0.95 - 0.6 * t);
      effect.light.material.opacity = 0.55 * (1 - t);
    }
  }

  frame(now: number): void {
    const t = Math.min(1, (now - this.litSince) / LIGHT_UP_MS);
    this.circle.material.emissiveIntensity = this.lit ? t * (this.still ? 1.3 : 1.3 + 0.35 * Math.sin(now / 900)) : 0;
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const effect = this.effects[i]!;
      if (now >= effect.endsAt) {
        this.effects.splice(i, 1);
        this.drop(effect);
      } else this.draw(effect, now);
    }
  }
}
