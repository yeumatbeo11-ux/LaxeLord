import {
  BufferAttribute,
  BufferGeometry,
  ClampToEdgeWrapping,
  DataTexture,
  DataUtils,
  DynamicDrawUsage,
  FloatType,
  GLSL3,
  Group,
  HalfFloatType,
  LinearFilter,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  NearestFilter,
  RGBAFormat,
  SRGBColorSpace,
  ShaderMaterial,
  Texture,
  UniformsLib,
  UniformsUtils,
  Vector2,
  Vector3,
  type Camera,
  type Material,
  type TextureDataType,
} from 'three';
import { seeThrough } from '../assets/see-through.js';
import { moreLamps } from '../assets/more-lamps.js';
import { MAPFX_FLAGS, gunzipIfNeeded, parseMapFx } from '../app/mapfx-format.js';
import { dressSeam } from '../app/seam.js';
import { MAPFX_FRAGMENT, MAPFX_VERTEX, SOLID_CHUNKS } from './map-fx-shaders.js';
import type { Quality } from './types.js';

export interface MapFxPart {
  sheet: string;
  instances: number;
  vertices: number;
  inst: Float32Array;
  pos: Float32Array;
  uv: Float32Array;
  col: Uint8Array;
  of: Float32Array;
  index: Uint16Array | Uint32Array;
  group: Float32Array | Uint32Array | number[];
  nrm?: Int8Array | null;
  morph?: Float32Array | null;
}

interface MapFxFile {
  rows: Uint16Array;
  rowCount: number;
  solid?: MapFxPart;
  light?: MapFxPart;
  glow?: MapFxPart;
}

type Limit = () => number;

interface ViewCone {
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  corner: number;
  slack: { move: number; turn: number };
  reach: Float32Array;
}

interface Cull {
  x: number;
  y: number;
  z: number;
  day: number;
  night: number;
  range: number;
  density: number;
  limits: Limit[] | undefined;
  view: ViewCone | null | undefined;
}

interface SharedUniforms {
  things: { value: DataTexture };
  curves: { value: DataTexture };
  now: { value: number };
  pace: { value: number };
  dayNight: { value: Vector2 };
  sheet: { value: Texture };
}

interface Part {
  mesh: Mesh<BufferGeometry, Material>;
  data: MapFxPart;
  index: BufferAttribute;
  reach: Float32Array;
}

export function dayNight(hour: number): { day: number; night: number } {
  const h = ((hour % 24) + 24) % 24;
  const ramp = (at: number): number => Math.min(1, Math.max(0, h - at + 0.5));
  const day = ramp(6) - ramp(18);
  return { day, night: 1 - day };
}

function reachOf(part: MapFxPart, curves: Uint16Array): Float32Array {
  const { inst, pos, of } = part;
  const reach = new Float32Array(part.instances);
  const half = DataUtils.fromHalfFloat;
  for (let v = 0; v < of.length; v++) {
    reach[of[v]!] = Math.max(reach[of[v]!]!, Math.hypot(pos[v * 3]!, pos[v * 3 + 1]!, pos[v * 3 + 2]!));
  }
  for (let i = 0; i < reach.length; i++) {
    const at = i * 40;
    const length = (k: number): number => Math.hypot(inst[at + k]!, inst[at + k + 1]!, inst[at + k + 2]!);
    const life = inst[at + 11]!;
    const row = inst[at + 19]!;
    let out = 0;
    let scale = 1;
    if (inst[at + 3]! & MAPFX_FLAGS.particle) {
      out = length(4) * life + (length(8) * life * life) / 2;
      scale = inst[at + 24]! * 1.6;
    } else if (row >= 0) {
      scale = 0;
      for (let k = 0; k < 64; k++) {
        const c = (row * 64 + k) * 4;
        out = Math.max(out, Math.hypot(half(curves[c]!), half(curves[c + 1]!), half(curves[c + 2]!)));
        scale = Math.max(scale, Math.abs(half(curves[c + 3]!)));
      }
    }
    reach[i] = reach[i]! * scale + out;
  }
  return reach;
}

function inView(view: ViewCone, x: number, y: number, z: number, radius: number): boolean {
  const dx = x - view.x;
  const dy = y - view.y;
  const dz = z - view.z;
  const distance = Math.hypot(dx, dy, dz);
  const pad = radius + view.slack.move;
  if (distance <= pad) return true;
  const angle = view.corner + view.slack.turn + Math.asin(pad / distance);
  return angle >= Math.PI || dx * view.dx + dy * view.dy + dz * view.dz >= distance * Math.cos(angle);
}

