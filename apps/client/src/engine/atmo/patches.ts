import { Color, CustomBlending, Matrix4, OneMinusSrcAlphaFactor, SrcAlphaFactor, Vector2, Vector3, Vector4, ZeroFactor } from "three";
import type { Material, ShaderMaterial, Texture, WebGLProgramParametersWithUniforms } from "three";
import { seaSeam } from "../../app/seam.js";
import { GLOW_LINE, glowUniform } from "./glow.js";

const sixteen = <T>(make: () => T): T[] => Array.from({ length: 16 }, make);

export const SHARED_UNIFORMS = {
  atStir: seaSeam,
  atmo: { value: 1 },
  atCam: { value: new Matrix4() },
  atTime: { value: 0 },
  atSunDir: { value: new Vector3(0, 1, 0) },
  atSun: { value: new Color() },
  atSky: { value: new Color() },
  atGround: { value: new Color() },
  atZenith: { value: new Color() },
  atHorizon: { value: new Color() },
  atOpt: { value: new Vector4(1, 1, 0.55, 1) },
  atShade: { value: new Vector4(9, 1, 1, 0) },
  atIndoor: { value: 0 },
  atNear: { value: null as Texture | null },
  atFar: { value: null as Texture | null },
  atActors: { value: null as Texture | null },
  atLampMap: { value: null as Texture | null },
  atNearM: { value: new Matrix4() },
  atFarM: { value: new Matrix4() },
  atActorsM: { value: new Matrix4() },
  atLampM: { value: new Matrix4() },
  atTexel: { value: new Vector3() },
  atPixel: { value: new Vector4() },
  atLamp: { value: sixteen(() => new Vector4()) },
  atLampC: { value: sixteen(() => new Color()) },
  atLamps: { value: 0 },
  atFog: { value: new Vector2(60, 140) },
  atFogC: { value: new Color() },
  atFogSun: { value: new Color() },
  atHaze: { value: new Vector3(0, 12, 0) },
};

export const SHADOW_GLSL = `
uniform highp sampler2DShadow atNear; uniform highp sampler2DShadow atFar; uniform highp sampler2DShadow atActors;
uniform mat4 atNearM; uniform mat4 atFarM; uniform mat4 atActorsM; uniform vec3 atTexel; uniform vec4 atPixel; uniform vec4 atShade;
float atSoft(highp sampler2DShadow m, vec3 c, float px, float r) {
  float s = texture(m, c);
  if (atShade.x < 4.) return s;
  vec2 d = vec2(px * r);
  s += texture(m, vec3(c.xy + d * vec2(1., .35), c.z)) + texture(m, vec3(c.xy + d * vec2(-.35, 1.), c.z)) + texture(m, vec3(c.xy + d * vec2(-1., -.35), c.z)) + texture(m, vec3(c.xy + d * vec2(.35, -1.), c.z));
  if (atShade.x < 8.) return s / 5.;
  d *= 1.75;
  s += texture(m, vec3(c.xy + d * vec2(.8, .8), c.z)) + texture(m, vec3(c.xy + d * vec2(-.8, .8), c.z)) + texture(m, vec3(c.xy + d * vec2(-.8, -.8), c.z)) + texture(m, vec3(c.xy + d * vec2(.8, -.8), c.z));
  return s / 9.;
}
float atEdge(vec3 c) { vec2 e = abs(c.xy - .5) * 2.; float m = max(max(e.x, e.y), abs(c.z - .5) * 2.); return 1. - smoothstep(.86, .98, m); }
/** 1 = in the light. The still world comes from two maps that are kept, whoever moves from a small one made every picture. */
float atShadow(vec3 p, vec3 n) {
  const vec3 bias = vec3(0., 0., .0005);
  vec3 c = (atNearM * vec4(p + n * atTexel.x * 1.6, 1.)).xyz - bias; float k = atEdge(c), s = 1.;
  if (k < 1. && atShade.y > .5) { vec3 f = (atFarM * vec4(p + n * atTexel.y * 1.6, 1.)).xyz - bias; float e = atEdge(f); if (e > 0.) s = mix(1., atSoft(atFar, f, atPixel.y, 1.), e); }
  if (k > 0.) s = mix(s, atSoft(atNear, c, atPixel.x, 1.3), k);
  if (atShade.z > .5) { vec3 a = (atActorsM * vec4(p + n * atTexel.z * 1.8, 1.)).xyz - bias; float e = atEdge(a); if (e > 0. && s > 0.) s = min(s, mix(1., atSoft(atActors, a, atPixel.z, 1.2), e)); }
  return s;
}`;

