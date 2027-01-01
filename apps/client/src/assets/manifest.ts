export const MANIFEST_FILE = "maps2/manifest.merged.json";
export const SIZES_FILE = "maps2/sizes.merged.json";
export const WATER_PICTURES = { glow: "water/glow.webp", bump: "water/bump.webp", detail: "water/detail.webp" } as const;

const TURNING_OBJECTS = new Set([30351724, 30351725]);
const KNOWN_COMPRESSION = new Set(["EXT_meshopt_compression", "KHR_mesh_quantization", "EXT_texture_webp"]);

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value == "object" && !!value && !Array.isArray(value);

const needObject = (value: unknown, what: string): Json => {
  if (!isObject(value)) throw Error(`assets: ${what} is missing or not an object`);
  return value;
};

const objectOr = (value: unknown): Json => (isObject(value) ? value : {});

const needNumber = (value: unknown, what: string): number => {
  const n = typeof value == "string" && value !== "" ? Number(value) : value;
  if (typeof n != "number" || !Number.isFinite(n)) throw Error(`assets: ${what} is not a number`);
  return n;
};

const needText = (value: unknown, what: string): string => {
  if (typeof value != "string" || !value) throw Error(`assets: ${what} is not a text`);
  return value;
};

const needList = (value: unknown, what: string): unknown[] => {
  if (!Array.isArray(value)) throw Error(`assets: ${what} is not a list`);
  return value;
};

const needTriple = (value: unknown, what: string): [number, number, number] => {
  const list = needList(value, what);
  return [needNumber(list[0], what), needNumber(list[1], what), needNumber(list[2], what)];
};

export type ActorKey = { kind: "pc"; modelId: 0; sex?: number } | { kind: "monster" | "npc"; modelId: number };

export interface ActorClip {
  sequence: number;
  name: string;
  durationMs: number;
  loop: boolean;
  hitTimeMs: number | undefined;
}

export interface ActorEntry {
  key: ActorKey;
  name: string;
  file: string;
  heightCells: number;
  clips: ActorClip[];
}

export interface IconCell {
  file: string;
  x: number;
  y: number;
  size: number;
}

const actorId = (key: ActorKey): string => (key.kind === "pc" ? `pc.${key.sex ?? 1}` : `${key.kind}.${key.modelId}`);

export class AssetManifest {
  needsMeshopt: boolean;
  actorsById = new Map<string, ActorEntry>();
  mapFiles = new Map<number, string>();
  icons: Json;
  terrains: Json;
  pictures: Json;
  solids: Json;
  fx: Json;

  constructor(json: unknown) {
    const root = needObject(json, "manifest");
    if (root.format !== 1) throw Error(`assets: manifest format ${String(root.format)} is not known`);
    const perUnit = needNumber(needObject(root.units, "units").gameUnitsPerUnit, "units.gameUnitsPerUnit");
    if (perUnit !== 25) throw Error(`assets: ${perUnit} game units per scene unit, 25 expected`);
    const compression = needList(root.compression ?? [], "compression").map(String);
    const unknown = compression.filter((name) => !KNOWN_COMPRESSION.has(name));
    if (unknown.length) throw Error(`assets: no decoder for ${unknown.join(", ")}`);
    this.needsMeshopt = compression.includes("EXT_meshopt_compression");
    const actor = needObject(root.actor, "actor");
    for (const kind of ["pc", "monster", "npc"] as const) {
      for (const [id, raw] of Object.entries(objectOr(actor[kind]))) {
        const entry = readActor(kind, Number(id), needObject(raw, `actor.${kind}.${id}`));
        this.actorsById.set(actorId(entry.key), entry);
      }
    }
    for (const [id, file] of Object.entries(objectOr(root.maps))) this.mapFiles.set(Number(id), needText(file, `maps.${id}`));
    this.icons = objectOr(root.icons);
    this.terrains = objectOr(root.terrain);
    this.pictures = objectOr(root.pictureBytes);
    this.solids = objectOr(root.solids);
    this.fx = objectOr(root.mapfx);
  }

  /** The files that tools/clone-map.mjs makes, with the donor's own pictures and effects; without a donor those of tools/make-map.mjs. */
  addCustom(id: number, donor?: number): void {
    this.mapFiles.set(id, `maps2/${id}/map.json`);
    this.terrains[id] = `maps2/${id}/terrain.bin`;
    if (donor === undefined) return;
    this.solids[id] = `maps2/${id}/solid.bin`;
    this.pictures[id] = this.pictures[donor];
    this.fx[id] = this.fx[donor];
  }

  static id(key: ActorKey): string {
    return actorId(key);
  }

  actor(key: ActorKey): ActorEntry | undefined {
    return this.actorsById.get(actorId(key));
  }

  actors(): ActorEntry[] {
    return [...this.actorsById.values()];
  }

  mapFile(id: number): string | undefined {
    return this.mapFiles.get(id);
  }

  terrainFile(id: string | number): string | undefined {
    const file = this.terrains[id];
    return typeof file == "string" ? file : undefined;
  }

