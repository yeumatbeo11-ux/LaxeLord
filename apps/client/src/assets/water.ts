import {
  ClampToEdgeWrapping,
  CubeCamera,
  DataArrayTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix3,
  RedFormat,
  RepeatWrapping,
  RGBAFormat,
  RGFormat,
  Scene,
  Vector2,
  Vector3,
  WebGLCubeRenderTarget,
  type AnyPixelFormat,
  type CubeTexture,
  type Material,
  type Object3D,
  type Quaternion,
  type WebGLRenderer,
} from "three";
import type { Fetcher } from "./fetcher.js";
import { WATER_PICTURES, type WaterLayers } from "./manifest.js";

const FRAMES = 30;
const SIDE = 128;
const ACROSS = 6;
const DETAILS = 4;
const FADE_IN_MS = 1200;

export function frameAt(seconds: number, period: number, blend: boolean, out = new Vector3()): Vector3 {
  const position = (((seconds / period) % 1) + 1) % 1 * FRAMES;
  const frame = Math.min(29, Math.floor(position));
  return out.set(frame, (frame + 1) % FRAMES, blend ? position - frame : 0);
}

export function swellAt(seconds: number, [width, height, wide, tall, period]: number[], out = new Vector2()): Vector2 {
  if (!period || wide === undefined || tall === undefined) return out.set(1, 1);
  const t = Math.abs(((((seconds / period) % 1) + 1) % 1) * 2 - 1);
  const ease = 1 - t * t * (3 - 2 * t);
  return out.set(1 + (wide / width! - 1) * ease, 1 + (tall / height! - 1) * ease);
}

export function uvMatrix([width, height]: number[], spanU: number, spanV: number, angle: number, shiftU = 0, shiftV = 0): Matrix3 {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const u = spanU / width!;
  const v = spanV / height!;
  return new Matrix3().set(cos * u, -sin * v, 0.5 + shiftU - 0.5 * (cos * u - sin * v), sin * u, cos * v, 0.5 + shiftV - 0.5 * (sin * u + cos * v), 0, 0, 1);
}

const readPixels = async (bytes: ArrayBuffer): Promise<ImageData> => {
  const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/webp" }), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  const { width, height } = bitmap;
  const context = Object.assign(document.createElement("canvas"), { width, height }).getContext("2d", { willReadFrequently: true });
  if (!context) throw Error("no canvas");
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return context.getImageData(0, 0, width, height);
};

function unpackSheet(
  image: ImageData,
  frames: number,
  across: number,
  width: number,
  height: number,
  cellHeight: number,
  channels: { y: number; channel: number }[],
): Uint8Array {
  if (image.width !== across * width || image.height !== Math.ceil(frames / across) * cellHeight) throw Error(`water: a picture of ${image.width} x ${image.height}`);
  const size = channels.length;
  const out = new Uint8Array(frames * width * height * size);
  for (let frame = 0, o = 0; frame < frames; frame++) {
    for (let row = 0; row < height; row++) {
      for (let column = 0; column < width; column++) {
        for (const { y, channel } of channels) {
          out[o++] = image.data[((Math.floor(frame / across) * cellHeight + y + row) * image.width + (frame % across) * width + column) * 4 + channel]!;
        }
      }
    }
  }
  return out;
}