const VIEW_VARYING = `varying vec3 vAtView;`;

const COMMON = `
uniform float atmo; uniform mat4 atCam; uniform float atTime; uniform vec3 atSunDir; uniform vec3 atSun; uniform vec3 atSky; uniform vec3 atGround; uniform vec3 atZenith; uniform vec3 atHorizon;
uniform vec4 atOpt; uniform float atIndoor; uniform vec4 atLamp[16]; uniform vec3 atLampC[16]; uniform int atLamps;
uniform highp sampler2DShadow atLampMap; uniform mat4 atLampM;
uniform vec2 atFog; uniform vec3 atFogC; uniform vec3 atFogSun; uniform vec3 atHaze;
${VIEW_VARYING} vec3 atBaked = vec3(1.);
${SHADOW_GLSL}
float atClouds(vec2 p) { // slow, wide patches of shade
  p = p * .021 + atTime * vec2(.011, .006);
  float a = sin(p.x * 1.7 + sin(p.y * 1.3 + 1.7) * 1.4) * sin(p.y * 1.9 + sin(p.x * 1.1) * 1.6) + .45 * sin(p.x * 4.1 + p.y * 2.3 + sin(p.y * 3.7));
  return smoothstep(.05, .75, a);
}
vec3 atFogAt(vec3 v) { return mix(atFogC * .72, atFogSun, pow(max(dot(v, atSunDir), 0.), 6.) * .6); }
vec3 atMist(vec3 color, vec3 p, vec3 eye) {
  vec3 v = p - eye; float d = length(v); v /= max(d, .001);
  float f = clamp((d - atFog.x) / (atFog.y - atFog.x), 0., 1.); f *= f * (1.6 - .6 * f);
  float low = atHaze.x * (1. - exp(-d * .018)) * exp(-max(p.y - atHaze.z, 0.) / atHaze.y);   // lies in the hollows
  return mix(color, atFogAt(v), clamp(f + (1. - f) * low, 0., 1.));
}
vec3 atLampLight(vec3 p, vec3 n, float wrap) {
  vec3 sum = vec3(0.);
  for (int i = 0; i < 16; i++) {
    if (i >= atLamps) break;
    vec3 to = atLamp[i].xyz - p; float d2 = dot(to, to), r = atLamp[i].w;
    if (d2 > r * r) continue;
    float d = sqrt(d2), k = d2 / (r * r), fall = (1. - k * k) * (1. - k * k) / (1. + d2 * .16);
    float facing = clamp((dot(n, to / max(d, .01)) + wrap) / (1. + wrap), 0., 1.);
    if (i == 0 && atShade.w > 0. && facing > 0.) {
      vec4 c = atLampM * vec4(p + n * .05, 1.); c.xyz /= c.w;
      if (c.w > 0. && all(lessThan(abs(c.xyz - .5), vec3(.5)))) facing *= mix(1., atSoft(atLampMap, c.xyz, atPixel.w, 1.6), atShade.w);
    }
    sum += atLampC[i] * (fall * (.17 + .83 * facing));                              // the ground throws some of it back up
  }
  return sum;
}`;

export type LitKind = "ground" | "prop" | "actor" | "cloth";

const KIND_DEFINES: Record<LitKind, string> = {
  ground: `#define AT_GROUND`,
  prop: `#define AT_PROP`,
  actor: `#define AT_ACTOR`,
  cloth: `#define AT_CLOTH`,
};

