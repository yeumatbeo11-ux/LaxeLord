import { loadCustomMaps } from "../data/game-data.js";
import { yieldTurn } from "../game/turns.js";
import { ActorLibrary, type ActorAsset } from "./actors.js";
import { createFetcher } from "./fetcher.js";
import {
  AssetManifest,
  MANIFEST_FILE,
  readMapLayout,
  readSizes,
  SIZES_FILE,
  textureVariantUrl,
  type ActorKey,
} from "./manifest.js";
import { LoadedMap, type Reach } from "./map.js";
import { ModelSources, type LoadedModel } from "./model-sources.js";
import type { Shared } from "./shared-cache.js";
import { readSolids, type VoxelSolids } from "./solids.js";
import { decodePicture, TextureCache, type DecodePicture } from "./textures.js";
import { WaterPictures } from "./water.js";

export type Quality = "phone" | "tablet" | "desktop";

const MB = 1e6;

const QUALITY: Record<
  Quality,
  { variant: "sd" | "hd"; textureLimit: number; view: number; maxDraws: number; maxTriangles: number; rough: number; anisotropy: number; water: number }
> = {
  phone: { variant: "sd", textureLimit: 80 * MB, view: 72, maxDraws: 60, maxTriangles: 72e3, rough: 24, anisotropy: 2, water: 1 },
  tablet: { variant: "sd", textureLimit: 96 * MB, view: 100, maxDraws: 100, maxTriangles: 16e4, rough: 40, anisotropy: 4, water: 2 },
  desktop: { variant: "hd", textureLimit: 190 * MB, view: 140, maxDraws: 250, maxTriangles: 4e5, rough: 80, anisotropy: 8, water: 2 },
};

export interface AssetStoreOptions {
  quality: Quality;
  base?: string;
  keepMs?: number;
  now?: () => number;
  fetch?: typeof fetch;
  decode?: DecodePicture;
  pixels?: (bytes: ArrayBuffer) => Promise<ImageData>;
  calm?: () => boolean;
  hour?: () => number;
}

type ServerPoint = { x: number; y: number; z: number };

export interface AssetStore {
  init(progress?: (done: number, total: number) => void): Promise<void>;
  prop(file: string): Shared<LoadedModel>;
  hasMap(id: number): boolean;
  loadMap(id: number, progress?: (fraction: number) => void, at?: ServerPoint, gentle?: boolean): Promise<LoadedMap>;
  terrainUrl(id: string | number): string | undefined;
  mapFx(id: number): { file: string; sheets: string[] } | undefined;
  model(file: string): Shared<LoadedModel>;
  actor(key: ActorKey): Promise<ActorAsset>;
  icon(kind: string, id: string | number): { url: string; x: number; y: number; size: number } | undefined;
  stats(): { textureBytes: number; geometryBytes: number; actorsLoaded: number };
  restore(): Promise<void>;
  tune(reach: Partial<Reach> & { textures?: "large" | "small" }): Promise<void>;
  actorKeys(): { key: ActorKey; name: string }[];
}

