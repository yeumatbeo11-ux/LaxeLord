import {
  AdditiveBlending,
  Color,
  CustomBlending,
  DoubleSide,
  FrontSide,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  NormalBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  SRGBColorSpace,
  Vector2,
  type Object3D,
  type Texture,
  type WebGLProgramParametersWithUniforms,
} from "three";
import { dressSeam } from "../app/seam.js";
import type { GlowLayers, MaterialExtras } from "./manifest.js";

export interface SeamPatch {
  lit(material: Material, kind: "ground" | "prop" | "actor", baked?: boolean): void;
  water(material: Material): void;
  sky(material: Material, sky: SkyLook, cylinder: boolean): void;
  glow?(...args: unknown[]): unknown;
  dress(object: Object3D): void;
  player?(target: unknown): void;
}

export interface SkyLook {
  mul: { value: Color };
  show: { value: number };
}

export const seam = (): SeamPatch | null => dressSeam.patch as SeamPatch | null;

export interface GltfMaterial {
  name?: string;
  doubleSided?: boolean;
  alphaMode?: string;
  alphaCutoff?: number;
  extras?: unknown;
  pbrMetallicRoughness?: { baseColorFactor?: number[]; baseColorTexture?: { index: number } };
}

export type LaxeMaterial = MeshBasicMaterial | MeshLambertMaterial;

export class LayeredMaterial extends MeshLambertMaterial {
  glow: Texture | null = null;
  veil: Texture | null = null;
  gain = 1;
  own = 0;
  speed = new Vector2();
  shift = { value: new Vector2() };

  static of(base: MeshLambertMaterial, { veil, own }: GlowLayers, textures: { glow: Texture | null; veil: Texture | null }): LayeredMaterial {
    const material = new LayeredMaterial();
    MeshLambertMaterial.prototype.copy.call(material, base);
    material.glow = textures.glow;
    if (veil && textures.veil) {
      material.veil = textures.veil;
      material.gain = veil.gain;
      material.speed.fromArray(veil.speed);
    }
    if (own) material.own = Math.max(...own);
    return material;
  }

  override copy(source: LayeredMaterial): this {
    super.copy(source);
    this.glow = source.glow;
    this.veil = source.veil;
    this.gain = source.gain;
    this.own = source.own;
    this.speed.copy(source.speed);
    return this;
  }

  override onBeforeRender(): void {
    if (!this.veil) return;
    const seconds = performance.now() / 1e3;
    this.shift.value.set((this.speed.x * seconds) % 1, (this.speed.y * seconds) % 1);
  }

  override onBeforeCompile(shader: WebGLProgramParametersWithUniforms): void {
    if (!this.map) return;
    const { glow, veil } = this;
    let head = "";
    let tail = "";
    if (veil) {
      Object.assign(shader.uniforms, { veil: { value: veil }, veilShift: this.shift });
      head += `uniform sampler2D veil;
uniform vec2 veilShift;
`;
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <map_fragment>",
        `#include <map_fragment>
diffuseColor.rgb *= pow(texture2D(veil, vMapUv + veilShift).rgb * ${this.gain.toFixed(1)}, vec3(2.2));`,
      );
    }
    if (this.own > 0) {
      tail += `
gl_FragColor.rgb = max(gl_FragColor.rgb, diffuseColor.rgb * ${(this.own ** 2.2).toFixed(4)});`;
    }
    if (glow) {
      shader.uniforms.glow = { value: glow };
      head += `uniform sampler2D glow;
`;
      tail += `
gl_FragColor.rgb += texture2D(glow, vMapUv).rgb;`;
    }
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
${head}`,
      )
      .replace("#include <opaque_fragment>", `#include <opaque_fragment>${tail}`);
  }

  override customProgramCacheKey(): string {
    return `layers${this.glow ? " glow" : ""}${this.veil ? ` veil ${this.gain}` : ""}${this.own ? ` own ${this.own}` : ""}${this.map ? "" : " bare"}`;
  }
}

