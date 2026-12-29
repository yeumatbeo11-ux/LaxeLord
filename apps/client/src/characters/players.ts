import {
  Box3,
  DoubleSide,
  Group,
  Matrix4,
  MeshLambertMaterial,
  SkinnedMesh,
  Sphere,
  Vector3,
  type AnimationClip,
  type BufferGeometry,
  type Texture,
  type WebGLProgramParametersWithUniforms,
} from "three";
import type { Quality } from "../assets/asset-store.js";
import { seam } from "../assets/materials.js";
import type { Picture } from "../assets/textures.js";
import { applyCostume, assemble, clipOf, plainLook, type Assembly, type PcIndex, type PlayerLook } from "./pc-assembly.js";
import { isTurned, paintSheet, type PaintSheet } from "./pc-atlas.js";
import { clipsByName, decodeBitmap, geometryBytes, mergeParts, parseGlb, pcFetcher, readPart, type MergeInput, type Part } from "./pc-mesh.js";
import { boneName, Rig, throwOut, type MadeRig, type Thrown } from "./pc-rig.js";

export type { PlayerLook } from "./pc-assembly.js";

interface Held<V> {
  value: Promise<V>;
  release(): void;
}

interface RefEntry<V> {
  users: number;
  value: Promise<V>;
  ready?: V;
  timer?: ReturnType<typeof setTimeout>;
}

class RefCache<K, V> {
  free: (value: V) => void;
  keepMs: number;
  entries = new Map<K, RefEntry<V>>();

  constructor(free: (value: V) => void, keepMs = 0) {
    this.free = free;
    this.keepMs = keepMs;
  }

  acquire(key: K, load: () => Promise<V>): Held<V> {
    let entry = this.entries.get(key);
    if (!entry) {
      const created: RefEntry<V> = { users: 0, value: load() };
      entry = created;
      this.entries.set(key, created);
      created.value.then(
        (value) => {
          created.ready = value;
          if (created.users === 0) this.unused(key, created);
        },
        () => this.entries.delete(key),
      );
    }
    const held = entry;
    clearTimeout(held.timer);
    held.users++;
    let open = true;
    return {
      value: held.value,
      release: () => {
        if (open) {
          open = false;
          if (--held.users === 0) this.unused(key, held);
        }
      },
    };
  }

  *values(): Generator<V> {
    for (const entry of this.entries.values()) if (entry.ready) yield entry.ready;
  }

  flush(): void {
    for (const [key, entry] of this.entries) {
      if (entry.users === 0 && entry.ready) {
        clearTimeout(entry.timer);
        this.drop(key, entry.ready);
      }
    }
  }

  private unused(key: K, entry: RefEntry<V>): void {
    const ready = entry.ready;
    if (!ready) return;
    if (this.keepMs <= 0) this.drop(key, ready);
    else entry.timer = setTimeout(() => this.drop(key, ready), this.keepMs);
  }

  private drop(key: K, value: V): void {
    this.entries.delete(key);
    this.free(value);
  }
}

class PlayerMaterial extends MeshLambertMaterial {
  constructor(map: Texture | null = null) {
    super({ map, alphaTest: 0.5, side: DoubleSide });
  }

  override onBeforeCompile(shader: WebGLProgramParametersWithUniforms): void {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <map_fragment>",
      `
      vec4 painted = texture2D(map, vMapUv);
      painted.rgb /= max(painted.a, 1.0 / 255.0);
      diffuseColor *= sRGBTransferEOTF(vec4(min(painted.rgb, 1.0), painted.a));`,
    );
    seam()?.player?.(shader);
  }

  override customProgramCacheKey(): string {
    return "laxe-player";
  }
}

const QUALITY: Record<Quality, { limit: number; scale: number; ownScale: number; variant: "sd" | "hd"; anisotropy: number }> = {
  phone: { limit: 40, scale: 0.5, ownScale: 1, variant: "sd", anisotropy: 2 },
  tablet: { limit: 60, scale: 0.5, ownScale: 1, variant: "sd", anisotropy: 4 },
  desktop: { limit: 60, scale: 1, ownScale: 1, variant: "hd", anisotropy: 8 },
};