function layerTexture(data: Uint8Array, side: number, layers: number, format: AnyPixelFormat, anisotropy: number): DataArrayTexture {
  const texture = new DataArrayTexture(data, side, side, layers);
  texture.format = format;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.unpackAlignment = 1;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

export class WaterPictures {
  fetcher: Fetcher;
  base: string;
  anisotropy: number;
  now: () => number;
  warn: (what: string, error: unknown) => void;
  read: (bytes: ArrayBuffer) => Promise<ImageData>;
  glow: { value: DataArrayTexture | null } = { value: null };
  bump: { value: DataArrayTexture | null } = { value: null };
  detail: { value: DataArrayTexture | null } = { value: null };
  since = Infinity;
  asked = 0;

  constructor(
    fetcher: Fetcher,
    base: string,
    anisotropy: number,
    now: () => number,
    warn: (what: string, error: unknown) => void,
    read: (bytes: ArrayBuffer) => Promise<ImageData> = readPixels,
  ) {
    this.fetcher = fetcher;
    this.base = base;
    this.anisotropy = anisotropy;
    this.now = now;
    this.warn = warn;
    this.read = read;
  }

  want(level: number): void {
    if (level > 0 && this.asked < 1) {
      this.asked = 1;
      Promise.all([this.get(WATER_PICTURES.glow), this.get(WATER_PICTURES.detail)])
        .then(([glow, detail]) => {
          const shine = unpackSheet(glow, FRAMES, ACROSS, SIDE, SIDE, SIDE, [{ y: 0, channel: 0 }]);
          if (shine.reduce((sum, value) => sum + value, 0) / shine.length > 40) throw Error("the browser does not let its pictures be read");
          this.glow.value = layerTexture(shine, SIDE, FRAMES, RedFormat, this.anisotropy);
          this.detail.value = layerTexture(
            unpackSheet(detail, DETAILS, DETAILS, SIDE, SIDE, SIDE, [0, 1, 2, 3].map((channel) => ({ y: 0, channel }))),
            SIDE,
            DETAILS,
            RGBAFormat,
            this.anisotropy,
          );
          this.since = this.now();
        })
        .catch((error) => {
          this.warn("water stands still", error);
        });
    }
    if (level > 1 && this.asked < 2) {
      this.asked = 2;
      this.get(WATER_PICTURES.bump)
        .then((bump) => {
          this.bump.value = layerTexture(
            unpackSheet(bump, FRAMES, ACROSS, SIDE / 2, SIDE / 2, SIDE, [
              { y: 0, channel: 0 },
              { y: SIDE / 2, channel: 0 },
            ]),
            SIDE / 2,
            FRAMES,
            RGFormat,
            this.anisotropy,
          );
        })
        .catch((error) => {
          this.warn("no ripples", error);
        });
    }
  }

  bytes(): number {
    let total = 0;
    for (const { value } of [this.glow, this.bump, this.detail]) total += value ? Math.round((value.image.data!.byteLength * 4) / 3) : 0;
    return total;
  }

  async get(file: string): Promise<ImageData> {
    return await this.read(await this.fetcher.bytes(this.base + file));
  }
}

const WATER_HEAD = `
uniform mediump sampler2DArray waGlow; uniform mediump sampler2DArray waDetail; uniform mediump sampler2DArray waBump; uniform mediump samplerCube waSky;
uniform float waReady; uniform float waRippled; uniform float waPicture; uniform vec3 waFrame; uniform vec3 waRipple; varying vec4 vWaA; varying vec4 vWaB; varying vec3 vWaAt;`;

const TO_GAMMA = "vec3( 1.0 / 2.2 )";

type WaterKind = "sea" | "pond" | "plain";

const kindOf = ({ mirror, base }: WaterLayers): WaterKind => (mirror ? (base[0]! >= 100 ? "sea" : "pond") : "plain");

const FRESNEL: Record<"sea" | "pond", string> = {
  sea: "min( pow( 1.0 - abs( waEye.y ), 5.0 ) * 0.97963 + 0.02037, 1.0 ) * 0.7 + 0.3",
  pond: "pow( 1.0 - abs( waEye.y ), 5.0 ) * 0.35 + 0.2",
};

const waterColor = (level: number, kind: WaterKind, mirror: boolean): string => `
vec4 waFile = texture2D( map, vWaA.xy ), waTint = vec4( 1.0 );
#if defined( USE_COLOR_ALPHA )
  waTint = vColor;
#elif defined( USE_COLOR )
  waTint.rgb = vColor;
#endif
vec4 waStill = waFile * waTint;
vec3 waBase = pow( waFile.rgb, ${TO_GAMMA} ), waOver = pow( waTint.rgb, ${TO_GAMMA} ), waSecond = texture( waDetail, vec3( vWaA.zw, waPicture ) ).rgb;
float waShine = texture( waGlow, vec3( vWaB.xy, waFrame.x ) ).r;
${level > 1 ? "waShine = mix( waShine, texture( waGlow, vec3( vWaB.xy, waFrame.y ) ).r, waFrame.z );" : ""}
${
  kind === "plain"
    ? `
vec3 waColor = waBase * waOver * waSecond * 2.0 + waShine;`
    : kind === "sea"
      ? `
vec3 waColor = ( waBase * waSecond + waShine ) * waOver;`
      : `
vec3 waColor = ( waBase * mix( vec3( 1.0 ), waSecond * 2.0, 0.25 ) + waShine ) * waOver;`
}
float waSolid = ${kind === "sea" && mirror ? "waTint.a" : "waStill.a"};
${
  kind !== "plain" && mirror
    ? `// WaterEffect.fx, technique Water_Effect_Reflection. The mirror holds the sky only.
vec3 waEye = normalize( cameraPosition - vWaAt );
vec3 waWay = vec3( -waEye.x, abs( waEye.y ), -waEye.z );
${
  level > 1
    ? `vec2 waBend = ( mix( texture( waBump, vec3( vWaB.zw, waRipple.x ) ).rg, texture( waBump, vec3( vWaB.zw, waRipple.y ) ).rg, waRipple.z ) - 0.5 ) * waRippled;
waWay += ( normalize( vec3( -waEye.z, 0.0, waEye.x ) + 1e-5 ) * waBend.x * 0.06 + vec3( 0.0, 0.034, 0.0 ) * waBend.y ) * 2.0;`
    : ""
}
waWay.y = max( waWay.y, 0.0 );
vec3 waSeen = pow( textureCube( waSky, waWay ).rgb, ${TO_GAMMA} );
${kind === "pond" ? "waSeen = dot( waSeen, vec3( 0.3, 0.6, 0.1 ) ) * mix( vec3( 1.0 ), waBase * 1.4, 0.7 );" : ""}
waColor = mix( waColor, waSeen, ${FRESNEL[kind]} );`
    : ""
}
diffuseColor *= mix( waStill, vec4( pow( clamp( waColor, 0.0, 1.0 ), vec3( 2.2 ) ), waSolid ), waReady );`;

interface WaterPart {
  material: Material;
  layers: WaterLayers;
  mirror: boolean;
  frame: Vector3;
  ripple: Vector3;
  swell: Vector2;
  ready: { value: number };
}

export class Water {
  pictures: WaterPictures;
  level: number;
  mirror: boolean;
  parts: WaterPart[] = [];
  rippled = { value: 0 };
  sky: { value: CubeTexture | null } = { value: null };
  target: WebGLCubeRenderTarget | null = null;
  stale = false;

  constructor(pictures: WaterPictures, level: number, mirror: boolean) {
    this.pictures = pictures;
    this.level = level;
    this.mirror = mirror;
  }

  add(material: Material, layers: WaterLayers): void {
    const { base, detail, glow, bump } = layers;
    const { pictures } = this;
    const mirror = this.mirror && layers.mirror;
    const kind = kindOf(layers);
    const part: WaterPart = { material, layers, mirror, frame: new Vector3(), ripple: new Vector3(), swell: new Vector2(1, 1), ready: { value: 0 } };
    this.parts.push(part);
    const shaderUniforms = {
      waGlow: pictures.glow,
      waDetail: pictures.detail,
      waBump: pictures.bump,
      waSky: this.sky,
      waReady: part.ready,
      waRippled: this.rippled,
      waPicture: { value: detail[0] },
      waFrame: { value: part.frame },
      waRipple: { value: part.ripple },
      waSwell: { value: part.swell },
      waToDetail: { value: uvMatrix(base, detail[1]!, detail[2]!, detail[3]!, detail[4], detail[5]) },
      waToGlow: { value: uvMatrix(base, glow[0]!, glow[1]!, glow[2]!) },
      waToBump: { value: uvMatrix(base, bump[0]!, bump[1]!, bump[2]!) },
    };
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, shaderUniforms);
      if (this.level !== 0) {
        shader.vertexShader = shader.vertexShader
          .replace(
            "#include <common>",
            `#include <common>
uniform vec2 waSwell; uniform mat3 waToDetail; uniform mat3 waToGlow; uniform mat3 waToBump; varying vec4 vWaA; varying vec4 vWaB; varying vec3 vWaAt;`,
          )
          .replace(
            "#include <project_vertex>",
            `#include <project_vertex>
          vec3 waUv = vec3( vMapUv, 1.0 );                       // the files hold them packed
          vWaA = vec4( ( waUv.xy - 0.5 ) * waSwell + 0.5, ( waToDetail * waUv ).xy ); vWaB = vec4( ( waToGlow * waUv ).xy, ( waToBump * waUv ).xy ); vWaAt = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;`,
          );
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <common>", `#include <common>${WATER_HEAD}`)
          .replace("#include <map_fragment>", "")
          .replace("#include <color_fragment>", waterColor(this.level, kind, mirror));
      }
    };
    material.customProgramCacheKey = () => (this.level === 0 ? "water still" : `water ${this.level} ${kind}${mirror ? " mirror" : ""}`);
  }

  tune(level: number): void {
    if (level !== this.level) {
      this.level = level;
      for (const { material } of this.parts) material.needsUpdate = true;
    }
  }

  update(seconds: number, nowMs: number, calm: boolean): void {
    const time = calm ? 0 : seconds;
    const blend = this.level > 1;
    const ready = Math.min(1, Math.max(0, (nowMs - this.pictures.since) / FADE_IN_MS));
    this.rippled.value = +!!this.pictures.bump.value;
    for (const { layers, mirror, frame, ripple, swell, ready: shown } of this.parts) {
      frameAt(time, layers.glow[3]!, blend, frame);
      frameAt(time, layers.bump[3]!, blend, ripple);
      swellAt(time, layers.base, swell);
      shown.value = mirror && !this.sky.value ? 0 : ready;
    }
  }

  get wantsSky(): boolean {
    return this.level > 0 && (!this.sky.value || this.stale) && this.parts.some((part) => part.mirror);
  }

  mirrorSky(renderer: WebGLRenderer, sky: Object3D, billboards: Object3D[], turn: Quaternion | null, size = 128): void {
    const scene = new Scene();
    const copy = sky.clone();
    copy.position.set(0, 0, 0);
    if (turn) scene.quaternion.copy(turn);
    sky.traverse((child) => {
      if (billboards.includes(child)) copy.getObjectByName(child.name)?.lookAt(0, 0, 0);
    });
    scene.add(copy);
    this.target ??= new WebGLCubeRenderTarget(size, { generateMipmaps: false, minFilter: LinearFilter, wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping });
    const camera = new CubeCamera(0.1, 1e4, this.target);
    scene.add(camera);
    camera.update(renderer, scene);
    this.sky.value = this.target.texture;
    this.stale = false;
  }

  skyChanged(): void {
    this.stale = true;
  }

  forget(): void {
    this.sky.value = null;
  }

  dispose(): void {
    this.target?.dispose();
    this.target = null;
    this.sky.value = null;
  }
}