function cull(part: MapFxPart, by: Cull, out: Uint16Array | Uint32Array): number {
  const { inst, group, index } = part;
  let n = 0;
  for (let i = 0; i < part.instances; i++) {
    const at = i * 40;
    const flags = inst[at + 3]!;
    const number = (flags >> 11) & 255;
    const radius = group[i * 3 + 2]!;
    const far = by.range + radius;
    if ((flags & MAPFX_FLAGS.night && by.night <= 0) || (flags & MAPFX_FLAGS.day && by.day <= 0)) continue;
    const dx = inst[at]! - by.x;
    const dy = inst[at + 1]! - by.y;
    const dz = inst[at + 2]! - by.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > far * far) continue;
    if (by.limits) {
      const limit = Math.min(by.range, by.limits[i]!() + (number ? 1 : -3)) + radius;
      if (d2 > limit * limit) continue;
    }
    if (
      (flags & MAPFX_FLAGS.particle && (i * 0.618034) % 1 > by.density) ||
      (by.view && !inView(by.view, inst[at]!, inst[at + 1]!, inst[at + 2]!, by.view.reach[i]!))
    ) {
      continue;
    }
    const first = group[i * 3]!;
    const count = group[i * 3 + 1]!;
    for (let k = first; k < first + count; k++) out[n++] = index[k]!;
  }
  return n;
}

const RANGE: Record<Quality, number> = { phone: 60, tablet: 90, desktop: 140 };
const DENSITY: Record<Quality, number> = { phone: 0.6, tablet: 0.85, desktop: 1 };
const CALM_DENSITY = 0.35;
const MOVE = 4;
const BASKET_WAIT = 0.25;
const LOOK_SLACK = { move: MOVE, turn: 0.2 };
const CULL_SLACK = { move: 6, turn: 0.35 };

export class MapFx {
  mapId: number;
  root = new Group();
  parts: Part[] = [];
  shared: SharedUniforms[] = [];
  textures: Texture[] = [];
  light = new Vector2(1, 0);
  switches = Float32Array.from({ length: 384 }, (_, i) => (i % 2 ? 0 : 1));
  quiet = new Vector2(0, 1);

  get fires(): MapFxPart | null {
    return this.parts.find((p) => p.mesh.name === 'mapfx-light')?.data ?? null;
  }