  solidsFile(id: number): string | undefined {
    const file = this.solids[id];
    return typeof file == "string" ? file : undefined;
  }

  pictureBytes(id: number): [number, number] {
    const pair = this.pictures[id];
    return Array.isArray(pair) && typeof pair[0] == "number" && typeof pair[1] == "number" ? [pair[0], pair[1]] : [0, 0];
  }

  mapFx(id: number): { file: string; sheets: string[] } | undefined {
    const { file, sheets } = objectOr(this.fx[id]);
    return typeof file == "string" && Array.isArray(sheets) ? { file, sheets: sheets.map(String) } : undefined;
  }

  icon(kind: string, id: string | number): IconCell | undefined {
    const table = objectOr(this.icons[kind]);
    const cell = table[id] ?? table[`${id}.man`];
    const sheet = this.icons.sheet;
    if (Array.isArray(cell) && typeof sheet == "string") {
      return { file: sheet, x: needNumber(cell[0], "icon x"), y: needNumber(cell[1], "icon y"), size: needNumber(this.icons.size, "icons.size") };
    }
    return undefined;
  }
}

function readActor(kind: "pc" | "monster" | "npc", id: number, raw: Json): ActorEntry {
  const where = `actor.${kind}.${id}`;
  const clips = needList(raw.clips, `${where}.clips`).map((value): ActorClip => {
    const clip = needObject(value, `${where} clip`);
    const attack = clip.attackTimesMs;
    return {
      sequence: needNumber(clip.sequence, `${where} clip sequence`),
      name: String(clip.name ?? clip.sequence),
      durationMs: Math.round(needNumber(clip.duration, `${where} clip duration`) * 1e3),
      loop: clip.loop === true,
      hitTimeMs: Array.isArray(attack) && typeof attack[0] == "number" ? attack[0] : undefined,
    };
  });
  return {
    key: kind === "pc" ? { kind, modelId: 0, sex: id } : { kind, modelId: id },
    name: typeof raw.name == "string" ? raw.name : monsterName(raw) ?? String(id),
    file: needText(raw.file, `${where}.file`),
    heightCells: needNumber(raw.height, `${where}.height`),
    clips,
  };
}

const monsterName = (raw: Json): string | undefined => {
  const name = objectOr(Object.values(objectOr(raw.monsterIds))[0]).name;
  return typeof name == "string" ? name : undefined;
};

export interface PropRun {
  first: number;
  count: number;
}

export interface PropEntry {
  file: string;
  hill?: string;
  node: string;
  center: [number, number, number];
  radius: number;
  turning: boolean;
  beyond?: number;
  runs: PropRun[];
}

export interface ChunkEntry {
  file: string;
  node: string;
  min: [number, number, number];
  max: [number, number, number];
}

export interface FogHours {
  day: number;
  evening: number;
  night: number;
}

export interface MapLayout {
  mapId: number;
  chunks: ChunkEntry[];
  props: PropEntry[];
  instancesFile: string;
  waterFile: string | undefined;
  skyFile: string | undefined;
  eveningFile?: string;
  indoor?: boolean;
  daylight?: boolean;
  start: [number, number, number];
  fogColor: number | undefined;
  fogHours?: FogHours;
  fovDeg: number;
  farUnits: number;
  behindUnits?: number;
}

export function readMapLayout(json: unknown): MapLayout {
  const root = needObject(json, "map");
  const terrain = needObject(root.terrain, "terrain");
  const objects = needObject(root.objects, "objects");
  const models = new Map<number, PropEntry>();
  for (const [id, raw] of Object.entries(needObject(objects.models, "objects.models"))) {
    const model = needObject(raw, `object ${id}`);
    models.set(Number(id), {
      file: needText(model.file, `object ${id} file`),
      ...(typeof model.hill == "string" && { hill: `t_${model.hill}` }),
      node: `o${id}`,
      center: needTriple(model.center, `object ${id} center`),
      radius: needNumber(model.radius, `object ${id} radius`),
      turning: TURNING_OBJECTS.has(Number(id)),
      ...(typeof model.beyond == "number" && { beyond: model.beyond }),
      runs: [],
    });
  }
  for (const raw of needList(objects.runs, "objects.runs")) {
    const run = needList(raw, "run");
    const model = models.get(needNumber(run[0], "run model"));
    if (!model) throw Error(`assets: instances of the unknown object ${String(run[0])}`);
    model.runs.push({ first: needNumber(run[3], "run first"), count: needNumber(run[4], "run count") });
  }
  const fog = objectOr(root.fog);
  const fov = objectOr(root.fov);
  const fileOf = (value: unknown): string | undefined => (isObject(value) ? needText(value.file, "file") : undefined);
  const fogOn = String(fog.Enable) === "true";
  return {
    mapId: needNumber(root.id, "map id"),
    chunks: Object.entries(needObject(terrain.chunks, "terrain.chunks")).map(([id, raw]) => {
      const chunk = needObject(raw, `chunk ${id}`);
      return {
        file: needText(chunk.file, `chunk ${id} file`),
        node: `t_${id}`,
        min: needTriple(chunk.min, `chunk ${id} min`),
        max: needTriple(chunk.max, `chunk ${id} max`),
      };
    }),
    props: [...models.values()].filter((model) => model.runs.length > 0),
    instancesFile: needText(objects.instances, "objects.instances"),
    waterFile: fileOf(root.water),
    skyFile: fileOf(root.sky),
    ...(isObject(root.sky) && typeof root.sky.evening == "string" && { eveningFile: root.sky.evening }),
    ...(root.indoor === true && { indoor: true }),
    ...(root.daylight === true && { daylight: true }),
    start: needTriple(needObject(root.start, "start").pos, "start.pos"),
    fogColor: fogOn ? rgb(fog.NoonColorR, fog.NoonColorG, fog.NoonColorB) : undefined,
    ...(fogOn &&
      fog.DuskColorR !== undefined &&
      fog.NightColorR !== undefined && {
        fogHours: {
          day: rgb(fog.NoonColorR, fog.NoonColorG, fog.NoonColorB),
          evening: rgb(fog.DuskColorR, fog.DuskColorG, fog.DuskColorB),
          night: rgb(fog.NightColorR, fog.NightColorG, fog.NightColorB),
        },
      }),
    fovDeg: needNumber(fov.Angle ?? 45, "fov.Angle"),
    farUnits: needNumber(fov.Far ?? 3500, "fov.Far"),
    ...(fov.Behind !== undefined && { behindUnits: needNumber(fov.Behind, "fov.Behind") }),
  };
}

