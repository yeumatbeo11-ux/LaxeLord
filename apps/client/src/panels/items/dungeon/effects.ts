import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  ShaderMaterial,
  SRGBColorSpace,
  TextureLoader,
  Vector3,
  type MeshBasicMaterialParameters,
  type Object3D,
  type Texture,
} from "three";
import { FX } from "../../../data/boss-moves.js";
import { setOwnVoices } from "../../../data/own.js";
import { CIRCLE_URL } from "../../../engine/circle.js";
import { FxPack } from "../../../fx/fx-pack.js";
import type { Gate, Thing } from "./run.js";
import type { StageScene } from "./stage.js";

const UNIT = 25;
const FOLDER = "/ui/dungeon/";

export const FX_BUDGETS = {
  phone: { particles: 260, vertices: 3200, density: 0.5 },
  tablet: { particles: 420, vertices: 5e3, density: 0.75 },
  desktop: { particles: 700, vertices: 8e3, density: 1 },
};

const FLAME_UP = 20;
const CURTAIN_HEIGHT = 4.6;
const CURTAIN_FADE_MS = 900;
const FLAME_SIZES = [0.35, 0.6, 0.9];
const CHEST_MODEL = 70100;
const BLUE_LIGHT = new Color("#5a9dff").multiplyScalar(3.2);
const GOLD_LIGHT = new Color("#ffc860").multiplyScalar(3.4);

