import { Mesh, MeshLambertMaterial, type AnimationClip, type BufferGeometry, type Group, type Material, type Object3D, type Texture } from "three";
import { GLTFLoader, type GLTFParser } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { Fetcher } from "./fetcher.js";
import { readMaterialExtras, type MaterialExtras } from "./manifest.js";
import { bakeLight, isLawn, LayeredMaterial, makeMaterial, type GltfMaterial } from "./materials.js";
import { SharedCache, type Shared } from "./shared-cache.js";
import type { TextureCache, TextureEntry } from "./textures.js";

export interface LoadedModel {
  scene: Group;
  animations: AnimationClip[];
  node(name: string): Object3D | undefined;
  geometryBytes: number;
  dispose(): void;
}

export interface MeshoptDecoderLike {
  supported: boolean;
  ready: Promise<void>;
  decodeGltfBuffer?: unknown;
}

interface GltfTexture {
  source?: number;
  sampler?: number;
  extensions?: { EXT_texture_webp?: { source?: number } };
}

interface GltfJson {
  textures?: GltfTexture[];
  images?: { uri?: string }[];
  samplers?: { wrapS?: number; wrapT?: number }[];
  materials: GltfMaterial[];
  nodes?: { name?: string }[];
}

const REPEAT = 10497;

export class ModelSources {
  fetcher: Fetcher;
  textures: TextureCache;
  meshopt: () => Promise<unknown>;
  warn: (what: string, error: unknown) => void;
  cache: SharedCache<string, LoadedModel>;

  constructor(fetcher: Fetcher, textures: TextureCache, meshopt: () => Promise<unknown>, warn: (what: string, error: unknown) => void, keepMs: number) {
    this.fetcher = fetcher;
    this.textures = textures;
    this.meshopt = meshopt;
    this.warn = warn;
    this.cache = new SharedCache(
      (url) => this.load(url),
      (model) => model.dispose(),
      keepMs,
    );
  }

  acquire(url: string): Shared<LoadedModel> {
    return this.cache.acquire(url);
  }

  dropUnused(): void {
    this.cache.dropUnused();
  }

  bytes(): number {
    let total = 0;
    for (const model of this.cache.values()) total += model.geometryBytes;
    return total;
  }

  async load(url: string): Promise<LoadedModel> {
    const [bytes, decoder] = await Promise.all([this.fetcher.bytes(url), this.meshopt()]);
    const held: Shared<TextureEntry>[] = [];
    let failed = false;
    const releaseAll = () => {
      for (const handle of held.splice(0)) handle.release();
    };
    const texture = async (json: GltfJson, index: number, linear: boolean): Promise<Texture | null> => {
      const info = json.textures?.[index];
      const uri = json.images?.[info?.extensions?.EXT_texture_webp?.source ?? info?.source ?? -1]?.uri;
      if (!info || !uri || failed) return null;
      const sampler = json.samplers?.[info.sampler ?? -1];
      const handle = this.textures.acquire({
        url: new URL(uri, url).href,
        linear,
        repeatU: (sampler?.wrapS ?? REPEAT) === REPEAT,
        repeatV: (sampler?.wrapT ?? REPEAT) === REPEAT,
      });
      held.push(handle);
      try {
        return (await handle.value).texture;
      } catch (error) {
        this.warn(`texture ${uri}`, error);
        return null;
      }
    };
    const loader = new GLTFLoader().register((parser: GLTFParser) => ({
      name: "laxe-materials",
      loadMaterial: async (index: number): Promise<Material> => {
        const json = parser.json as GltfJson;
        const raw = json.materials[index]!;
        const read = readMaterialExtras(raw.extras);
        const extras: MaterialExtras = isLawn(raw) ? { ...read, layer: 2 } : read;
        const base = raw.pbrMetallicRoughness?.baseColorTexture;
        let material: Material = makeMaterial(raw, extras, base ? await texture(json, base.index, false) : null);
        if (extras.layers && material instanceof MeshLambertMaterial) {
          const { layers } = extras;
          const layerTexture = (at: number | undefined, linear: boolean) => (at === undefined ? null : texture(json, at, linear));
          material = LayeredMaterial.of(material, layers, {
            glow: await layerTexture(layers.glowTexture, false),
            veil: await layerTexture(layers.veil?.texture, true),
          });
        }
        material.userData = { ...extras };
        return material;
      },
    }));
    if (decoder) loader.setMeshoptDecoder(decoder as Parameters<GLTFLoader["setMeshoptDecoder"]>[0]);
    try {
      const gltf = await loader.parseAsync(bytes, url.slice(0, url.lastIndexOf("/") + 1));
      const json = gltf.parser.json as GltfJson;
      const geometries = new Set<BufferGeometry>();
      const materials = new Set<Material>();
      const nodes = new Map<string, Object3D>();
      gltf.scene.traverse((object) => {
        const index = gltf.parser.associations.get(object)?.nodes;
        const name = index === undefined ? undefined : json.nodes?.[index]?.name;
        if (name !== undefined && !nodes.has(name)) nodes.set(name, object);
        if (object instanceof Mesh) {
          geometries.add(object.geometry);
          materials.add(object.material);
        }
      });
      for (const material of materials) {
        const at = (material.userData as { lightMapTexture?: number }).lightMapTexture;
        const light = at === undefined ? null : await texture(json, at, true);
        if (light) bakeLight(material, light);
      }
      gltf.scene.updateMatrixWorld(true);
      return {
        scene: gltf.scene,
        animations: gltf.animations,
        node: (name) => nodes.get(name),
        geometryBytes: geometryBytes(geometries),
        dispose: () => {
          for (const geometry of geometries) geometry.dispose();
          for (const material of materials) material.dispose();
          releaseAll();
        },
      };
    } catch (error) {
      failed = true;
      releaseAll();
      throw error;
    }
  }
}

function geometryBytes(geometries: Set<BufferGeometry>): number {
  const arrays = new Set<ArrayBufferView>();
  for (const geometry of geometries) {
    for (const attribute of [...Object.values(geometry.attributes), geometry.index]) {
      if (attribute) arrays.add("data" in attribute && attribute.isInterleavedBufferAttribute ? attribute.data.array : attribute.array);
    }
  }
  let total = 0;
  for (const array of arrays) total += array.byteLength;
  return total;
}