const rgb = (...parts: unknown[]): number =>
  parts.reduce<number>((acc, part) => (acc << 8) | Math.round(Math.min(1, Math.max(0, needNumber(part, "fog colour"))) * 255), 0);

export interface WaterLayers {
  base: number[];
  detail: number[];
  glow: number[];
  bump: number[];
  mirror: boolean;
}

export interface GlowLayers {
  glowTexture?: number;
  veil?: { texture: number; speed: [number, number]; gain: number };
  own?: number[];
}

export interface MaterialExtras {
  unlit: boolean;
  lightMapTexture: number | undefined;
  additive: boolean;
  layer: number;
  scroll: [number, number] | undefined;
  beyond?: number;
  near?: boolean;
  foot?: number;
  water?: WaterLayers;
  layers?: GlowLayers;
}

export function readMaterialExtras(extras: unknown): MaterialExtras {
  const raw = objectOr(extras);
  const lightMap = raw.lightMapTexture;
  const scroll = raw.scroll;
  const water = readWater(raw.water);
  const layers = readGlowLayers(raw);
  return {
    unlit: raw.unlit === true,
    lightMapTexture: typeof lightMap == "number" ? lightMap : undefined,
    additive: raw.blend === "add",
    layer: typeof raw.layer == "number" ? raw.layer : 0,
    scroll: Array.isArray(scroll) ? [needNumber(scroll[0], "scroll"), needNumber(scroll[1], "scroll")] : undefined,
    ...(typeof raw.beyond == "number" && {
      beyond: raw.beyond,
      near: raw.near === true,
      ...(typeof raw.foot == "number" && { foot: raw.foot }),
    }),
    ...(water && { water }),
    ...(layers && { layers }),
  };
}

function readGlowLayers(raw: Json): GlowLayers | undefined {
  const glow = raw.glowTexture;
  const veil = raw.veil;
  if (typeof glow != "number" && !isObject(veil)) return undefined;
  const speedOf = (value: unknown): [number, number] => {
    const list = needList(value, "veil.speed");
    return [needNumber(list[0], "veil.speed"), needNumber(list[1], "veil.speed")];
  };
  return {
    ...(typeof glow == "number" && { glowTexture: glow }),
    ...(isObject(veil) && {
      veil: { texture: needNumber(veil.texture, "veil.texture"), speed: speedOf(veil.speed), gain: needNumber(veil.gain ?? 1, "veil.gain") },
    }),
    ...(Array.isArray(raw.emissive) && { own: raw.emissive.map((value: unknown) => needNumber(value, "emissive")) }),
  };
}

function readWater(value: unknown): WaterLayers | undefined {
  if (!isObject(value)) return undefined;
  const numbers = (key: string, ...lengths: number[]): number[] => {
    const list = needList(value[key], `water.${key}`).map((item) => needNumber(item, `water.${key}`));
    if (!lengths.includes(list.length)) throw Error(`assets: water.${key} has ${list.length} values`);
    return list;
  };
  return { base: numbers("base", 2, 5), detail: numbers("detail", 6), glow: numbers("glow", 4), bump: numbers("bump", 4), mirror: value.mirror === true };
}

export const isBillboard = (userData: unknown): boolean => objectOr(userData).billboard === true;

export const textureVariantUrl = (url: string, variant: "sd" | "hd"): string => (variant === "sd" ? url : url.replace("/tex/sd/", `/tex/${variant}/`));

export const readSizes = (json: unknown): Map<string, number> =>
  new Map(Object.entries(objectOr(json)).filter((entry): entry is [string, number] => typeof entry[1] == "number"));