  last = { x: Infinity, y: 0, z: 0, day: -1, night: -1, baskets: 0, at: -Infinity };
  reach: { range: number; density: number };
  eye = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0, corner: -1 };
  ahead = new Vector3();

  constructor(mapId: number, quality: Quality) {
    this.mapId = mapId;
    this.root.name = 'mapfx';
    this.reach = { range: RANGE[quality], density: DENSITY[quality] };
  }

  limits = new Map<MapFxPart, Limit[]>();
  baskets: Limit[] = [];

  bind(limitAt: (at: Vector3) => Limit): void {
    for (const { data } of this.parts) {
      this.limits.set(
        data,
        Array.from({ length: data.instances }, (_, i) => {
          let limit: Limit | undefined;
          return () => (limit ??= limitAt(new Vector3().fromArray(data.inst, i * 10 * 4)))();
        }),
      );
    }
    const fires = this.fires;
    this.baskets = fires ? this.limits.get(fires)!.filter((_, i) => (fires.inst[i * 40 + 3]! >> 11) & 255) : [];
    this.last.x = Infinity;
  }

  get glows(): MapFxPart | null {
    return this.parts.find((p) => p.mesh.name === 'mapfx-glow')?.data ?? null;
  }

  tune(reach: { range: number; density: number }): void {
    this.reach = reach;
    this.last.x = Infinity;
  }

  still = false;

  calm(still: boolean): void {
    if (still === this.still) return;
    this.still = still;
    for (const uniforms of this.shared) uniforms.pace.value = +!still;
    this.last.x = Infinity;
  }

  stands = new Vector3();
  home = new Matrix4();

  looked(camera: Camera): boolean {
    const eye = this.eye;
    const at = this.stands.copy(camera.position);
    const ahead = camera.getWorldDirection(this.ahead);
    const p = camera.projectionMatrix.elements;
    const corner = Math.atan(Math.hypot(1 / p[0]!, 1 / p[5]!));
    this.root.updateWorldMatrix(true, false);
    at.applyMatrix4(this.home.copy(this.root.matrixWorld).invert());
    ahead.transformDirection(this.home);
    if (
      Math.hypot(at.x - eye.x, at.y - eye.y, at.z - eye.z) < LOOK_SLACK.move &&
      ahead.x * eye.dx + ahead.y * eye.dy + ahead.z * eye.dz > Math.cos(LOOK_SLACK.turn) &&
      Math.abs(corner - eye.corner) < 1e-3
    ) {
      return false;
    }
    Object.assign(eye, { x: at.x, y: at.y, z: at.z, dx: ahead.x, dy: ahead.y, dz: ahead.z, corner });
    return true;
  }

  update(now: number, at: { x: number; y: number; z: number }, hour = 12, camera?: Camera): void {
    const { day, night } = dayNight(hour);
    const last = this.last;
    this.light.set(day, night);
    for (const uniforms of this.shared) uniforms.now.value = now % 7200;
    let baskets = 0;
    for (const limit of this.baskets) baskets += limit();
    const basketsMoved = Math.abs(baskets - last.baskets) > 0.5 && Math.abs(now - last.at) >= BASKET_WAIT;
    const turned = !!camera && this.looked(camera);
    if (
      !basketsMoved &&
      !turned &&
      Math.hypot(at.x - last.x, at.y - last.y, at.z - last.z) < MOVE &&
      day > 0 == last.day > 0 &&
      night > 0 == last.night > 0
    ) {
      return;
    }
    Object.assign(last, { x: at.x, y: at.y, z: at.z, day, night, baskets, at: now });
    for (const { mesh, data, index, reach } of this.parts) {
      const count = cull(
        data,
        {
          ...last,
          range: this.reach.range + MOVE,
          density: this.reach.density * (this.still ? CALM_DENSITY : 1),
          limits: this.limits.get(data),
          view: camera && { ...this.eye, slack: CULL_SLACK, reach },
        },
        index.array as Uint16Array | Uint32Array,
      );
      mesh.visible = count > 0;
      mesh.geometry.setDrawRange(0, count);
      index.clearUpdateRanges();
      index.addUpdateRange(0, count);
      index.needsUpdate = true;
    }
  }

  dispose(): void {
    this.root.removeFromParent();
    for (const { mesh } of this.parts) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    for (const texture of this.textures) {
      texture.dispose();
      (texture.image as { close?: () => void } | null)?.close?.();
    }
    this.parts.length = this.textures.length = 0;
  }

  add(kind: 'solid' | 'light' | 'glow', part: MapFxPart, curves: DataTexture, sheet: Texture): void {
    const rows = Math.ceil(part.instances / 100);
    const things = new Float32Array(rows * 100 * 10 * 4);
    things.set(part.inst);
    const thingsTexture = dataTexture(things, 1e3, rows, FloatType);
    const uniforms: SharedUniforms = {
      things: { value: thingsTexture },
      curves: { value: curves },
      now: { value: 0 },
      pace: { value: +!this.still },
      dayNight: { value: this.light },
      sheet: { value: sheet },
    };
    this.textures.push(thingsTexture, sheet);
    if (!this.textures.includes(curves)) this.textures.push(curves);
    this.shared.push(uniforms);
    const geometry = new BufferGeometry();
    const index = new BufferAttribute(
      part.vertices > 65535 ? new Uint32Array(part.index.length) : new Uint16Array(part.index.length),
      1,
    ).setUsage(DynamicDrawUsage);
    let material: Material;
    geometry.setAttribute('position', new BufferAttribute(part.pos, 3));
    geometry.setAttribute('uv', new BufferAttribute(part.uv, 2));
    geometry.setAttribute('col', new BufferAttribute(part.col, 4, true));
    geometry.setAttribute('of', new BufferAttribute(part.of, 1));
    geometry.setIndex(index);
    geometry.setDrawRange(0, 0);
    const seam = dressSeam.patch;
    if (kind !== 'solid') {
      sheet.colorSpace = '';
      const shader = new ShaderMaterial({
        name: `mapfx-${kind}`,
        glslVersion: GLSL3,
        defines: kind === 'light' ? { MULTIPLIES: '' } : {},
        vertexShader: MAPFX_VERTEX,
        fragmentShader: MAPFX_FRAGMENT,
        side: 2,
        transparent: true,
        depthWrite: false,
        forceSinglePass: true,
        fog: true,
        toneMapped: false,
        blending: 5,
        blendEquation: 100,
        blendSrc: kind === 'light' ? 208 : 201,
        blendDst: kind === 'light' ? 201 : 205,
        uniforms: {
          ...UniformsUtils.clone(UniformsLib.fog),
          ...uniforms,
          switches: { value: this.switches },
          quiet: { value: this.quiet },
          sheetWidth: { value: (sheet.image as { width: number }).width },
        },
      });
      material = shader;
      seam?.glow(shader);
    } else {
      sheet.colorSpace = SRGBColorSpace;
      if (!part.nrm || !part.morph) throw Error('mapfx: solid parts without normals');
      geometry.setAttribute('normal', new BufferAttribute(part.nrm, 3, true));
      geometry.setAttribute('morph', new BufferAttribute(part.morph, 1));
      const lambert = new MeshLambertMaterial({ name: 'mapfx-solid', side: 2, alphaTest: 0.5, forceSinglePass: true });
      lambert.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', SOLID_CHUNKS.head)
          .replace('#include <beginnormal_vertex>', SOLID_CHUNKS.normal)
          .replace('#include <begin_vertex>', SOLID_CHUNKS.position);
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', SOLID_CHUNKS.fragmentHead)
          .replace('#include <map_fragment>', SOLID_CHUNKS.map);
      };
      lambert.customProgramCacheKey = () => 'mapfx-solid';
      seeThrough(lambert);
      seam?.lit(lambert, 'cloth');
      material = lambert;
    }
    const mesh = new Mesh(geometry, material);
    mesh.name = `mapfx-${kind}`;
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    if (kind !== 'solid') mesh.renderOrder = kind === 'glow' ? 700 : 699;
    this.root.add(mesh);
    this.parts.push({ mesh, data: part, index, reach: reachOf(part, curves.image.data as Uint16Array) });
  }
}