export function makeMaterial(json: GltfMaterial, extras: MaterialExtras, map: Texture | null): LaxeMaterial {
  const material = new (extras.unlit || extras.lightMapTexture !== undefined ? MeshBasicMaterial : MeshLambertMaterial)();
  const [r = 1, g = 1, b = 1, a = 1] = json.pbrMetallicRoughness?.baseColorFactor ?? [];
  material.name = json.name ?? "";
  material.color.setRGB(r, g, b, SRGBColorSpace);
  material.opacity = a;
  material.map = map;
  material.side = json.doubleSided ? DoubleSide : FrontSide;
  material.forceSinglePass = true;
  if (json.alphaMode === "MASK") material.alphaTest = json.alphaCutoff ?? 0.5;
  if (json.alphaMode === "BLEND") {
    material.transparent = true;
    material.depthWrite = false;
  }
  const mist = extras.layer === 1 && json.name?.startsWith("mistforest_");
  if (extras.layer === 1) {
    material.depthWrite = !mist;
    material.polygonOffset = true;
    material.polygonOffsetFactor = mist ? -2 : -1;
    material.polygonOffsetUnits = mist ? -8 : -4;
  }
  if (extras.layer === 2) {
    material.transparent = true;
    material.depthWrite = false;
    material.polygonOffset = true;
    material.polygonOffsetFactor = -1;
    material.polygonOffsetUnits = -4;
  }
  if (extras.additive) {
    material.blending = AdditiveBlending;
    material.transparent = true;
    material.depthWrite = false;
  }
  return material;
}

export const isLawn = ({ name = "", alphaMode }: GltfMaterial): boolean => alphaMode === "MASK" && name.includes("p_grass_zan");

export function lowestCut(object: Object3D): number {
  let cut = Infinity;
  object.traverse((child) => {
    if (child instanceof Mesh && layerOf(child.material as Material) === 2) cut = Math.min(cut, (child.material as Material).alphaTest);
  });
  return cut;
}

export const layerOf = (material: Material): number | undefined => (material.userData as { layer?: number }).layer;

export function softLawn(material: Material): void {
  const { onBeforeCompile, customProgramCacheKey } = material;
  const baseKey = customProgramCacheKey.call(material);
  material.alphaTest = 0;
  material.onBeforeCompile = (shader, renderer) => {
    onBeforeCompile.call(material, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <alphatest_fragment>",
      `diffuseColor.a = smoothstep(0.1, 0.6, diffuseColor.a);
if (diffuseColor.a <= 0.0) discard;
#include <alphatest_fragment>`,
    );
  };
  material.customProgramCacheKey = () => `${baseKey} lawn`;
}

export function keepAlpha(material: Material): void {
  if (material.transparent && material.blending === NormalBlending) {
    material.transparent = false;
    material.blending = CustomBlending;
    material.blendSrcAlpha = OneFactor;
    material.blendDstAlpha = OneMinusSrcAlphaFactor;
  }
}

const bakedLights = new WeakMap<Material, Texture>();

export const bakedLightOf = (material: Material): Texture | undefined => bakedLights.get(material);

export function cloneMaterial<M extends Material>(material: M): M {
  const copy = material.clone() as M;
  const baked = bakedLights.get(material);
  if (baked) bakeLight(copy, baked);
  return copy;
}

export function bakeLight(material: Material, light: Texture): void {
  bakedLights.set(material, light);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.bakedLight = { value: light };
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
#ifndef USE_UV1
attribute vec2 uv1;
#endif
varying vec2 vBakedUv;`,
      )
      .replace(
        "#include <uv_vertex>",
        `#include <uv_vertex>
vBakedUv = uv1;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
uniform sampler2D bakedLight;
varying vec2 vBakedUv;`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
diffuseColor.rgb *= pow(texture2D(bakedLight, vBakedUv).rgb * 2.0, vec3(2.2));`,
      );
  };
  material.customProgramCacheKey = () => "baked-light";
}

export function skyMaterial(material: LaxeMaterial): void {
  material.fog = false;
  material.transparent = true;
  material.depthWrite = false;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      "#include <project_vertex>",
      `#include <project_vertex>
gl_Position.z = gl_Position.w * 0.999999;`,
    );
  };
  material.customProgramCacheKey = () => "sky";
}