const UNITS = 25;
const HEIGHT = 1.845;
const OLD_OUTFIT_MS = 500;
const CLIPS = { hit: 5002, dead: 8 };

export interface PlayersOptions {
  quality: Quality;
  limit?: number;
  keepMs?: number;
  base?: string;
  fetch?: typeof fetch;
  decode?: (bytes: ArrayBuffer) => Promise<Picture>;
  paint?: PaintSheet;
}

interface Outfit {
  assembly: Assembly;
  shape: Held<{ geometry: BufferGeometry; bytes: number }>;
  sheet: Held<{ texture: Texture; bytes: number }>;
  geometry: BufferGeometry;
  sheetNow: { texture: Texture; bytes: number };
  release(): void;
}

export interface PlayerActor {
  scene: Group;
  clips: Map<number, AnimationClip>;
  hitTimeMs: Map<number, number>;
  heightUnits: number;
  stance: number;
  look: PlayerLook;
  body: MadeRig["root"];
  mesh: SkinnedMesh;
  rig: MadeRig;
  sheathed: boolean;
  wear(look: PlayerLook): Promise<void>;
  setSheathed(sheathed: boolean): void;
  setBare(bare: boolean): void;
  throwWeapon(): Thrown | null;
  release(): void;
}

export interface Players {
  init(): Promise<void>;
  actor(look: PlayerLook, opts?: { own?: boolean }): Promise<PlayerActor>;
  stats(): { players: number; ownLooks: number; geometries: number; sheets: number; geometryBytes: number; textureBytes: number };
  tune(opts: { limit?: number; textures?: "large" | "small" }): void;
  dispose(): void;
}

