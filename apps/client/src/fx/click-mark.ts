import { TextureLoader } from 'three';
import { FxBatch } from '../assets/fx-player/batch.js';
import { sampleKey, toKeys } from '../assets/fx-player/keys.js';
import { readEffects } from '../assets/fx-player/effects.js';
import { FxPlayer } from '../assets/fx-player/player.js';
import type { EffectDef, FxRun } from './fx.js';
import type { FxScene, FxView } from './types.js';

const WALK = 42108110;
const BLOCKED = 42108100;
const ARRIVED = 640;
const LIFT = 2;
const MAX_RISE = 25;
const TOWARD_CAMERA = 6.25;
const STILL_S = 0.25;
const BLOCKED_S = 3;
const VERTICES = 1600;
const PARTICLES = 200;
const STRIDE = 14;
const PICTURE_AT = 11;

export interface ClickScene extends FxScene {
  onFrame(callback: (dt: number) => void): () => void;
  groundHeight(x: number, y: number): number;
}

interface Self {
  dead: boolean;
  pos: { x: number; y: number; z: number };
}

interface Wings {
  pos: Float32Array;
  rest: Float32Array;
  by: Float32Array;
  k: Float32Array | null;
}

export class ClickMark {
  o: { scene: ClickScene; self: () => Self | undefined; base?: string };
  kind = 0;
  stopping = false;
  at = new Float32Array(3);
  was = { x: 0, y: 0, z: 0 };
  still = 0;
  age = 0;
  player: FxPlayer | null = null;
  batch: FxBatch | null = null;
  running: FxRun | null = null;
  effects = new Map<number, EffectDef>();
  plates = new Set<number>();
  wings: Wings | null = null;
  asked = false;
  warm = 0;
  view: FxView = { right: new Float32Array(3), up: new Float32Array(3), back: new Float32Array(3), pos: new Float32Array(3) };
  off: () => void;

  constructor(options: { scene: FxScene; self: () => Self | undefined; base?: string }) {
    this.o = options as ClickMark['o'];
    this.off = this.o.scene.onFrame((dt) => this.frame(dt));
  }

  get state(): 'none' | 'fading' | 'walk' | 'blocked' {
    return this.kind ? (this.stopping ? 'fading' : this.kind === WALK ? 'walk' : 'blocked') : 'none';
  }

  show(x: number, y: number, walkable: boolean): void {
    const self = this.o.self();
    const kind = walkable ? WALK : BLOCKED;
    if (!self || self.dead) return;
    const same = this.kind === kind && !this.stopping;
    this.at[0] = x;
    this.at[1] = y;
    this.at[2] = this.o.scene.groundHeight(x, y) + LIFT;
    this.still = this.age = 0;
    this.kind = kind;
    this.stopping = false;
    if (this.near(self)) this.gone();
    else if (!same) this.play();
  }

  hide(): void {
    if (!this.kind || this.stopping) return;
    this.stopping = true;
    if (this.running) this.player!.stop(this.running);
    else this.gone();
  }

  clear(): void {
    if (this.kind) this.gone();
  }

  dispose(): void {
    this.off();
    this.gone();
    if (this.batch) this.o.scene.remove(this.batch.mesh);
    this.batch?.dispose();
  }

  play(): void {
    const def = this.effects.get(this.kind);
    if (this.player && def) {
      this.player.clear();
      this.running = this.player.spawn(def, 0, -Math.PI / 2, 0, true);
    }
  }

  gone(): void {
    this.kind = 0;
    this.stopping = false;
    this.running = null;
    this.player?.clear();
    if (this.batch) {
      this.batch.begin();
      this.batch.end();
    }
  }

  near({ pos }: Self): boolean {
    const { at } = this;
    return (pos.x - at[0]!) ** 2 + (pos.y - at[1]!) ** 2 + (pos.z - at[2]!) ** 2 < ARRIVED;
  }

