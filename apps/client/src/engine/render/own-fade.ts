import { Mesh } from "three";
import type { Material, Object3D } from "three";

const shownOf = new WeakMap<Object3D, { value: number }>();
const patched = new WeakSet<Material>();

const DITHER = `#include <alphatest_fragment>
if (ownShown < .999) {
  ivec2 op = ivec2(gl_FragCoord.xy) & 3;                             // ordered pattern of 4 x 4 points
  int om = op.x ^ op.y;
  if (ownShown <= (float(((om & 1) << 3) | ((op.y & 1) << 2) | (om & 2) | ((op.y & 2) >> 1)) + .5) / 16.) discard;
}`;

export function setOwnShown(root: Object3D, shown: number): void {
  let uniform = shownOf.get(root);
  if (!uniform) shownOf.set(root, (uniform = { value: 1 }));
  uniform.value = shown;
  const u = uniform;
  root.traverse((child) => {
    if (child instanceof Mesh) {
      const list: Material[] = Array.isArray(child.material) ? child.material : [child.material];
      for (const material of list) if (!patched.has(material)) patchOwnFade(material, u);
    }
  });
}

export const hasOwnFade = (root: Object3D): boolean => shownOf.has(root);

function patchOwnFade(material: Material, uniform: { value: number }): void {
  patched.add(material);
  const { onBeforeCompile: before, customProgramCacheKey: cacheKey } = material;
  const key = cacheKey.call(material);
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.uniforms.ownShown = uniform;
    shader.fragmentShader = shader.fragmentShader
      .replace(`#include <common>`, `#include <common>
uniform float ownShown;`)
      .replace(`#include <alphatest_fragment>`, DITHER);
  };
  material.customProgramCacheKey = () => `${key} own`;
  material.needsUpdate = true;
}