export function createPlayers(options: PlayersOptions): Players {
  const quality = { ...QUALITY[options.quality], ...(options.limit === undefined ? {} : { limit: options.limit }) };
  const keepMs = options.keepMs ?? 5e3;
  const fetchFile = pcFetcher(options.base ?? "/assets/pc2/", options.fetch ?? ((...args) => fetch(...args)));
  const decode = options.decode ?? decodeBitmap;
  const paint = options.paint ?? paintSheet;
  const warned = new Set<string>();
  const warn = (what: string, error: unknown) => {
    if (warned.has(what)) return;
    warned.add(what);
    console.warn(`[players] ${what}: ${error instanceof Error ? error.message : String(error)}`);
  };
  const parts = new RefCache<string, Part>(() => {}, keepMs);
  const pictures = new RefCache<string, Picture>((picture) => picture.close?.(), keepMs);
  const clipFiles = new RefCache<string, Map<string, AnimationClip>>(() => {}, keepMs);
  const shapes = new RefCache<string, { geometry: BufferGeometry; bytes: number }>((shape) => shape.geometry.dispose());
  const sheets = new RefCache<string, { texture: Texture; bytes: number }>((sheet) => sheet.texture.dispose());
  let loading: Promise<{ index: PcIndex; rig: Rig }> | undefined;
  const ready = () =>
    (loading ??= load().catch((error) => {
      loading = undefined;
      throw error;
    }));
  async function load(): Promise<{ index: PcIndex; rig: Rig }> {
    const index = JSON.parse(new TextDecoder().decode(await fetchFile("index.json"))) as PcIndex;
    return { index, rig: new Rig((await parseGlb(await fetchFile(index.skeleton))).scene, index.bones) };
  }
  const players = new Set<PlayerActorImpl>();
  const waiting = new Set<PlayerActorImpl>();
  let fullLooks = 0;
  let queue: Promise<unknown> = Promise.resolve();
  const oneAtATime = <T>(work: () => T): Promise<T> => {
    const next = queue.then(() => new Promise((resolve) => setTimeout(resolve, 0))).then(work);
    queue = next.catch(() => {});
    return next;
  };

  async function dress(index: PcIndex, rig: Rig, look: PlayerLook, scale: number): Promise<Outfit> {
    const assembly = applyCostume(assemble(index, look), look);
    const held: Held<unknown>[] = [];
    const sex = index.sexes[look.sex === 2 ? 2 : 1]!;
    const picture = async (name: string): Promise<Picture> => {
      const handle = pictures.acquire(name, async () => decode(await fetchFile(`tex/${quality.variant}/${name}.webp`)));
      held.push(handle);
      return handle.value;
    };
    const piece = async (tile: string, file: string, texture: string, bone: string | null, eyeTexture?: string) => {
      const handle = parts.acquire(file, async () => readPart(await parseGlb(await fetchFile(file)), rig));
      held.push(handle);
      const [part, image, eye] = await Promise.all([handle.value, picture(texture), eyeTexture ? picture(eyeTexture) : undefined]);
      return { tile, file, bone, part, picture: image, texture, ...(eye && eyeTexture && { eye, eyeTexture }) };
    };
    const bareOf = (slot: string) => (slot === "face" ? sex.faces[1] : sex.bare[slot]);
    try {
      const loaded = (
        await Promise.all([
          ...assembly.parts.map((part) =>
            piece(part.slot, part.file, part.textures.base, null, part.textures.eye).catch((error) => {
              warn(part.file, error);
              const bare = bareOf(part.slot);
              return bare ? piece(part.slot, bare[0], bare[1], null, part.textures.eye && index.eyes[1]) : null;
            }),
          ),
          ...assembly.attachments.map((item) =>
            piece(item.hand, item.file, item.textures.base, item.hand).catch((error) => {
              warn(item.file, error);
              return null;
            }),
          ),
        ])
      ).filter((each) => each !== null);
      const inputs: MergeInput[] = loaded.map((each) => ({
        tile: each.tile,
        pieces: each.part.pieces,
        bone: each.bone === "off" ? rig.off : rig.main,
        turned: isTurned(each.tile, each.picture.width, each.picture.height),
        eyeTurned: false,
      }));
      const shapeKey = loaded.map((each, i) => `${each.tile}:${each.file}${inputs[i]!.turned ? "+" : ""}`).join("|");
      const sheetKey =
        `${scale}|` +
        loaded
          .map((each) => `${each.tile}:${each.texture}${each.eyeTexture ? `,${each.eyeTexture}` : ""}${each.part.tint < 1 ? `*${each.part.tint}` : ""}`)
          .join("|");
      const shape = shapes.acquire(shapeKey, () =>
        oneAtATime(() => {
          const geometry = mergeParts(inputs);
          return { geometry, bytes: geometryBytes(geometry) };
        }),
      );
      const sheet = sheets.acquire(sheetKey, () =>
        oneAtATime(() =>
          paint(
            loaded.flatMap((each) => [{ tile: each.tile, picture: each.picture, tint: each.part.tint }, ...(each.eye ? [{ tile: "eye", picture: each.eye, tint: 1 }] : [])]),
            scale,
            quality.anisotropy,
          ),
        ),
      );
      const release = () => {
        shape.release();
        sheet.release();
      };
      try {
        const [made, painted] = await Promise.all([shape.value, sheet.value]);
        return { assembly, shape, sheet, geometry: made.geometry, sheetNow: painted, release };
      } catch (error) {
        release();
        throw error;
      }
    } finally {
      for (const handle of held) handle.release();
    }
  }

  class ClipMap extends Map<number, AnimationClip> {
    index: PcIndex;
    sex: number;
    files = new Map<string, Held<Map<string, AnimationClip>>>();
    closed = false;
    rest: number | null = null;

    constructor(index: PcIndex, sex: number) {
      super();
      this.index = index;
      this.sex = sex;
    }

    override get(sequence: number): AnimationClip | undefined {
      const found = super.get(sequence);
      if (found || this.closed) return found;
      const clip = clipOf(this.index, this.sex, sequence);
      if (clip) {
        this.fetch(clip.file).catch((error) => warn(clip.file, error));
        return this.rest === null ? undefined : super.get(this.rest);
      }
      return undefined;
    }

    async fetch(file: string): Promise<void> {
      if (this.closed) return;
      let handle = this.files.get(file);
      let clips: Map<string, AnimationClip>;
      if (!handle) {
        handle = clipFiles.acquire(file, async () => clipsByName(await parseGlb(await fetchFile(file))));
        this.files.set(file, handle);
      }
      try {
        clips = await handle.value;
      } catch (error) {
        if (this.files.get(file) === handle) this.files.delete(file);
        handle.release();
        throw error;
      }
      if (this.closed) return;
      for (const [sequence, entry] of Object.entries(this.index.clips)) {
        const ref = clipOf(this.index, this.sex, Number(sequence));
        if (ref?.file !== file || super.has(Number(sequence))) continue;
        const clip = clips.get(ref.clip);
        if (clip) {
          clip.userData = { name: sequence, loop: entry.loop };
          super.set(Number(sequence), clip);
        }
      }
    }

    close(): void {
      this.closed = true;
      for (const handle of this.files.values()) handle.release();
      this.files.clear();
    }
  }

  class PlayerActorImpl implements PlayerActor {
    index: PcIndex;
    shared: Rig;
    look: PlayerLook;
    own: boolean;
    scene = new Group();
    clips: ClipMap;
    hitTimeMs = new Map<number, number>();
    heightUnits = HEIGHT * UNITS;
    stance = 0;
    ownLook = false;
    body: MadeRig["root"];
    mesh: SkinnedMesh;
    rig: MadeRig;
    material = new PlayerMaterial();
    outfit: Outfit | null = null;
    old = new Map<Outfit, ReturnType<typeof setTimeout>>();
    sheathed = false;
    turn = 0;
    released = false;
    thrown: Thrown | null = null;

    constructor(index: PcIndex, shared: Rig, look: PlayerLook, own: boolean) {
      this.index = index;
      this.shared = shared;
      this.look = look;
      this.own = own;
      this.clips = new ClipMap(index, look.sex === 2 ? 2 : 1);
      for (const [sequence, clip] of Object.entries(index.clips)) if (clip.hitMs[0] !== undefined) this.hitTimeMs.set(Number(sequence), clip.hitMs[0]);
      this.rig = shared.make();
      this.body = this.rig.root;
      this.mesh = new SkinnedMesh(undefined, this.material);
      this.mesh.castShadow = true;
      this.mesh.name = "player_mesh";
      this.mesh.visible = false;
      this.mesh.boundingSphere = new Sphere(new Vector3(0, HEIGHT / 2, 0), HEIGHT * 1.5);
      this.mesh.boundingBox = new Box3(new Vector3(-0.5, 0, -0.45), new Vector3(0.5, HEIGHT, 0.45));
      this.body.add(this.mesh);
      this.mesh.bind(this.rig.skeleton, new Matrix4());
      this.scene.name = "player";
      this.scene.add(this.body);
      players.add(this);
      this.claim();
    }

    claim(): boolean {
      if (this.ownLook || this.own) {
        this.ownLook = true;
        return false;
      }
      if (fullLooks >= quality.limit) {
        waiting.add(this);
        return false;
      }
      fullLooks++;
      waiting.delete(this);
      this.ownLook = true;
      return true;
    }

    wear(look: PlayerLook): Promise<void> {
      if (look.sex === this.look.sex) {
        this.look = look;
        return this.show();
      }
      return Promise.reject(Error("players: another sex is another actor"));
    }

    async show(): Promise<void> {
      if (this.released) return;
      const turn = ++this.turn;
      const look = this.ownLook ? this.look : { ...plainLook(this.index, this.look), ...(this.look.costume && { costume: this.look.costume }) };
      const full = assemble(this.index, this.look);
      const outfit = await dress(this.index, this.shared, look, this.own ? quality.ownScale : quality.scale);
      try {
        await this.clips.fetch(outfit.assembly.clips.idle.file);
      } catch (error) {
        if (!this.outfit) {
          outfit.release();
          throw error;
        }
        warn(outfit.assembly.clips.idle.file, error);
      }
      if (this.released || turn !== this.turn) {
        outfit.release();
        return;
      }
      const old = this.outfit;
      this.outfit = outfit;
      this.mesh.geometry = outfit.geometry;
      this.material.map = outfit.sheetNow.texture;
      this.mesh.visible = true;
      this.stance = outfit.assembly.stance;
      this.clips.rest = outfit.assembly.clips.idle.sequence;
      this.body.scale.setScalar(full.scale);
      this.heightUnits = HEIGHT * UNITS * full.scale;
      this.hang();
      if (old) {
        this.old.set(
          old,
          setTimeout(() => {
            this.old.delete(old);
            old.release();
          }, OLD_OUTFIT_MS),
        );
      }
      const later = this.own ? outfit.assembly.later : [clipOf(this.index, this.look.sex, CLIPS.hit)!.file];
      for (const file of later) this.clips.fetch(file).catch((error) => warn(file, error));
    }

    setSheathed(sheathed: boolean): void {
      this.sheathed = sheathed;
      this.hang();
    }

    setBare(bare: boolean): void {
      for (const holder of [this.rig.main, this.rig.off]) holder.scale.setScalar(bare ? 1e-4 : 1);
    }

    throwWeapon(): Thrown | null {
      const { main } = this.rig;
      if (this.thrown || this.released || main.scale.x < 1 || !this.outfit?.assembly.attachments.some((item) => item.hand === "main")) return null;
      return (this.thrown = throwOut(main, () => {
        this.thrown = null;
        if (!this.released) this.hang();
      }));
    }

    hang(): void {
      for (const item of this.outfit?.assembly.attachments ?? []) {
        if (this.thrown && item.hand === "main") continue;
        const bone = this.body.getObjectByName(boneName(this.sheathed ? item.sheathedBone : item.bone));
        if (bone) bone.add(this.rig[item.hand]);
        else warn(item.bone, Error("no such bone"));
      }
    }

    release(): void {
      if (this.released) return;
      this.released = true;
      this.scene.removeFromParent();
      this.thrown?.back();
      for (const [outfit, timer] of this.old) {
        clearTimeout(timer);
        outfit.release();
      }
      this.old.clear();
      this.outfit?.release();
      this.outfit = null;
      this.material.dispose();
      this.rig.skeleton.dispose();
      this.clips.close();
      players.delete(this);
      waiting.delete(this);
      if (this.ownLook && !this.own) fullLooks--;
      for (const next of waiting) {
        if (fullLooks >= quality.limit) break;
        if (next.claim()) next.show().catch((error) => warn("look", error));
      }
    }
  }

  return {
    init: async () => {
      await ready();
    },
    async actor(look, { own = false } = {}) {
      const { index, rig } = await ready();
      const actor = new PlayerActorImpl(index, rig, look, own);
      try {
        await actor.show();
      } catch (error) {
        actor.release();
        throw error;
      }
      return actor;
    },
    stats() {
      const geometries = [...shapes.values()];
      const painted = [...sheets.values()];
      return {
        players: players.size,
        ownLooks: fullLooks,
        geometries: geometries.length,
        sheets: painted.length,
        geometryBytes: geometries.reduce((sum, each) => sum + each.bytes, 0),
        textureBytes: painted.reduce((sum, each) => sum + each.bytes, 0),
      };
    },
    tune({ limit = quality.limit, textures }) {
      quality.limit = limit;
      if (textures) quality.variant = textures === "large" ? "hd" : "sd";
      for (const next of waiting) if (next.claim()) next.show().catch((error) => warn("look", error));
    },
    dispose() {
      for (const cache of [parts, pictures, clipFiles, shapes, sheets] as RefCache<string, unknown>[]) cache.flush();
    },
  };
}
