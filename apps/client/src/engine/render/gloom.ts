import type { Material } from "three";

const gloomUniform = { value: 0 };
const FLOOR = 0.17;
const DEPTH = 0.67;

export function setGloom(value: number): void {
  gloomUniform.value = Math.min(1, Math.max(0, value));
}

export function patchGloom<M extends Material>(material: M): M {
  const { onBeforeCompile: before, customProgramCacheKey: cacheKey } = material;
  const key = cacheKey.call(material);
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.uniforms.gloom = gloomUniform;
    shader.fragmentShader = shader.fragmentShader
      .replace(`#include <common>`, `#include <common>
uniform float gloom;`)
      .replace(`#include <color_fragment>`, `#include <color_fragment>
  if (gloom > 0.) {
    const vec3 seen = vec3(.2126, .7152, .0722);
    float here = dot(diffuseColor.rgb, seen);
    #ifdef USE_MAP
      here *= dot(textureLod(map, vMapUv, 6.).rgb, seen) / max(dot(sampledDiffuseColor.rgb, seen), .004);
    #endif
    diffuseColor.rgb *= pow(1. - ${DEPTH} * gloom * max(1. - ${FLOOR} / max(pow(here, 1. / 2.2), ${FLOOR}), 0.), 2.2);
  }`);
  };
  material.customProgramCacheKey = () => `${key} gloom`;
  return material;
}