const lighting = (lambert: boolean, glow: boolean): string => `
if (atmo > .5) {
  vec3 atP = (atCam * vec4(vAtView, 1.)).xyz, atEye = atCam[3].xyz, atV = normalize(atEye - atP);
  vec3 atN = ${lambert ? `normalize(mat3(atCam) * normal)` : `normalize(vAtNormal + vec3(0., 1e-5, 0.))`};
  ${lambert ? `` : `if (!gl_FrontFacing) atN = -atN;`}
  vec3 atA = atAlbedo;
  float atWrap = 0.;
  #if defined(AT_PROP) && defined(USE_ALPHATEST)
    atN = normalize(mix(atN, vec3(0., 1., 0.), .55)); atWrap = .35;                  // leaves are cards: lit as one crown, not card by card
  #endif
  #ifdef AT_CLOTH
    atWrap = .4;
  #endif
  float atNL = clamp((dot(atN, atSunDir) + atWrap) / (1. + atWrap), 0., 1.);
  vec3 atTint = vec3(1.);
  #ifdef AT_BAKED                                                                    // the painters' light: its colour and its variety stay, its fixed sun does not
    atTint = mix(vec3(1.), min(atBaked / 1.35, vec3(1.7)), atOpt.z);
  #endif
  float atLit = 1.;
  if (atIndoor < .5) {
    if (atNL > 0. || atWrap > 0.) atLit = mix(1., atShadow(atP, atN), atOpt.x);
    atLit *= 1. - .55 * atOpt.w * atClouds(atP.xz + atSunDir.xz * (atP.y / max(atSunDir.y, .2)));
  }
  vec3 atE = mix(atGround, atSky, atN.y * .5 + .5) + atSun * (atNL * atLit);
  #if defined(AT_PROP) && defined(USE_ALPHATEST)
    atE += atSun * atLit * pow(max(dot(-atV, atSunDir), 0.), 3.) * vec3(.75, .8, .3);   // the sun shines through the leaves
  #endif
  if (atIndoor > .5) { atE = atSky; atTint = atBaked; }
  outgoingLight = atA * (atE * atTint + atLampLight(atP, atN, atWrap * .5 + .12));
  #ifdef AT_ACTOR
    float atRim = pow(1. - clamp(dot(atN, atV), 0., 1.), 3.) * atOpt.y;                 // edge light: from the sun behind, a little from the sky
    float atBack = clamp(dot(-atV, atSunDir) * .6 + .5, 0., 1.);
    outgoingLight += (atA * .7 + .12) * atRim * (atSun * atLit * atBack * 2.3 + atSky * .8);
    outgoingLight += emissive;
  #endif
  ${glow ? GLOW_LINE : ``}
}
`;

const BAKED_LINE = `diffuseColor.rgb *= pow(texture2D(bakedLight, vBakedUv).rgb * 2.0, vec3(2.2));`;

type Shader = WebGLProgramParametersWithUniforms;

export function patchLit(shader: Shader, kind: LitKind, baked: boolean, glow: { value: Texture } | null = null): void {
  if (shader.fragmentShader.includes(VIEW_VARYING)) return;
  Object.assign(shader.uniforms, SHARED_UNIFORMS, glow && { atGlow: glow });
  const lambert = shader.fragmentShader.includes(`#define LAMBERT`) || shader.fragmentShader.includes(`#include <lights_lambert_fragment>`);
  shader.vertexShader = shader.vertexShader
    .replace(`#include <common>`, `#include <common>
varying vec3 vAtView;${lambert ? `` : `
varying vec3 vAtNormal;`}`)
    .replace(`#include <fog_vertex>`, `#include <fog_vertex>
vAtView = mvPosition.xyz;${lambert ? `` : `
      vec3 atNormal = normal;
      #ifdef USE_BATCHING
        atNormal = mat3(batchingMatrix) * atNormal;
      #endif
      vAtNormal = mat3(modelMatrix) * atNormal;`}`);
  let fragment = shader.fragmentShader;
  fragment = fragment.replace(`#include <common>`, `${KIND_DEFINES[kind]}
${baked ? `#define AT_BAKED
` : ``}${glow ? `uniform sampler2D atGlow;
` : ``}#include <common>
${COMMON}${lambert ? `` : `
varying vec3 vAtNormal;`}`);
  if (baked)
    fragment = fragment.replace(
      BAKED_LINE,
      `vec3 atPainted = pow(texture2D(bakedLight, vBakedUv).rgb * 2.0, vec3(2.2)); diffuseColor.rgb *= atPainted; atBaked = max(atPainted, vec3(.02));`,
    );
  fragment = fragment.replace(`#include <alphatest_fragment>`, `#include <alphatest_fragment>
diffuseColor = clamp(diffuseColor, vec4(0.), vec4(vec3(8.), 1.));
vec3 atAlbedo = diffuseColor.rgb / max(atBaked, vec3(.02));`);
  fragment = fragment.replace(`#include <opaque_fragment>`, `${lighting(lambert, glow !== null)}
#include <opaque_fragment>`);
  fragment = fragment.replace(`#include <fog_fragment>`, `if (atmo > .5) gl_FragColor.rgb = atMist(gl_FragColor.rgb, (atCam * vec4(vAtView, 1.)).xyz, atCam[3].xyz);
 else {
#include <fog_fragment>
}`);
  shader.fragmentShader = fragment;
}