export function createAssetStore(options: AssetStoreOptions): AssetStore {
  const { anisotropy, ...quality } = QUALITY[options.quality];
  const reach: Reach = { view: quality.view, maxDraws: quality.maxDraws, maxTriangles: quality.maxTriangles, rough: quality.rough, small: 1, water: quality.water };
  let { variant, textureLimit } = quality;
  const base = new URL(options.base ?? "/assets/", globalThis.location?.href).href;
  const keepMs = options.keepMs ?? 5e3;
  const now = options.now ?? (() => performance.now());
  const fetcher = createFetcher(options.fetch);
  const warned = new Set<string>();
  const maps = new Set<LoadedMap>();
  const warn = (what: string, error: unknown) => {
    if (warned.has(what)) return;
    warned.add(what);
    console.warn(`[assets] ${what}: ${error instanceof Error ? error.message : String(error)}`);
  };
  const textures = new TextureCache(fetcher, options.decode ?? decodePicture, anisotropy, 0, textureLimit, () => dropUnused());
  const models = new ModelSources(
    fetcher,
    textures,
    async () => {
      if (!manifest().needsMeshopt) return null;
      const { MeshoptDecoder } = await import("three/examples/jsm/libs/meshopt_decoder.module.js");
      await MeshoptDecoder.ready;
      return MeshoptDecoder;
    },
    warn,
    keepMs,
  );
  const water = new WaterPictures(fetcher, base, anisotropy, now, warn, options.pixels);
  const reducedMotion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
  const calm = options.calm ?? (() => reducedMotion?.matches ?? false);
  const acquire = (file: string) => models.acquire(base + file);
  const dropUnused = () => models.dropUnused();
  const addressFor = (wanted: "sd" | "hd") => (url: string) => textureVariantUrl(url, wanted);
  void textures.change(addressFor(variant), textureLimit, 1);
  const fitFor = (mapId: number): number => {
    if (variant === "sd") return 1;
    const [hd, sd] = manifest().pictureBytes(mapId);
    const room = textureLimit * 0.9 - sd;
    return hd > room ? Math.sqrt(Math.max(0.25, room / hd)) : 1;
  };
  let state: { manifest: AssetManifest; actors: ActorLibrary; sizes: Map<string, number> } | undefined;
  const ready = () => {
    if (!state) throw Error("assets: init() has not finished");
    return state;
  };
  const manifest = () => ready().manifest;
  return {
    async init(progress) {
      progress?.(0, 1);
      const [json, sizes, customMaps] = await Promise.all([
        fetcher.json(base + MANIFEST_FILE),
        fetcher.json(base + SIZES_FILE).catch((error) => (warn(SIZES_FILE, error), {})),
        loadCustomMaps(),
      ]);
      const read = new AssetManifest(json);
      for (const [id, { donor }] of Object.entries(customMaps)) read.addCustom(Number(id), donor);
      state = { manifest: read, actors: new ActorLibrary(read, { acquire, warn }), sizes: readSizes(sizes) };
      progress?.(1, 1);
    },
    prop: acquire,
    hasMap: (id) => manifest().mapFile(id) !== undefined,
    async loadMap(id, progress, at, gentle = false) {
      const { sizes } = ready();
      const file = manifest().mapFile(id);
      const solidsFile = manifest().solidsFile(id);
      if (!file) throw Error(`assets: no map ${id}`);
      if (!gentle) {
        dropUnused();
        textures.fit = fitFor(id);
      }
      const layout = readMapLayout(await fetcher.json(base + file));
      const [instanceBytes, solids] = await Promise.all([
        fetcher.bytes(base + layout.instancesFile),
        solidsFile === undefined
          ? undefined
          : fetcher
              .bytes(base + solidsFile)
              .then((bytes) => readSolids(new Uint8Array(bytes)))
              .catch((error): VoxelSolids | undefined => {
                warn(solidsFile, error);
                return undefined;
              }),
      ]);
      const instances = new Float32Array(instanceBytes);
      if (gentle) await yieldTurn();
      const map: LoadedMap = new LoadedMap(
        layout,
        instances,
        reach,
        {
          acquire,
          warn,
          now,
          water,
          calm,
          ...(options.hour && { hour: () => options.hour!() }),
          sizeOf: (name) => sizes.get(name) ?? 0,
        },
        () => {
          maps.delete(map);
          dropUnused();
        },
        solids,
      );
      map.gentle = gentle;
      maps.add(map);
      const [x, y, z] = layout.start;
      await map.open(at ?? { x: x * 25, y: -z * 25, z: y * 25 }, progress);
      return map;
    },
    terrainUrl(id) {
      const terrain = manifest().terrainFile(id);
      return terrain && base + terrain;
    },
    mapFx: (id) => manifest().mapFx(id),
    model: acquire,
    actor: (key) => ready().actors.get(key),
    icon(kind, id) {
      const cell = manifest().icon(kind, id);
      return cell && { url: base + cell.file, x: cell.x, y: cell.y, size: cell.size };
    },
    stats() {
      let geometryBytes = models.bytes();
      for (const map of maps) geometryBytes += map.batchBytes();
      return { textureBytes: textures.bytes() + water.bytes(), geometryBytes, actorsLoaded: state?.actors.loaded ?? 0 };
    },
    async restore() {
      await textures.restore();
      for (const map of maps) map.restored();
    },
    async tune({ textures: size, ...rest }) {
      Object.assign(reach, rest);
      const wanted = size === undefined ? variant : size === "large" ? "hd" : "sd";
      if (wanted !== variant) {
        variant = wanted;
        textureLimit = Math.max(quality.textureLimit, wanted === "hd" ? QUALITY.desktop.textureLimit : 0);
        const [first] = maps;
        textures.change(addressFor(variant), textureLimit, first ? fitFor(first.mapId) : 1).catch((error) => warn("other pictures", error));
      }
      await Promise.all([...maps].map((map) => map.tune(reach)));
    },
    actorKeys: () => manifest().actors().map(({ key, name }) => ({ key, name })),
  };
}