  frame(dt: number): void {
    if (!this.asked && this.o.self()) {
      this.asked = true;
      this.load().catch((error) => console.warn('no mark where one clicks', error));
    }
    if (this.warm && --this.warm === 0) {
      this.batch!.begin();
      this.batch!.end();
    }
    if (!this.kind) return;
    const self = this.o.self();
    if (!self) {
      this.gone();
      return;
    }
    if (!this.stopping) this.watch(self, dt);
    const { batch, player } = this;
    if (!(this.kind && batch && player)) return;
    if (this.running && !this.running.active) {
      this.gone();
      return;
    }
    this.look();
    this.beat();
    batch.begin();
    player.frame(dt, this.view);
    if (player.running) {
      this.lay(batch);
      batch.end();
    } else this.gone();
  }

  watch(self: Self, dt: number): void {
    const { was } = this;
    const { x, y } = self.pos;
    this.age += dt;
    this.still = x === was.x && y === was.y ? this.still + dt : 0;
    was.x = x;
    was.y = y;
    if (self.dead || this.near(self) || (this.still > STILL_S && (this.kind === WALK || this.age > BLOCKED_S))) this.hide();
  }

  look(): void {
    const m = this.o.scene.camera.matrixWorld.elements;
    const { right, up, back, pos } = this.view;
    [right, up, back].forEach((out, i) => {
      out[0] = m[i * 4]!;
      out[1] = -m[i * 4 + 2]!;
      out[2] = m[i * 4 + 1]!;
    });
    pos[0] = m[12]! * 25;
    pos[1] = -m[14]! * 25;
    pos[2] = m[13]! * 25;
  }

  beat(): void {
    const { wings, running } = this;
    if (!wings || !running) return;
    const amount = sampleKey(wings.k, running.time, 0);
    for (let i = 0; i < wings.pos.length; i++) wings.pos[i] = wings.rest[i]! + wings.by[i]! * amount;
  }

  lay({ data, vertices }: FxBatch & { data: Float32Array }): void {
    const {
      at,
      plates,
      view: { pos },
    } = this;
    const { scene } = this.o;
    for (let v = 0, w = 0; v < vertices; v++, w += STRIDE) {
      if (!plates.has(data[w + PICTURE_AT]!)) continue;
      const x = data[w]!;
      const y = data[w + 1]!;
      const rise = scene.groundHeight(x, y) + LIFT - at[2]!;
      const z = data[w + 2]! + Math.min(MAX_RISE, Math.max(-25, rise));
      const dx = pos[0]! - x;
      const dy = pos[1]! - y;
      const dz = pos[2]! - z;
      const pull = Math.min(0.3, TOWARD_CAMERA / Math.max(1, Math.hypot(dx, dy, dz)));
      data[w] = x + dx * pull;
      data[w + 1] = y + dy * pull;
      data[w + 2] = z + dz * pull;
    }
  }

  async load(): Promise<void> {
    const base = this.o.base ?? '/fx/';
    const [json, texture] = await Promise.all([
      fetch(`${base}click.json`).then((response) => {
        if (!response.ok) throw Error(`click.json: ${response.status}`);
        return response.json();
      }),
      new TextureLoader().loadAsync(`${base}click.webp`),
    ]);
    texture.colorSpace = '';
    this.effects = readEffects(json);
    this.plates = new Set(json.plates);
    const { mesh, by, k } = json.wings;
    const pos = (this.effects.get(WALK)!.meshes[mesh] as { pos: Float32Array }).pos;
    this.wings = { pos, rest: pos.slice(), by: Float32Array.from(by), k: toKeys(k) };
    const batch = (this.batch = new FxBatch(texture, json.rects, VERTICES));
    this.player = new FxPlayer(
      batch,
      (_entity: number, _name: string, out: Float32Array, at: number) => (out.set(this.at, at), true),
      PARTICLES,
      this.o.scene.quality === 'desktop' ? 1 : 0.6,
      1,
    );
    this.o.scene.add(batch.mesh);
    batch.begin();
    for (let i = 0; i < 3; i++) batch.vertex(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    batch.index.fill(0, 0, 3);
    batch.indices = 3;
    batch.end();
    this.warm = 2;
    if (this.kind && !this.stopping) this.play();
  }
}
