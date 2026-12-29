import { Vector3, type Material } from "three";

const torchAt = { value: new Vector3() };
const REACH = 0.085;
const SOFT = 0.1;
const FALLOFF = 1e-3;
const LIFT_UNITS = 60;
const AMBIENT = 0.16;

export function placeTorch(at: Vector3): void {
  torchAt.value.copy(at).y += LIFT_UNITS / 25;
}

export function withTorch<M extends Material>(material: M): M {
  const { onBeforeCompile, customProgramCacheKey } = material;
  const baseKey = customProgramCacheKey.call(material);
  material.onBeforeCompile = (shader, renderer) => {
    onBeforeCompile.call(material, shader, renderer);
    shader.uniforms.torchAt = torchAt;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
uniform vec3 torchAt;
varying vec3 vTorch;`,
      )
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
  vec4 torchTo = vec4(transformed, 1.);
  #ifdef USE_BATCHING
    torchTo = batchingMatrix * torchTo;
  #endif
  vTorch = (modelMatrix * torchTo).xyz - torchAt;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vTorch;`,
      )
      .replace(
        "#include <color_fragment>",
        `
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
  float torch = ${AMBIENT.toFixed(3)} + ${REACH.toFixed(4)} / (${SOFT.toFixed(3)} + ${(FALLOFF * 25).toFixed(4)} * length(vTorch));
  diffuseColor.rgb *= pow(min(pow(vColor.rgb, vec3(1. / 2.2)) + torch, 1.), vec3(2.2));
  #ifdef USE_COLOR_ALPHA
    diffuseColor.a *= vColor.a;
  #endif
#endif`,
      );
  };
  material.customProgramCacheKey = () => `${baseKey} torch`;
  return material;
}
