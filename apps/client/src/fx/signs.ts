import { TextureLoader, Vector3 } from 'three';
import { FxBatch } from '../assets/fx-player/batch.js';
import { readEffects } from '../assets/fx-player/effects.js';
import { FxPlayer } from '../assets/fx-player/player.js';
import type { EffectDef, FxRun } from './fx.js';
import type { FxScene, FxView } from './types.js';

const BAND_LENGTH = 100;
const EFFECTS = { first: 42108370, second: 42108380, band: 42108390 };

type SignKind = keyof typeof EFFECTS;

export interface SignsScene extends FxScene {
  unitsPerSceneUnit: number;
  onFrame(callback: (dt: number) => void): () => void;
}

export class Signs {
  o: { scene: SignsScene; base?: string; stands: (id: number) => boolean; calm: () => boolean };
  #marked = { first: 0, second: 0 };
  #defs = new Map<number, EffectDef>();
  #batch: FxBatch | null = null;
  #player: FxPlayer | null = null;
  #shown: Record<SignKind, { of: number; fx: FxRun } | null> = { first: null, second: null, band: null };
  #drawn = false;
  #disposed = false;
  #view: FxView = { right: new Float32Array(3), up: new Float32Array(3), back: new Float32Array(3), pos: new Float32Array(3) };
  #point = new Vector3();
  #from = new Float32Array(3);
  #to = new Float32Array(3);
  #off: () => void;

  constructor(options: { scene: FxScene; base?: string; stands: (id: number) => boolean; calm: () => boolean }) {
    this.o = options as Signs['o'];
    this.#off = this.o.scene.onFrame((dt) => this.#frame(dt));
    this.#load().catch((error) => console.warn('no signs over marked targets', error));
  }

  show(marked: { first: number; second: number }): void {
    this.#marked = marked;
  }

  dispose(): void {
    this.#disposed = true;
    this.#off();
    if (this.#batch) this.o.scene.remove(this.#batch.mesh);
    this.#batch?.dispose();
    this.#batch = this.#player = null;
  }

  #anchor = (entity: number, name: string, out: Float32Array, at: number): boolean => {
    const point = this.#point;
    if (!this.o.scene.entityPoint(entity, name === '0' ? 'center' : 'head', point)) return false;
    const { unitsPerSceneUnit: units } = this.o.scene;
    out[at] = point.x * units;
    out[at + 1] = -point.z * units;
    out[at + 2] = point.y * units;
    return true;
  };

  #frame(dt: number): void {
    const batch = this.#batch;
    const player = this.#player;
    if (!batch || !player) return;
    const { first, second } = this.#marked;
    const standing = (id: number): number => (id !== 0 && this.o.stands(id) ? id : 0);
    const a = standing(first);
    const b = standing(second);
    this.#set('first', a);
    this.#set('second', b);
    this.#set('band', a && b && a);
    if (player.running) {
      if (a && b && this.#shown.band) this.#stretch(this.#shown.band.fx, a, b);
      this.#look();
      batch.begin();
      player.frame(this.o.calm() ? 0 : dt, this.#view);
      batch.end();
      this.#drawn = true;
    } else if (this.#drawn) {
      batch.begin();
      batch.end();
      this.#drawn = false;
    }
  }

  #set(kind: SignKind, of: number): void {
    const shown = this.#shown[kind];
    const def = this.#defs.get(EFFECTS[kind]);
    if ((shown?.of ?? 0) === of || !def) return;
    if (shown) this.#player!.stop(shown.fx);
    this.#shown[kind] = of ? { of, fx: this.#player!.spawn(def, of, -Math.PI / 2, 0, true) } : null;
  }

  #stretch(fx: FxRun, first: number, second: number): void {
    const from = this.#from;
    const to = this.#to;
    if (!this.#anchor(first, '0', from, 0) || !this.#anchor(second, '0', to, 0)) return;
    const dx = to[0]! - from[0]!;
    const dy = to[1]! - from[1]!;
    const dz = to[2]! - from[2]!;
    const length = Math.hypot(dx, dy, dz) / BAND_LENGTH;
    this.#player!.aim(fx, -dx, -dy, -dz);
    for (const i of [1, 4, 7]) fx.rot[i]! *= length;
  }

  #look(): void {
    const m = this.o.scene.camera.matrixWorld.elements;
    const { right, up, back, pos } = this.#view;
    [right, up, back].forEach((out, i) => {
      out[0] = m[i * 4]!;
      out[1] = -m[i * 4 + 2]!;
      out[2] = m[i * 4 + 1]!;
    });
    pos[0] = m[12]! * 25;
    pos[1] = -m[14]! * 25;
    pos[2] = m[13]! * 25;
  }

  async #load(): Promise<void> {
    const base = this.o.base ?? '/fx/';
    const [json, texture] = await Promise.all([
      fetch(`${base}mark.json`).then((response) => {
        if (!response.ok) throw Error(`mark.json: ${response.status}`);
        return response.json();
      }),
      new TextureLoader().loadAsync(`${base}mark.webp`),
    ]);
    if (this.#disposed) {
      texture.dispose();
      return;
    }
    texture.colorSpace = '';
    this.#defs = readEffects(json);
    this.#batch = new FxBatch(texture, json.rects, 200);
    this.#player = new FxPlayer(this.#batch, this.#anchor, 0, 1, 8);
    this.o.scene.add(this.#batch.mesh);
  }
}