function dataTexture(
  data: Float32Array | Uint16Array,
  width: number,
  height: number,
  type: TextureDataType,
): DataTexture {
  const texture = new DataTexture(data, width, height, RGBAFormat, type);
  texture.minFilter = texture.magFilter = NearestFilter;
  texture.needsUpdate = true;
  return texture;
}

export async function loadMapFx(
  mapId: number,
  entry: { file: string; sheets: string[] },
  { base, quality, signal }: { base: string; quality: Quality; signal?: AbortSignal },
): Promise<MapFx> {
  const get = async (name: string): Promise<Response> => {
    const response = await fetch(base + name, { signal });
    if (!response.ok) throw Error(`mapfx: ${name}: ${response.status}`);
    return response;
  };
  const picture = async (name: string): Promise<Texture> => {
    const texture = new Texture(
      await createImageBitmap(await (await get(name)).blob(), {
        premultiplyAlpha: 'none',
        colorSpaceConversion: 'none',
      }),
    );
    texture.flipY = false;
    texture.generateMipmaps = false;
    texture.minFilter = texture.magFilter = LinearFilter;
    texture.wrapS = texture.wrapT = ClampToEdgeWrapping;
    texture.needsUpdate = true;
    return texture;
  };
  const [file, ...sheets] = (await Promise.all([
    get(entry.file)
      .then((r) => r.arrayBuffer())
      .then(gunzipIfNeeded)
      .then(parseMapFx),
    ...entry.sheets.map(async (name) => [name, await picture(name)] as const),
  ])) as [unknown, ...(readonly [string, Texture])[]];
  const parsed = file as MapFxFile;
  const fx = new MapFx(mapId, quality);
  const curves = dataTexture(parsed.rows, 64, parsed.rowCount, HalfFloatType);
  for (const kind of ['solid', 'light', 'glow'] as const) {
    const part = parsed[kind];
    if (!part) continue;
    const sheet = sheets.find(([name]) => name === part.sheet)?.[1] ?? (await picture(part.sheet));
    fx.add(kind, kind === 'glow' && dressSeam.patch ? (moreLamps(mapId, part as never) as unknown as MapFxPart) : part, curves, sheet);
  }
  return fx;
}