const patched = new WeakSet<Material>();

export function lit<M extends Material>(material: M, kind: LitKind, baked = false): M {
  if (patched.has(material)) return material;
  patched.add(material);
  const { onBeforeCompile: before, customProgramCacheKey: cacheKey } = material;
  const key = cacheKey.call(material);
  const glow = glowUniform(material);
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    patchLit(shader, kind, baked, glow);
  };
  material.customProgramCacheKey = () => `${key} atmo-${kind}${baked ? ` baked` : ``}${glow ? ` glow` : ``}`;
  return material;
}

export function water<M extends Material>(material: M): M {
  if (patched.has(material)) return material;
  patched.add(material);
  const { onBeforeCompile: before, customProgramCacheKey: cacheKey } = material;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    if (shader.fragmentShader.includes(VIEW_VARYING)) return;
    Object.assign(shader.uniforms, SHARED_UNIFORMS);
    shader.vertexShader = shader.vertexShader
      .replace(`#include <common>`, `#include <common>
varying vec3 vAtView;`)
      .replace(`#include <fog_vertex>`, `#include <fog_vertex>
vAtView = mvPosition.xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace(`#include <common>`, `#include <common>
${COMMON}
uniform float atStir;
vec2 atWave(vec2 p, float t) {
  vec2 g = vec2(0.); float a = 1.; mat2 m = mat2(.8, .6, -.6, .8);
  for (int i = 0; i < 4; i++) { vec2 q = p + sin(p.yx * .9 + t * .7); g += a * m * cos(q * 1.7 + t * vec2(1.1, .9)); p = m * p * 1.93; a *= .55; t *= 1.25; }
  return g;
}`)
      .replace(`#include <opaque_fragment>`, `
if (atmo > .5) {
  vec3 p = (atCam * vec4(vAtView, 1.)).xyz, v = normalize(p - atCam[3].xyz); float d = length(p - atCam[3].xyz);
  vec2 w = atWave(p.xz * .55, atTime * 1.1 * atStir) * .06 / (1. + d * .03);
  vec3 n = normalize(vec3(-w.x, 1., -w.y)), r = reflect(v, n); r.y = abs(r.y);
  float fres = .03 + .97 * pow(1. - max(dot(-v, n), 0.), 5.), sun = atShadow(p, vec3(0., 1., 0.));
  vec3 sky = mix(mix(atHorizon, atFogAt(r), .5), atZenith, pow(r.y, .55));
  vec3 e = atSky + atSun * (.55 * sun * max(atSunDir.y, 0.)) + atLampLight(p, n, .3);
  vec3 body = diffuseColor.rgb * e;
  float glint = pow(max(dot(r, atSunDir), 0.), 380.) * 14. + pow(max(dot(r, atSunDir), 0.), 40.) * .35;
  outgoingLight = mix(body, sky, fres * .85) + atSun * glint * sun;
  for (int i = 0; i < 16; i++) { if (i >= atLamps) break; vec3 to = atLamp[i].xyz - p; float q = length(to); outgoingLight += atLampC[i] * pow(max(dot(r, to / q), 0.), 90.) * smoothstep(atLamp[i].w * 2.5, 0., q) * .8; }
  float atThin = clamp(diffuseColor.a, 0., 1.); diffuseColor.a = mix(atThin, 1., fres * min(1., atThin * 4.));       // at the shore the water thins out to nothing: so does its shine, else it ends in a hard line. Held in 0-1: on the horizon the card guesses it past the edge, and this picture does not cut that off: dark dashes
}
#include <opaque_fragment>${material.transparent ? `` : `
if (atmo > .5) gl_FragColor.a = .5;`}`)
      .replace(`#include <fog_fragment>`, `if (atmo > .5) gl_FragColor.rgb = atMist(gl_FragColor.rgb, (atCam * vec4(vAtView, 1.)).xyz, atCam[3].xyz);
 else {
#include <fog_fragment>
}`);
  };
  if (material.transparent)
    Object.assign(material, {
      blending: CustomBlending,
      blendSrc: SrcAlphaFactor,
      blendDst: OneMinusSrcAlphaFactor,
      blendSrcAlpha: ZeroFactor,
      blendDstAlpha: ZeroFactor,
    });
  material.customProgramCacheKey = () => `${cacheKey.call(material)} atmo-water`;
  return material;
}