export const GATE_VERTEX = `varying vec2 vAt; void main() { vAt = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;
export const GATE_FRAGMENT = `
precision highp float;
varying vec2 vAt; uniform float time; uniform float show; uniform vec3 colour;
float hash(float n) { return fract(sin(n * 127.1) * 43758.5); }
void main() {
  float cell = floor(vAt.x * 3.), in2 = abs(fract(vAt.x * 3.) - .5) * 2., rise = fract(vAt.y * .35 - time * (.1 + .12 * hash(cell)) + hash(cell + 7.));
  float thread = smoothstep(.95, .2, in2) * smoothstep(0., .3, rise) * smoothstep(1., .55, rise);
  float up = vAt.y / 4.6, foot = smoothstep(.07, 0., up), top = smoothstep(1., .35, up);
  float a = (.13 + .34 * thread) * top + foot * .8;
  gl_FragColor = vec4(mix(colour, vec3(.92, .96, 1.), foot * .6 + thread * .25), a * show);
}`;

export interface StageLamp {
  at: Vector3;
  color: Color;
  radius: number;
  phase: number;
  always: boolean;
  to: Color;
  wide: number;
}

export interface StageAudio {
  play(id: number, volume: number, distance: number, pan: number): void;
  music(id: number): void;
  more?(base: string, sounds: object): void;
}

export interface EffectsOptions {
  hook: StageScene;
  sound: StageAudio;
  lamps: StageLamp[] | null;
  calm: () => boolean;
  entities: () => Iterable<unknown>;
}

interface FxRun {
  serial: number;
  scale: number;
}

interface HeldFx {
  inst: FxRun;
  serial: number;
  id: number;
  at: { x: number; y: number; z: number } | null;
  who: number;
  up: number;
}

interface Curtain {
  gate: Gate;
  mesh: Mesh<BufferGeometry, ShaderMaterial>;
  openedAt: number;
}

interface LoadedPack {
  batch: { mesh: Object3D };
  defs: Map<number, unknown>;
  player: {
    spawn(def: unknown, id: number, group: number, at: number, held: boolean): FxRun;
    stop(run: FxRun): void;
    clear(): void;
    running: number;
    particles: number;
  };
  frame(dt: number, view: object): void;
  dispose(hook: StageScene): void;
}
interface LoadedFires {
  light(fire: { id: number; x: number; y: number; owner: string; fresh: boolean }): void;
  frame(dt: number): void;
  clear(): void;
  dispose(): void;
}
interface LoadedDrops {
  set(drops: object[]): void;
  dispose(): void;
}

export class DungeonEffects {
  o: EffectsOptions;
  pack: LoadedPack | null = null;
  fires: LoadedFires | null = null;
  drops: LoadedDrops | null = null;
  held = new Map<string, HeldFx>();
  places = new Map<number, { x: number; y: number; z: number }>();
  curtains = new Map<string, Curtain>();
  lamps = new Map<string, StageLamp>();
  rings = new Map<string, Group>();
  view = { right: new Float32Array(3), up: new Float32Array(3), back: new Float32Array(3), pos: new Float32Array(3) };
  point = new Vector3();
  plane = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  column = new CylinderGeometry(1, 1, 1, 24, 1, true).translate(0, 0.5, 0);
  circle: Texture | null = null;
  next = -1;
  disposed = false;
  wanted: Thing[] = [];

  constructor(options: EffectsOptions) {
    this.o = options;
    const position = this.column.getAttribute("position");
    this.column.setAttribute(
      "color",
      new Float32BufferAttribute(
        Array.from({ length: position.count }, (_, i) => (position.getY(i) > 0.5 ? [0, 0, 0] : [1, 1, 1])).flat(),
        3,
      ),
    );
  }

  async load(): Promise<void> {
    if (this.pack || this.disposed) return;
    const { hook, sound } = this.o;
    const budget = FX_BUDGETS[hook.quality];
    setOwnVoices(null);
    fetch(`${FOLDER}sound.json`)
      .then((response) => response.json())
      .then(({ kinds, ...sounds }) => {
        sound.more?.(`${FOLDER}sound`, sounds);
        setOwnVoices(kinds);
      })
      .catch((error) => {
        console.warn("dungeon: no sounds", error);
        setOwnVoices({});
      });
    const pack = (await FxPack.load(
      "crypt",
      FOLDER,
      (id: number, group: string, out: Float32Array, at: number) => this.anchor(id, group, out, at),
      { ...budget, density: this.o.calm() ? budget.density * 0.4 : budget.density, instances: 36 },
    )) as unknown as LoadedPack;
    if (this.disposed) pack.dispose(hook);
    else {
      pack.batch.mesh.name = "fx";
      hook.add(pack.batch.mesh);
      this.pack = pack;
      this.things(this.wanted);
    }
  }

  anchor(id: number, group: string, out: Float32Array, at: number): boolean {
    const place = this.places.get(id);
    if (place) {
      out[at] = place.x;
      out[at + 1] = place.y;
      out[at + 2] = place.z;
      return true;
    }
    if (id < 0 || !this.o.hook.entityPoint(id, group === "0" ? "feet" : "center", this.point)) return false;
    out[at] = this.point.x * UNIT;
    out[at + 1] = -this.point.z * UNIT;
    out[at + 2] = this.point.y * UNIT;
    return true;
  }

  at(fx: number, x: number, y: number, scale = 1, up = 1): void {
    const id = this.next--;
    this.places.set(id, { x, y, z: this.o.hook.groundHeight(x, y) + up });
    this.start(fx, id, 0, scale, false);
    if (this.places.size > 80) {
      for (const key of this.places.keys()) {
        if (![...this.held.values()].some((held) => held.id === key)) this.places.delete(key);
        if (this.places.size < 40) break;
      }
    }
  }

  on(fx: number, id: number, group = 0, scale = 1): void {
    this.start(fx, id, group, scale, false);
  }

  start(fx: number, id: number, group: number, scale: number, held: boolean): FxRun | null {
    const def = this.pack?.defs.get(fx);
    if (!def) return null;
    const run = this.pack!.player.spawn(def, id, group, 0, held);
    run.scale = scale;
    return run;
  }

  hold(key: string, fx: number, scale: number, at: { x: number; y: number; z: number } | null, who = 0, up = 0): void {
    const was = this.held.get(key);
    if (was?.at && at && (was.at.x !== at.x || was.at.y !== at.y)) this.release(key);
    if (this.held.has(key) || !this.pack) return;
    const id = this.next--;
    this.places.set(id, at ? { ...at } : { x: 0, y: 0, z: -9999 });
    const run = this.start(fx, id, 0, scale, true);
    if (run) this.held.set(key, { inst: run, serial: run.serial, id, at, who, up });
  }

  resize(key: string, scale: number): void {
    const held = this.held.get(key);
    if (held && held.inst.serial === held.serial) held.inst.scale = scale;
  }

  release(key: string): void {
    const held = this.held.get(key);
    if (!held) return;
    this.held.delete(key);
    if (held.inst.serial === held.serial) this.pack?.player.stop(held.inst);
  }

  gates(gates: Gate[], now: number): void {
    for (const gate of gates) {
      const curtain = this.curtains.get(gate.id);
      if (gate.open) {
        if (curtain && curtain.openedAt === 1 / 0) curtain.openedAt = now;
        continue;
      }
      if (curtain?.openedAt === 1 / 0) continue;
      if (curtain) this.dropCurtain(gate.id, curtain);
      const mesh = new Mesh(
        this.curtain(gate),
        new ShaderMaterial({
          vertexShader: GATE_VERTEX,
          fragmentShader: GATE_FRAGMENT,
          transparent: true,
          depthWrite: false,
          side: DoubleSide,
          toneMapped: false,
          uniforms: { time: { value: 0 }, show: { value: 1 }, colour: { value: new Color("#6f8dff") } },
        }),
      );
      mesh.name = "crypt-gate";
      mesh.renderOrder = 702;
      this.o.hook.add(mesh);
      this.curtains.set(gate.id, { gate, mesh, openedAt: 1 / 0 });
    }
  }

  curtain(gate: Gate): BufferGeometry {
    const along = gate.x2 - gate.x1 >= gate.y2 - gate.y1;
    const length = along ? gate.x2 - gate.x1 : gate.y2 - gate.y1;
    const steps = Math.max(2, Math.round(length / 50));
    const positions: number[] = [];
    const uvs: number[] = [];
    const index: number[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = along ? gate.x1 + length * t : (gate.x1 + gate.x2) / 2;
      const y = along ? (gate.y1 + gate.y2) / 2 : gate.y1 + length * t;
      const ground = this.o.hook.groundHeight(x, y) / UNIT;
      for (const up of [0, CURTAIN_HEIGHT]) {
        positions.push(x / UNIT, ground + up, -y / UNIT);
        uvs.push((length * t) / UNIT, up);
      }
      if (i < steps) {
        const k = i * 2;
        index.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
      }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(Float32Array.from(positions), 3));
    geometry.setAttribute("uv", new BufferAttribute(Float32Array.from(uvs), 2));
    geometry.setIndex(index);
    return geometry;
  }

  dropCurtain(id: string, curtain: Curtain): void {
    this.o.hook.remove(curtain.mesh);
    curtain.mesh.geometry.dispose();
    curtain.mesh.material.dispose();
    this.curtains.delete(id);
  }

  things(things: Thing[]): void {
    this.wanted = [...things];
    const keep = new Set<string>();
    const drops: object[] = [];
    let dropId = 0;
    for (const thing of this.wanted) {
      const key = `t ${thing.id}`;
      const ground = this.o.hook.groundHeight(thing.x, thing.y);
      if ((thing.kind === "candle" || thing.kind === "secret") && (thing.state === "lit" || thing.state === "done")) {
        this.hold(key, FX.blueFlame, 2.4, { x: thing.x, y: thing.y, z: ground + FLAME_UP });
        this.lamp(key, thing.x, thing.y, ground + 60, BLUE_LIGHT, 14);
        keep.add(key);
      } else if (thing.kind === "candle") {
        this.hold(`${key} cold`, FX.blueFlame, 0.7, { x: thing.x, y: thing.y, z: ground + FLAME_UP });
        keep.add(`${key} cold`);
      } else if (thing.kind === "secret" && thing.state === "flicker") {
        this.hold(key, FX.blueFlame, 1, { x: thing.x, y: thing.y, z: ground + FLAME_UP });
        this.lamp(key, thing.x, thing.y, ground + 40, BLUE_LIGHT, 7);
        keep.add(key);
      } else if (thing.kind === "campfire") {
        void this.campfire(thing);
        this.lampless(keep, key);
      } else if (thing.kind === "chest" && thing.state !== "done") {
        drops.push({ id: ++dropId, kind: "item", name: "", model: CHEST_MODEL, x: thing.x, y: thing.y, z: ground, mine: true });
        this.lamp(key, thing.x, thing.y, ground + 40, GOLD_LIGHT, 8);
        this.ring(key, thing.x, thing.y, 2.4, "#ffc860", true);
        keep.add(key);
      }
    }
    for (const key of [...this.held.keys()]) if (key.startsWith("t ") && !keep.has(key)) this.release(key);
    for (const key of [...this.lamps.keys()]) if (key.startsWith("t ") && !keep.has(key)) this.dropLamp(key);
    for (const key of [...this.rings.keys()]) if (key.startsWith("t ") && !keep.has(key)) this.dropRing(key);
    if (drops.length && !this.drops)
      void (async () => {
        const { createDrops } = await import("../../../props/drops.js");
        return { createDrops };
      })().then(({ createDrops }) => {
        if (this.disposed || this.drops) return;
        this.drops = createDrops({ hook: this.o.hook as never, base: "/assets/" }) as unknown as LoadedDrops;
        this.things(this.wanted);
      });
    else this.drops?.set(drops);
  }

  lampless(keep: Set<string>, key: string): void {
    keep.add(key);
  }

  async campfire(thing: Thing): Promise<void> {
    if (this.fires) {
      this.fires.light({ id: 1, x: thing.x, y: thing.y, owner: "", fresh: false });
      return;
    }
    const { loadFires } = await (async () => {
      const { loadFires } = await import("../../../props/campfire-scene.js");
      return { loadFires };
    })();
    const options = { scene: this.o.hook, world: this.o, sound: this.o.sound, lights: this.o.lamps, calm: this.o.calm };
    const fires = (await loadFires(options as never)) as unknown as LoadedFires;
    if (this.disposed || this.fires) {
      fires.dispose();
      return;
    }
    this.fires = fires;
    const fire = this.wanted.find((other) => other.kind === "campfire");
    if (fire) fires.light({ id: 1, x: fire.x, y: fire.y, owner: "", fresh: false });
  }

  ring(key: string, x: number, y: number, radius: number, color: string, column: boolean): void {
    if (this.rings.has(key)) return;
    if (!this.circle) {
      this.circle = new TextureLoader().load(CIRCLE_URL);
      this.circle.colorSpace = SRGBColorSpace;
    }
    const look: MeshBasicMaterialParameters = {
      color,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      toneMapped: false,
      fog: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    };
    const group = new Group();
    const disc = new Mesh(this.plane, new MeshBasicMaterial({ ...look, map: this.circle }));
    disc.scale.setScalar(radius * 2);
    disc.position.y = 0.22;
    disc.renderOrder = 702;
    group.add(disc);
    if (column) {
      const light = new Mesh(this.column, new MeshBasicMaterial({ ...look, vertexColors: true, opacity: 0.4 }));
      light.scale.set(radius * 0.62, 5, radius * 0.62);
      light.renderOrder = 702;
      group.add(light);
    }
    group.name = "crypt-ring";
    this.o.hook.toScene({ x, y, z: this.o.hook.groundHeight(x, y) }, group.position);
    this.o.hook.add(group);
    this.rings.set(key, group);
  }

  dropRing(key: string): void {
    const group = this.rings.get(key);
    if (!group) return;
    this.rings.delete(key);
    this.o.hook.remove(group);
    for (const child of group.children) (child as Mesh<BufferGeometry, MeshBasicMaterial>).material.dispose();
  }

  lamp(key: string, x: number, y: number, z: number, color: Color, radius: number): void {
    const { lamps } = this.o;
    if (!lamps) return;
    let lamp = this.lamps.get(key);
    if (!lamp) {
      lamp = { at: new Vector3(), color: color.clone(), radius, phase: (x * 0.31 + y * 0.17) % 6.28, always: true, to: color, wide: radius };
      this.lamps.set(key, lamp);
      lamps.push(lamp);
    }
    lamp.to = color;
    lamp.wide = radius;
    this.o.hook.toScene({ x, y, z }, lamp.at);
  }

  dropLamp(key: string): void {
    const lamp = this.lamps.get(key);
    const index = lamp && this.o.lamps ? this.o.lamps.indexOf(lamp) : -1;
    if (index >= 0) this.o.lamps!.splice(index, 1);
    this.lamps.delete(key);
  }

  marks(marks: Iterable<{ kind: string; objectId: number; hitsLeft: number }>, looks: Set<number>): void {
    const keep = new Set<string>();
    for (const mark of marks) {
      const key = `m ${mark.kind} ${mark.objectId}`;
      if (mark.kind === "flame") {
        this.hold(key, FX.blueFlame, 0.9, null, mark.objectId, 2.1);
        this.resize(key, FLAME_SIZES[Math.min(FLAME_SIZES.length, Math.max(1, mark.hitsLeft)) - 1]!);
      } else if (mark.kind === "soul") this.hold(key, FX.blueFlame, 0.8, null, mark.objectId, 0.3);
      else if (mark.kind === "brand") this.hold(key, FX.brand, 1, null, mark.objectId, 1.1);
      else if (mark.kind === "shield") this.hold(key, FX.sphere, 2.1, null, mark.objectId, 1.6);
      else continue;
      keep.add(key);
    }
    for (const id of looks) {
      const key = `m look ${id}`;
      this.hold(key, FX.blueFlame, 0.3, null, id, 1.9);
      keep.add(key);
    }
    for (const key of [...this.held.keys()])
      if (key.startsWith("m ") && !keep.has(key)) {
        this.release(key);
        this.dropLamp(key);
      }
  }

  frame(dt: number, now: number): void {
    const { hook } = this.o;
    const camera = hook.camera.matrixWorld.elements;
    const { right, up, back, pos } = this.view;
    for (const held of this.held.values()) {
      if (!held.who) continue;
      const place = this.places.get(held.id)!;
      if (!hook.entityPoint(held.who, "feet", this.point)) {
        place.z = -9999;
        continue;
      }
      const bob = this.o.calm() ? 0 : Math.sin(now / 900 + held.id) * 4;
      place.x = this.point.x * UNIT + (held.up > 1.5 ? 14 : 0) + bob;
      place.y = -this.point.z * UNIT;
      place.z = (this.point.y + held.up) * UNIT + bob * 0.5;
    }
    if (this.pack) {
      const axis = (i: number, scale: number, out: Float32Array): void => {
        out[0] = camera[i]! * scale;
        out[1] = -camera[i + 2]! * scale;
        out[2] = camera[i + 1]! * scale;
      };
      axis(0, 1, right);
      axis(4, 1, up);
      axis(8, 1, back);
      axis(12, UNIT, pos);
      this.pack.frame(dt, this.view);
    }
    this.fires?.frame(dt);
    for (const lamp of this.lamps.values()) {
      const k = 1 - Math.exp(-dt * 4);
      lamp.color.lerp(lamp.to, k);
      lamp.radius += (lamp.wide - lamp.radius) * k;
    }
    for (const [id, curtain] of [...this.curtains]) {
      const gone = curtain.openedAt === 1 / 0 ? 0 : (now - curtain.openedAt) / CURTAIN_FADE_MS;
      if (gone >= 1) this.dropCurtain(id, curtain);
      else {
        curtain.mesh.material.uniforms.time!.value = this.o.calm() ? 0 : now / 1e3;
        curtain.mesh.material.uniforms.show!.value = 1 - gone;
      }
    }
    if (!this.o.calm()) for (const ring of this.rings.values()) ring.children[0]!.rotation.y = now / 4e3;
  }

  info(): { effects: number; particles: number; curtains: number; held: number; lamps: number } {
    return {
      effects: this.pack?.player.running ?? 0,
      particles: this.pack?.player.particles ?? 0,
      curtains: this.curtains.size,
      held: this.held.size,
      lamps: this.lamps.size,
    };
  }

  clear(): void {
    this.wanted = [];
    for (const key of [...this.held.keys()]) this.release(key);
    for (const [id, curtain] of [...this.curtains]) this.dropCurtain(id, curtain);
    for (const key of [...this.rings.keys()]) this.dropRing(key);
    for (const key of [...this.lamps.keys()]) this.dropLamp(key);
    this.pack?.player.clear();
    this.pack?.frame(0, this.view);
    this.fires?.clear();
    this.drops?.set([]);
    this.places.clear();
  }

  dispose(): void {
    this.clear();
    this.disposed = true;
    this.pack?.dispose(this.o.hook);
    this.fires?.dispose();
    this.drops?.dispose();
    this.plane.dispose();
    this.column.dispose();
    this.circle?.dispose();
  }
}
