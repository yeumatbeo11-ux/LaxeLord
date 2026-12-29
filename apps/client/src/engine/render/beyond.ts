import type { Material, Object3D } from "three";

const HALF = 0.5;
const MOST = 0.75;

export function beyondOf(object: Object3D): { beyond: number; foot: number; near: boolean } | null {
  const { beyond, foot = -1e4, near = false } = object.userData as { beyond?: number; foot?: number; near?: boolean };
  return beyond ? { beyond, foot, near } : null;
}

const nearerMist = (foot: number): string => `
varying float vTall;
float nearerMist(float d, float closed) {
  float t = d / closed, less = t < ${HALF.toFixed(2)} ? t : t < 1. ? mix(${HALF.toFixed(2)}, ${MOST.toFixed(2)}, (t - ${HALF.toFixed(2)}) / ${(0.5).toFixed(2)}) : mix(${MOST.toFixed(2)}, ${(0.97).toFixed(2)}, clamp((d - closed) / max(BEYOND - closed, 1.), 0., 1.));
  return mix(d, less * closed, mix(${(foot > 1e3 ? 0 : 0.65).toFixed(2)}, 1., smoothstep(BEYOND_FOOT, BEYOND_FOOT + ${(16).toFixed(1)}, vTall)));
}`;

const beyondEdge = { value: 1 };

export function patchBeyond(material: Material, { beyond, foot }: { beyond: number; foot: number; near?: boolean }): void {
  const { onBeforeCompile: before, customProgramCacheKey: cacheKey } = material;
  const key = cacheKey.call(material);
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.uniforms.beyondEdge = beyondEdge;
    shader.vertexShader = shader.vertexShader
      .replace(`#include <common>`, `#include <common>
varying float vTall;
uniform float beyondEdge;`)
      .replace(`#include <project_vertex>`, `#include <project_vertex>
      { vec4 there = vec4(transformed, 1.);
        #ifdef USE_BATCHING
          there = batchingMatrix * there;
        #endif
        #ifdef USE_INSTANCING                                                            // the doors of the gatehouse
          there = instanceMatrix * there;
        #endif
        #if defined(USE_BATCHING) || defined(USE_INSTANCING)
          vTall = there.y;                                                                  // in the numbers of its own map, wherever that lies in the scene (features/onward)
        #else
          vTall = (modelMatrix * there).y;
        #endif
        // Its depth at the edge, whatever the matrix: the window of a gate has a near plane that lies aslant (render/portal.ts).
        if (gl_Position.w > beyondEdge) { float edge = beyondEdge, o = projectionMatrix[3][2], at = ((gl_Position.z - o) * edge / gl_Position.w + o) / edge; gl_Position.z = gl_Position.w * mix(at, .999999, clamp((gl_Position.w - edge) / ${(beyond * 1.5).toFixed(1)}, 0., 1.)); } }`);
    let fragment = shader.fragmentShader;
    fragment = fragment.replace(`#include <common>`, `#define BEYOND ${beyond.toFixed(1)}
#define BEYOND_FOOT ${foot.toFixed(1)}
#include <common>
${nearerMist(foot)}`);
    fragment = fragment.replace(
      `atMist(gl_FragColor.rgb, (atCam * vec4(vAtView, 1.)).xyz, atCam[3].xyz)`,
      `atMist(gl_FragColor.rgb, (atCam * vec4(vAtView * (nearerMist(length(vAtView), atFog.y) / max(length(vAtView), .001)), 1.)).xyz, atCam[3].xyz)`,
    );
    shader.fragmentShader = fragment.replace(`#include <fog_fragment>`, `#ifdef USE_FOG
 float fogFactor = smoothstep(fogNear, fogFar, nearerMist(vFogDepth, fogFar));
 gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
#endif`);
  };
  material.onBeforeRender = (_renderer, _scene, camera) => {
    beyondEdge.value = (camera as { far: number } & typeof camera).far * 0.94;
  };
  material.customProgramCacheKey = () => `${key} beyond ${beyond} ${foot}`;
}