export function sky<M extends Material>(material: M, tint: { mul: { value: Color }; show: { value: number } }, hills = false): M {
  if (patched.has(material)) return material;
  patched.add(material);
  const { onBeforeCompile: before, customProgramCacheKey: cacheKey } = material;
  const key = cacheKey.call(material);
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    Object.assign(shader.uniforms, {
      atmo: SHARED_UNIFORMS.atmo,
      atMul: tint.mul,
      atShow: tint.show,
      atFogC: SHARED_UNIFORMS.atFogC,
      atFogSun: SHARED_UNIFORMS.atFogSun,
      atSunDir: SHARED_UNIFORMS.atSunDir,
      atHaze: SHARED_UNIFORMS.atHaze,
    });
    shader.vertexShader = shader.vertexShader
      .replace(`#include <common>`, `#include <common>
varying vec3 vAtWay;`)
      .replace(`#include <project_vertex>`, `#include <project_vertex>
vAtWay = (modelMatrix * vec4(transformed, 1.)).xyz - cameraPosition;`);
    shader.fragmentShader = shader.fragmentShader
      .replace(`#include <common>`, `#include <common>
uniform float atmo; uniform vec3 atMul; uniform float atShow; uniform vec3 atFogC; uniform vec3 atFogSun; uniform vec3 atSunDir; uniform vec3 atHaze; varying vec3 vAtWay;`)
      .replace(`#include <opaque_fragment>`, `if (atmo > .5) { vec3 w = normalize(vAtWay); outgoingLight *= atMul; diffuseColor.a *= atShow;
    outgoingLight = mix(outgoingLight, mix(atFogC * .72, atFogSun, pow(max(dot(w, atSunDir), 0.), 6.) * .6), ${hills ? `1.` : `min(.7, .22 + atHaze.x * 3.) * exp(-max(w.y, 0.) * 5.5)`}); /* the horizon lies in the mist of the hour */ }
#include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => `${key} atmo-sky${hills ? ` hills` : ``}`;
  return material;
}

const MAPFX_FOG = `if (add) alpha *= 1. - f; else rgb = mix(rgb, fogColor, f);`;
const MAPFX_OUT = `color = vec4(rgb * alpha, add ? 0. : alpha);`;

export function glow(material: ShaderMaterial): void {
  const { fragmentShader } = material;
  if (![MAPFX_FOG, MAPFX_OUT, `uniform sampler2D sheet;`].every((part) => fragmentShader.includes(part)))
    throw Error(`atmo: the shader of the map effects has changed`);
  Object.assign(material.uniforms, {
    atSky: SHARED_UNIFORMS.atSky,
    atSun: SHARED_UNIFORMS.atSun,
    atFog: SHARED_UNIFORMS.atFog,
    atFogC: SHARED_UNIFORMS.atFogC,
  });
  material.fragmentShader = fragmentShader
    .replace(`uniform sampler2D sheet;`, `uniform sampler2D sheet; uniform vec3 atSky; uniform vec3 atSun; uniform vec2 atFog; uniform vec3 atFogC;`)
    .replace(MAPFX_FOG, `f = clamp((vFogDepth - atFog.x) / (atFog.y - atFog.x), 0., 1.); f *= f * (1.6 - .6 * f);
    if (add) alpha *= (1. - f) * (1. - f); else rgb = mix(rgb, atFogC, f);`)
    .replace(MAPFX_OUT, `rgb = pow(max(rgb, 0.), vec3(2.2));
  if ((flags & 144) == 128) rgb *= vec3(2.6, 1.5, .86);                                  // a lamp: warm, and brighter than white, so it glows
  else if (vTint.b * a.b >= vTint.r * a.r * .92) rgb *= min(atSky + atSun * .35, vec3(1.));       // water and spray are lit by the hour
  else rgb *= add ? 1.9 : 1.;                                                          // fire
  alpha = add ? max(alpha, 0.) : clamp(alpha, 0., 1.);                                 // past the edge of a flat sheet the card guesses it, and this picture does not cut that off: black dots in the mist
  ${MAPFX_OUT}`);
}

const SPELL_OUT = `color = vec4(rgb * alpha, (f & 1) != 0 ? 0. : alpha);`;

export function spell(material: ShaderMaterial): boolean {
  if (!material.fragmentShader.includes(SPELL_OUT)) return false;
  material.fragmentShader = material.fragmentShader.replace(SPELL_OUT, `rgb = pow(max(rgb, 0.), vec3(2.2)) * ((f & 1) != 0 ? 2.2 : 1.);
  ${SPELL_OUT}`);
  return true;
}
